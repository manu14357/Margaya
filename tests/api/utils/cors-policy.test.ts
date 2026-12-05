import { describe, expect, it } from "vitest";
import {
  corsPolicy,
  isLoopbackHost,
  listenHost,
} from "../../../apps/api/src/utils/cors-policy";

const attacker = "https://attacker.example";

describe("isLoopbackHost", () => {
  it.each(["localhost", "127.0.0.1", "127.1.2.3", "::1", "[::1]", "LOCALHOST"])(
    "treats %s as loopback",
    (host) => {
      expect(isLoopbackHost(host)).toBe(true);
    },
  );

  it.each([
    undefined,
    "",
    "0.0.0.0",
    "::",
    "192.168.1.10",
    "10.0.0.5",
    "margaya.example",
    "localhost.example",
  ])("treats %s as reachable from the network", (host) => {
    expect(isLoopbackHost(host)).toBe(false);
  });
});

describe("listenHost", () => {
  it("is undefined (every interface) unless set", () => {
    expect(listenHost({})).toBeUndefined();
    expect(listenHost({ MARGAYA_LISTEN_HOST: "  " })).toBeUndefined();
    expect(listenHost({ MARGAYA_LISTEN_HOST: " 127.0.0.1 " })).toBe(
      "127.0.0.1",
    );
  });
});

describe("corsPolicy", () => {
  it("allows only configured origins, in every mode", () => {
    for (const NODE_ENV of ["production", "development"]) {
      const policy = corsPolicy({
        NODE_ENV,
        MARGAYA_LISTEN_HOST: "127.0.0.1",
        CORS_ORIGINS: "https://a.example, https://b.example",
        MARGAYA_CLIENT_URL: "https://ignored.example",
      });
      expect(policy.allow("https://b.example")).toBe("https://b.example");
      expect(policy.allow("https://ignored.example")).toBeNull();
      expect(policy.allow(attacker)).toBeNull();
      expect(policy.allow(undefined)).toBeNull();
      expect(policy.warning).toBeUndefined();
    }
  });

  it("falls back to MARGAYA_CLIENT_URL", () => {
    const policy = corsPolicy({
      NODE_ENV: "development",
      MARGAYA_CLIENT_URL: "https://margaya.example",
    });
    expect(policy.allow("https://margaya.example")).toBe(
      "https://margaya.example",
    );
    expect(policy.allow(attacker)).toBeNull();
  });

  it("refuses every cross-origin request in production without configuration", () => {
    const policy = corsPolicy({
      NODE_ENV: "production",
      MARGAYA_LISTEN_HOST: "127.0.0.1",
    });
    expect(policy.allow(attacker)).toBeNull();
    expect(policy.allow("http://localhost:5173")).toBeNull();
    expect(policy.warning).toMatch(/cross-origin requests are refused/);
  });

  it("reflects any origin in development only on a loopback listen address", () => {
    for (const host of ["127.0.0.1", "localhost", "::1"]) {
      const policy = corsPolicy({
        NODE_ENV: "development",
        MARGAYA_LISTEN_HOST: host,
      });
      expect(policy.allow(attacker)).toBe(attacker);
      expect(policy.allow(undefined)).toBe("*");
    }
  });

  it("does not reflect origins in development on a network address", () => {
    for (const env of [
      { NODE_ENV: "development" },
      { NODE_ENV: "development", MARGAYA_LISTEN_HOST: "0.0.0.0" },
      { NODE_ENV: "development", MARGAYA_LISTEN_HOST: "192.168.1.10" },
      {},
    ]) {
      const policy = corsPolicy(env);
      expect(policy.allow(attacker)).toBeNull();
      expect(policy.allow(undefined)).toBeNull();
      // The default web app address, which sign-in trusts too.
      expect(policy.allow("http://localhost:5173")).toBe(
        "http://localhost:5173",
      );
    }
  });
});
