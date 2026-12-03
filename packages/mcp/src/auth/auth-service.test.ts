import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthService } from "./auth-service.js";

const {
  loadCredentialsMock,
  clearCredentialsMock,
  saveCredentialsMock,
  requestDeviceCodeMock,
  pollDeviceAccessTokenMock,
  openMock,
} = vi.hoisted(() => ({
  loadCredentialsMock: vi.fn(),
  clearCredentialsMock: vi.fn(),
  saveCredentialsMock: vi.fn(),
  requestDeviceCodeMock: vi.fn(),
  pollDeviceAccessTokenMock: vi.fn(),
  openMock: vi.fn(),
}));

vi.mock("./token-store.js", () => ({
  loadCredentials: loadCredentialsMock,
  clearCredentials: clearCredentialsMock,
  saveCredentials: saveCredentialsMock,
}));

vi.mock("./device-flow.js", () => ({
  requestDeviceCode: requestDeviceCodeMock,
  pollDeviceAccessToken: pollDeviceAccessTokenMock,
}));

vi.mock("open", () => ({
  default: openMock,
}));

describe("AuthService", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    loadCredentialsMock.mockReset();
    clearCredentialsMock.mockReset();
    saveCredentialsMock.mockReset();
    requestDeviceCodeMock.mockReset();
    pollDeviceAccessTokenMock.mockReset();
    openMock.mockReset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("reuses the cached token when validation succeeds", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    loadCredentialsMock.mockResolvedValue({
      version: 1,
      baseUrl: "https://api.example.com",
      clientId: "margaya-mcp",
      accessToken: "cached-token",
    });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ user: { id: "user-1" } }), {
        status: 200,
      }),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    const service = new AuthService({
      baseUrl: "https://api.example.com",
      clientId: "margaya-mcp",
    });

    await expect(service.getAccessToken()).resolves.toBe("cached-token");
    expect(timeoutSpy).toHaveBeenCalledWith(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const requestInit = fetchMock.mock.calls[0]?.[1] as
      | { signal?: AbortSignal }
      | undefined;
    expect(requestInit?.signal).toBeInstanceOf(AbortSignal);
    expect(clearCredentialsMock).not.toHaveBeenCalled();
    expect(requestDeviceCodeMock).not.toHaveBeenCalled();
  });

  it("keeps the cached token when validation cannot confirm validity", async () => {
    loadCredentialsMock.mockResolvedValue({
      version: 1,
      baseUrl: "https://api.example.com",
      clientId: "margaya-mcp",
      accessToken: "cached-token",
    });
    globalThis.fetch = vi
      .fn()
      .mockRejectedValue(
        new Error("temporary network failure"),
      ) as typeof fetch;

    const service = new AuthService({
      baseUrl: "https://api.example.com",
      clientId: "margaya-mcp",
    });

    await expect(service.getAccessToken()).resolves.toBe("cached-token");
    expect(clearCredentialsMock).not.toHaveBeenCalled();
    expect(requestDeviceCodeMock).not.toHaveBeenCalled();
  });

  it("clears the cached token and starts device auth after a 401", async () => {
    loadCredentialsMock.mockResolvedValue({
      version: 1,
      baseUrl: "https://api.example.com",
      clientId: "margaya-mcp",
      accessToken: "expired-token",
    });
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: "Unauthorized" }), {
        status: 401,
      }),
    ) as typeof fetch;
    requestDeviceCodeMock.mockResolvedValue({
      device_code: "device-code",
      user_code: "ABCD-EFGH",
      verification_uri: "https://verify.example.com",
      interval: 5,
    });
    pollDeviceAccessTokenMock.mockResolvedValue("fresh-token");

    const service = new AuthService({
      baseUrl: "https://api.example.com",
      clientId: "margaya-mcp",
    });

    await expect(service.getAccessToken()).resolves.toBe("fresh-token");
    expect(clearCredentialsMock).toHaveBeenCalledTimes(1);
    expect(requestDeviceCodeMock).toHaveBeenCalledWith(
      "https://api.example.com",
      "margaya-mcp",
    );
    expect(saveCredentialsMock).toHaveBeenCalledWith({
      version: 1,
      baseUrl: "https://api.example.com",
      clientId: "margaya-mcp",
      accessToken: "fresh-token",
    });
  });

  it("uses the API key as it is: no saved sign-in, no request, no browser", async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as typeof fetch;

    const service = new AuthService({
      baseUrl: "https://api.example.com",
      clientId: "margaya-mcp",
      apiKey: "the-api-key",
    });

    await expect(service.getAccessToken()).resolves.toBe("the-api-key");
    await service.clearToken();
    expect(loadCredentialsMock).not.toHaveBeenCalled();
    expect(saveCredentialsMock).not.toHaveBeenCalled();
    expect(clearCredentialsMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(openMock).not.toHaveBeenCalled();
  });

  it("never sends a sign-in saved for one server to another", async () => {
    loadCredentialsMock.mockResolvedValue({
      version: 1,
      baseUrl: "https://other.example.net",
      clientId: "margaya-mcp",
      accessToken: "token-for-the-other-server",
    });
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as typeof fetch;
    requestDeviceCodeMock.mockResolvedValue({
      device_code: "device-code",
      user_code: "ABCD-EFGH",
      verification_uri: "https://verify.example.com",
      interval: 5,
    });
    pollDeviceAccessTokenMock.mockResolvedValue("fresh-token");

    const service = new AuthService({
      baseUrl: "https://api.example.com",
      clientId: "margaya-mcp",
    });

    await expect(service.getAccessToken()).resolves.toBe("fresh-token");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("opens only a web page, whatever address the server sends", async () => {
    loadCredentialsMock.mockResolvedValue(null);
    for (const address of [
      "file:///C:/Windows/System32/calc.exe",
      "javascript:alert(1)",
      "ms-settings:privacy",
      "not a url",
    ]) {
      requestDeviceCodeMock.mockResolvedValue({
        device_code: "device-code",
        user_code: "ABCD-EFGH",
        verification_uri: address,
        interval: 5,
      });
      const service = new AuthService({
        baseUrl: "https://api.example.com",
        clientId: "margaya-mcp",
      });
      await expect(service.getAccessToken(), address).rejects.toThrow(
        /not a web page/,
      );
    }
    expect(openMock).not.toHaveBeenCalled();
    expect(pollDeviceAccessTokenMock).not.toHaveBeenCalled();
  });
});
