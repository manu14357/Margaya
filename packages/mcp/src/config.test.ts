import { describe, expect, it } from "vitest";
import { ConfigError, parseApiUrl, readServerConfig } from "./config.js";

const KEY = "mgy_example-key-0123456789";

describe("server configuration", () => {
  it("reads the address, the key and the client id from the environment", () => {
    const config = readServerConfig({
      MARGAYA_API_URL: "https://margaya.example.com/api/",
      MARGAYA_API_KEY: ` ${KEY}\n`,
      MARGAYA_MCP_CLIENT_ID: "my-client",
    });
    expect(config).toEqual({
      baseUrl: "https://margaya.example.com",
      apiKey: KEY,
      clientId: "my-client",
      notices: [],
    });
  });

  it("says on stderr lines what it assumed when nothing is set", () => {
    const config = readServerConfig({});
    expect(config.baseUrl).toBe("http://localhost:1337");
    expect(config.clientId).toBe("margaya-mcp");
    expect(config.apiKey).toBeUndefined();
    expect(config.notices).toHaveLength(2);
    expect(config.notices[0]).toContain("MARGAYA_API_URL is not set");
    expect(config.notices[1]).toContain("MARGAYA_API_KEY is not set");
  });

  it("keeps a path in front of the API and drops slashes and /api", () => {
    const base = (raw: string) =>
      readServerConfig({ MARGAYA_API_URL: raw, MARGAYA_API_KEY: KEY }).baseUrl;
    expect(base("http://localhost:1337/")).toBe("http://localhost:1337");
    expect(base("http://localhost:1337/api")).toBe("http://localhost:1337");
    expect(base("https://example.com/margaya/api/")).toBe(
      "https://example.com/margaya",
    );
    expect(base("https://example.com/?x=1#y")).toBe("https://example.com");
  });

  it("refuses an address that is not http or https", () => {
    for (const raw of [
      "ftp://margaya.example.com",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "margaya.example.com",
      "not a url",
    ]) {
      expect(() => parseApiUrl(raw), raw).toThrow(ConfigError);
    }
  });

  it("refuses an address that carries a user name or password, without repeating it", () => {
    let message = "";
    try {
      parseApiUrl("https://ana:hunter2@margaya.example.com");
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("MARGAYA_API_KEY");
    expect(message).not.toContain("hunter2");
    expect(message).not.toContain("ana");
  });

  it("warns about plain http to another machine unless the flag allows it", () => {
    const read = (url: string, flag?: string) =>
      readServerConfig({
        MARGAYA_API_URL: url,
        MARGAYA_API_KEY: KEY,
        MARGAYA_MCP_ALLOW_INSECURE_HTTP: flag,
      }).notices;

    expect(read("http://margaya.example.com")).toEqual([
      expect.stringContaining("plain http to margaya.example.com"),
    ]);
    expect(read("http://192.168.1.20:1337")).toHaveLength(1);
    expect(read("http://margaya.example.com", "true")).toEqual([]);
    // Only the exact word turns the warning off.
    expect(read("http://margaya.example.com", "1")).toHaveLength(1);

    for (const local of [
      "http://localhost:1337",
      "http://127.0.0.1:1337",
      "http://127.8.9.10",
      "http://[::1]:1337",
      "http://api.localhost:1337",
      "https://margaya.example.com",
    ]) {
      expect(read(local), local).toEqual([]);
    }
    // A name that only starts like a loopback one is another machine.
    expect(read("http://localhost.example.com")).toHaveLength(1);
    expect(read("http://127.0.0.1.example.com")).toHaveLength(1);
  });

  it("accepts any key a request header can carry, old or new form", () => {
    for (const apiKey of [KEY, "plainoldkey123", "a.b-c_d+e/f=", "x"]) {
      expect(readServerConfig({ MARGAYA_API_KEY: apiKey }).apiKey, apiKey).toBe(
        apiKey,
      );
    }
  });

  it("refuses a key with a line break inside, without repeating the key", () => {
    let message = "";
    try {
      readServerConfig({ MARGAYA_API_KEY: "first-half\nsecond-half" });
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      message = (error as Error).message;
    }
    expect(message).toContain("MARGAYA_API_KEY");
    expect(message).not.toContain("first-half");
    expect(message).not.toContain("second-half");
  });

  it("never puts the key in a notice", () => {
    const config = readServerConfig({
      MARGAYA_API_URL: "http://margaya.example.com",
      MARGAYA_API_KEY: KEY,
    });
    expect(config.notices.join("\n")).not.toContain(KEY);
  });
});
