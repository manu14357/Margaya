import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchNoRedirect, readBounded, readBoundedJson } from "./http.js";

describe("fetchNoRedirect", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("asks the runtime not to follow redirects and sets a time limit", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("ok"));
    globalThis.fetch = fetchMock as typeof fetch;

    await fetchNoRedirect("https://api.example.com/api/x", {
      headers: { Authorization: "Bearer secret" },
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.redirect).toBe("manual");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("turns a redirect into an error that names the target and not the credential", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 307,
        headers: { location: "https://elsewhere.example.net/api/x?token=1" },
      }),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    const error = await fetchNoRedirect("https://api.example.com/api/x", {
      headers: { Authorization: "Bearer secret" },
    }).catch((e: unknown) => e as Error);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("https://api.example.com");
    expect((error as Error).message).toContain("https://elsewhere.example.net");
    expect((error as Error).message).toContain("MARGAYA_API_URL");
    expect((error as Error).message).not.toContain("secret");
    expect((error as Error).message).not.toContain("token=1");
    // One request only: nothing was sent to the other address.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses a redirect to the same server too", async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(null, { status: 302, headers: { location: "/api/y" } }),
      ) as typeof fetch;

    await expect(
      fetchNoRedirect("https://api.example.com/api/x"),
    ).rejects.toThrow(/redirect/);
  });
});

describe("readBounded", () => {
  it("returns a body within the limit", async () => {
    await expect(readBounded(new Response("hello"), 10, "x")).resolves.toBe(
      "hello",
    );
    await expect(readBounded(new Response(null), 10, "x")).resolves.toBe("");
  });

  it("refuses a body whose declared size is over the limit", async () => {
    const res = new Response("small", {
      headers: { "content-length": "999999" },
    });
    await expect(readBounded(res, 1024, "/api/task")).rejects.toThrow(
      /\/api\/task: the answer is larger than 1 KB/,
    );
  });

  it("stops reading a stream once it passes the limit", async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(1024));
      },
    });
    await expect(readBounded(new Response(stream), 4096, "x")).rejects.toThrow(
      /larger than 4 KB/,
    );
    expect(pulled).toBeLessThan(20);
  });

  it("reads JSON within the limit and gives null for anything else", async () => {
    await expect(
      readBoundedJson(new Response('{"a":1}'), 100, "x"),
    ).resolves.toEqual({ a: 1 });
    await expect(
      readBoundedJson(new Response("<html>"), 100, "x"),
    ).resolves.toBeNull();
  });
});
