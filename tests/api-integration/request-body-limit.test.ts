import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../apps/api/src/index";
import { REGISTRATIONS_PER_IP_PER_HOUR } from "../../apps/api/src/mcp/request-bounds";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { DEFAULT_MAX_REQUEST_BYTES } from "../../apps/api/src/utils/request-body-limit";
import { resetTestDatabase } from "./helpers/database";

// Every request body has a ceiling, counted as it streams in, so an API that
// is reached directly (split hosting, Helm) can't be made to read and parse
// a body of any size.

type App = ReturnType<typeof createApp>["app"];
let app: App;

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
  app = createApp().app;
});

const MB = 1024 * 1024;

/** A body of `bytes` sent in chunks with no length, as a client may. */
function chunked(bytes: number): ReadableStream<Uint8Array> {
  let sent = 0;
  return new ReadableStream({
    pull(controller) {
      if (sent >= bytes) return controller.close();
      const size = Math.min(64 * 1024, bytes - sent);
      controller.enqueue(new Uint8Array(size).fill(0x61));
      sent += size;
    },
  });
}

function post(path: string, body: BodyInit, headers: HeadersInit = {}) {
  return app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
    duplex: "half",
  } as RequestInit);
}

describe("request body ceiling", () => {
  it("refuses an oversized body on an ordinary route, by its declared size", async () => {
    const body = `{"name":"${"a".repeat(DEFAULT_MAX_REQUEST_BYTES)}"}`;
    const response = await post("/api/auth/sign-up/email", body);
    expect(response.status).toBe(413);
  });

  it("refuses an oversized body sent in chunks with no declared size", async () => {
    const response = await post(
      "/api/auth/sign-up/email",
      chunked(DEFAULT_MAX_REQUEST_BYTES + MB),
    );
    expect(response.status).toBe(413);
  });

  it("lets a small body through", async () => {
    const response = await post(
      "/api/auth/sign-up/email",
      JSON.stringify({ email: "small@example.com" }),
    );
    expect(response.status).not.toBe(413);
  });

  it("gives file imports a larger allowance", async () => {
    const response = await post(
      "/api/external-import/trello/some-project/preview",
      chunked(DEFAULT_MAX_REQUEST_BYTES + MB),
    );
    // Turned away for other reasons (no session), not for its size.
    expect(response.status).not.toBe(413);
  });

  it("caps Git host webhooks at GitHub's own maximum before the signature check", async () => {
    const big = await post(
      "/api/github-integration/webhook",
      chunked(26 * MB),
      { "x-github-event": "push", "x-hub-signature-256": "sha256=00" },
    );
    expect(big.status).toBe(413);

    const normal = await post(
      "/api/github-integration/webhook",
      chunked(5 * MB),
      { "x-github-event": "push", "x-hub-signature-256": "sha256=00" },
    );
    expect(normal.status).not.toBe(413);
  });
});

describe("MCP app registration", () => {
  it("is limited per address, with an OAuth-style answer", async () => {
    const register = () =>
      post(
        "/api/mcp/register",
        JSON.stringify({
          redirect_uris: ["https://client.example/callback"],
          client_name: "Flood",
        }),
      );
    for (let i = 0; i < REGISTRATIONS_PER_IP_PER_HOUR; i++) {
      const response = await register();
      expect(response.status, await response.clone().text()).toBe(200);
    }
    const refused = await register();
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(await refused.json()).toEqual({ error: "temporarily_unavailable" });
  });
});
