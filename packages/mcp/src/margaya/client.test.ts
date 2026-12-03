import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_API_RESPONSE_BYTES } from "../utils/http.js";
import { MargayaClient } from "./client.js";

describe("MargayaClient", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("adds auth and json headers for requests with a body", async () => {
    const auth = {
      getAccessToken: vi.fn().mockResolvedValue("token-123"),
      clearToken: vi.fn().mockResolvedValue(undefined),
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
      );
    globalThis.fetch = fetchMock as typeof fetch;

    const client = new MargayaClient({
      baseUrl: "https://api.example.com",
      auth: auth as never,
    });

    await expect(
      client.json("/api/project", {
        method: "POST",
        body: JSON.stringify({ name: "Inbox" }),
      }),
    ).resolves.toEqual({ ok: true });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = new Headers(init.headers);
    expect(headers.get("Authorization")).toBe("Bearer token-123");
    expect(headers.get("Content-Type")).toBe("application/json");
  });

  it("clears the cached token and retries once after a 401", async () => {
    const auth = {
      getAccessToken: vi
        .fn()
        .mockResolvedValueOnce("expired-token")
        .mockResolvedValueOnce("fresh-token"),
      clearToken: vi.fn().mockResolvedValue(undefined),
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("unauthorized", { status: 401 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "task-1" }), { status: 200 }),
      );
    globalThis.fetch = fetchMock as typeof fetch;

    const client = new MargayaClient({
      baseUrl: "https://api.example.com",
      auth: auth as never,
    });

    await expect(client.json("/api/task/task-1")).resolves.toEqual({
      id: "task-1",
    });
    expect(auth.clearToken).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("surfaces api error messages when a request fails", async () => {
    const auth = {
      getAccessToken: vi.fn().mockResolvedValue("token-123"),
      clearToken: vi.fn().mockResolvedValue(undefined),
    };
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: "Task not found" }), {
        status: 404,
      }),
    ) as typeof fetch;

    const client = new MargayaClient({
      baseUrl: "https://api.example.com",
      auth: auth as never,
    });

    await expect(client.json("/api/task/missing")).rejects.toThrow(
      "/api/task/missing: Task not found",
    );
  });

  it("does not follow a redirect, so the key reaches no other address", async () => {
    const auth = {
      usingApiKey: true,
      getAccessToken: vi.fn().mockResolvedValue("the-api-key"),
      clearToken: vi.fn().mockResolvedValue(undefined),
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: "https://elsewhere.example.net/api/project" },
      }),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    const client = new MargayaClient({
      baseUrl: "https://api.example.com",
      auth: auth as never,
    });

    const error = await client
      .json("/api/project")
      .catch((e: unknown) => e as Error);

    expect((error as Error).message).toMatch(/redirect/);
    expect((error as Error).message).not.toContain("the-api-key");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.example.com/api/project");
    expect(init.redirect).toBe("manual");
  });

  it("refuses an answer over the size limit instead of reading it", async () => {
    const auth = {
      usingApiKey: true,
      getAccessToken: vi.fn().mockResolvedValue("the-api-key"),
      clearToken: vi.fn().mockResolvedValue(undefined),
    };
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response("{}", {
        status: 200,
        headers: { "content-length": String(MAX_API_RESPONSE_BYTES + 1) },
      }),
    ) as typeof fetch;

    const client = new MargayaClient({
      baseUrl: "https://api.example.com",
      auth: auth as never,
    });

    await expect(client.json("/api/task/all")).rejects.toThrow(
      /\/api\/task\/all: the answer is larger than/,
    );
  });
});

describe("MargayaClient against real servers", () => {
  it("sends the key to the configured server only, even when that server redirects", async () => {
    const { createServer } = await import("node:http");
    const seen: { server: string; authorization: string | undefined }[] = [];

    const other = createServer((req, res) => {
      seen.push({ server: "other", authorization: req.headers.authorization });
      res.end("{}");
    });
    await new Promise<void>((done) => other.listen(0, "127.0.0.1", done));
    const otherPort = (other.address() as { port: number }).port;

    const configured = createServer((req, res) => {
      seen.push({
        server: "configured",
        authorization: req.headers.authorization,
      });
      res.writeHead(307, {
        location: `http://127.0.0.1:${otherPort}/api/project`,
      });
      res.end();
    });
    await new Promise<void>((done) => configured.listen(0, "127.0.0.1", done));
    const port = (configured.address() as { port: number }).port;

    try {
      const client = new MargayaClient({
        baseUrl: `http://127.0.0.1:${port}`,
        auth: {
          usingApiKey: true,
          getAccessToken: async () => "the-api-key",
          clearToken: async () => {},
        } as never,
      });

      await expect(client.json("/api/project")).rejects.toThrow(
        `redirect to http://127.0.0.1:${otherPort}`,
      );
      expect(seen).toEqual([
        { server: "configured", authorization: "Bearer the-api-key" },
      ]);
    } finally {
      await new Promise((done) => configured.close(done));
      await new Promise((done) => other.close(done));
    }
  });
});
