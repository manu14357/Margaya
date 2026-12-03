import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pollDeviceAccessToken, requestDeviceCode } from "./device-flow.js";

describe("requestDeviceCode", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("posts the client id and returns the parsed device code response", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          device_code: "device-code",
          user_code: "user-code",
          verification_uri: "https://verify.example.com",
          interval: 5,
          expires_in: 1800,
        }),
        { status: 200 },
      ),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await requestDeviceCode(
      "https://api.example.com",
      "margaya-mcp",
    );

    expect(result.device_code).toBe("device-code");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.com/api/auth/device/code",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: "margaya-mcp" }),
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it("throws when the response body is missing the device code", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ user_code: "missing-device-code" }), {
        status: 200,
      }),
    ) as typeof fetch;

    await expect(
      requestDeviceCode("https://api.example.com", "margaya-mcp"),
    ).rejects.toThrow(/unexpected response/);
  });

  it("names the server's reason and never repeats the rest of the answer", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: "invalid_client",
          error_description: "Unknown client",
          device_code: "leaky-device-code",
        }),
        { status: 400 },
      ),
    ) as typeof fetch;

    const error = await requestDeviceCode(
      "https://api.example.com",
      "margaya-mcp",
    ).catch((e: unknown) => e as Error);

    expect((error as Error).message).toBe(
      "device/code failed (400): invalid_client: Unknown client",
    );

    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ device_code: "leaky-device-code" }), {
        status: 200,
      }),
    ) as typeof fetch;
    const incomplete = await requestDeviceCode(
      "https://api.example.com",
      "margaya-mcp",
    ).catch((e: unknown) => e as Error);
    expect((incomplete as Error).message).not.toContain("leaky-device-code");
  });

  it("does not follow a redirect", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 308,
        headers: { location: "https://elsewhere.example.net/device/code" },
      }),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(
      requestDeviceCode("https://api.example.com", "margaya-mcp"),
    ).rejects.toThrow(/redirect/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("pollDeviceAccessToken", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("keeps polling through authorization_pending until an access token is returned", async () => {
    const log = vi.fn();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "authorization_pending" }), {
          status: 400,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: "token-123" }), {
          status: 200,
        }),
      );
    globalThis.fetch = fetchMock as typeof fetch;

    const promise = pollDeviceAccessToken(
      "https://api.example.com",
      "margaya-mcp",
      "device-code",
      1,
      { log },
    );

    await vi.runAllTimersAsync();

    await expect(promise).resolves.toBe("token-123");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith("Waiting for device approval…");
  });

  it("increases the polling interval after slow_down", async () => {
    const timeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "slow_down" }), {
          status: 400,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: "token-123" }), {
          status: 200,
        }),
      );
    globalThis.fetch = fetchMock as typeof fetch;

    const promise = pollDeviceAccessToken(
      "https://api.example.com",
      "margaya-mcp",
      "device-code",
      1,
    );

    await vi.runAllTimersAsync();

    await expect(promise).resolves.toBe("token-123");
    expect(timeoutSpy).toHaveBeenCalledWith(expect.any(Function), 6000);
  });

  it("throws a helpful error when authorization is denied", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: "access_denied" }), {
        status: 400,
      }),
    ) as typeof fetch;

    await expect(
      pollDeviceAccessToken(
        "https://api.example.com",
        "margaya-mcp",
        "device-code",
        1,
      ),
    ).rejects.toThrow("Device authorization was denied.");
  });
});
