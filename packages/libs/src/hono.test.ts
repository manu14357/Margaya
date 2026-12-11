import { afterEach, describe, expect, it, vi } from "vitest";
import { client } from "./hono";

afterEach(() => {
  vi.unstubAllGlobals();
});

function captureFetch() {
  const calls: { headers: Headers; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: unknown, init?: RequestInit) => {
      calls.push({
        headers: new Headers(init?.headers),
        body: init?.body,
      });
      return new Response(JSON.stringify({ text: "" }), {
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return calls;
}

describe("typed client", () => {
  it("lets the browser set the multipart type for form uploads", async () => {
    const calls = captureFetch();
    await client.ai.speech.transcribe.$post({
      query: { workspaceId: "w1" },
      form: { audio: new File(["x"], "speech.webm", { type: "audio/webm" }) },
    });
    expect(calls[0]?.body).toBeInstanceOf(FormData);
    expect(calls[0]?.headers.has("Content-Type")).toBe(false);
    expect(calls[0]?.headers.get("X-Margaya-Window-Id")).toBeTruthy();
  });

  it("leaves the type of a file sent as the raw body alone", async () => {
    const calls = captureFetch();
    const file = new Blob(["zip"], { type: "application/zip" });
    await client["import-run"].pages[":projectId"].$post(
      { param: { projectId: "p1" }, query: { dryRun: "true" } },
      { init: { body: file } },
    );
    expect(calls[0]?.body).toBe(file);
    expect(calls[0]?.headers.has("Content-Type")).toBe(false);
    expect(calls[0]?.headers.get("X-Margaya-Window-Id")).toBeTruthy();
  });

  it("sends JSON bodies as JSON, with the headers of the request itself", async () => {
    const calls = captureFetch();
    await client.ai.feedback.$post(
      { json: { workspaceId: "w1", feature: "ask", rating: 1 } },
      { headers: { "Idempotency-Key": "key-1" } },
    );
    expect(calls[0]?.headers.get("Idempotency-Key")).toBe("key-1");
    expect(calls[0]?.headers.get("Content-Type")).toBe("application/json");
  });
});
