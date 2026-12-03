import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { generateApiKey } from "../../../apps/api/src/api-key/format";
import { refuseMalformedApiKeys } from "../../../apps/api/src/api-key/guard";

function appWithGuard() {
  const reached = vi.fn();
  const app = new Hono();
  app.use("*", refuseMalformedApiKeys());
  app.get("/thing", (c) => {
    reached();
    return c.text("ok");
  });
  return { app, reached };
}

const key = generateApiKey();
const wrong = `${key.slice(0, -1)}${key.at(-1) === "0" ? "1" : "0"}`;

describe("refuseMalformedApiKeys", () => {
  it("answers 401 before the route for a key with a wrong checksum", async () => {
    for (const headers of [
      { Authorization: `Bearer ${wrong}` },
      { authorization: `bearer ${wrong}` },
      { "x-api-key": wrong },
      { "x-api-key": ` ${wrong} ` },
      { "x-api-key": key.slice(0, 40) },
      // A good key in one header doesn't excuse a bad one in the other.
      { Authorization: `Bearer ${key}`, "x-api-key": wrong },
    ]) {
      const { app, reached } = appWithGuard();
      const response = await app.request("/thing", { headers });
      expect(response.status).toBe(401);
      expect(await response.text()).toBe("Unauthorized");
      expect(reached).not.toHaveBeenCalled();
    }
  });

  it("lets everything else through", async () => {
    for (const headers of [
      {},
      { Authorization: `Bearer ${key}` },
      { "x-api-key": key },
      // Older keys, session tokens and other credentials are not judged.
      { Authorization: `Bearer ${"a".repeat(64)}` },
      { Authorization: "Bearer 0a1b2c.signature" },
      { "x-api-key": "mgslack_abc" },
      { Authorization: "Basic mgy_abc" },
    ] as Record<string, string>[]) {
      const { app, reached } = appWithGuard();
      const response = await app.request("/thing", { headers });
      expect(response.status).toBe(200);
      expect(reached).toHaveBeenCalledTimes(1);
    }
  });
});
