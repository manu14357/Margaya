import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import {
  clientIpFromHeaders,
  clientIpMiddleware,
  compactIpAddress,
  createClientIpResolver,
  ipRateLimitKey,
  trustedProxyWarnings,
} from "../../apps/api/src/utils/client-ip";

describe("trusted client IP resolution", () => {
  it("does not trust headers from a direct public or private peer by default", () => {
    const resolve = createClientIpResolver("");
    expect(resolve("203.0.113.5", "1.2.3.4")).toBe("203.0.113.5");
    expect(resolve("10.0.0.5", "1.2.3.4")).toBe("10.0.0.5");
    expect(resolve(undefined, "1.2.3.4")).toBeNull();
  });
  it("stops at the first untrusted appended hop behind bundled nginx", () => {
    const resolve = createClientIpResolver("");
    expect(resolve("127.0.0.1", "1.2.3.4, 203.0.113.5")).toBe("203.0.113.5");
    expect(resolve("::ffff:127.0.0.1", "1.2.3.4, 203.0.113.5")).toBe(
      "203.0.113.5",
    );
  });
  it("supports explicit Docker proxy subnets and IPv6 chains", () => {
    const resolve = createClientIpResolver(
      "127.0.0.0/8, 172.25.0.0/24, fd00:1234::/64",
    );
    expect(resolve("127.0.0.1", "1.2.3.4, 203.0.113.5, 172.25.0.2")).toBe(
      "203.0.113.5",
    );
    expect(resolve("fd00:1234::1", "2001:db8::1, fd00:1234::2")).toBe(
      "2001:db8::1",
    );
  });
  it.each([
    "not-an-ip",
    "127.0.0.1/33",
    "::1/129",
    "127.0.0.1/-1",
    "127.0.0.1/8/8",
    "127.0.0.1,",
  ])("fails closed for invalid proxy config %s", (config) => {
    expect(() => createClientIpResolver(config)).toThrow(/TRUSTED_PROXIES/);
  });
  it("falls back to the socket peer for malformed or excessive chains", () => {
    const resolve = createClientIpResolver("");
    for (const header of [
      "1.2.3.4, invalid",
      "x".repeat(8193),
      "127.0.0.1,".repeat(65),
    ])
      expect(resolve("127.0.0.1", header)).toBe("127.0.0.1");
  });
  it("removes spoofed canonical and Cloudflare values when no socket is available", async () => {
    const app = new Hono()
      .use(clientIpMiddleware())
      .get("/", (c) => c.text(c.req.header("x-margaya-client-ip") ?? "none"));
    const response = await app.request("/", {
      headers: {
        "x-margaya-client-ip": "1.2.3.4",
        "cf-connecting-ip": "1.2.3.4",
        "x-forwarded-for": "1.2.3.4",
      },
    });
    expect(await response.text()).toBe("none");
  });
  it.each(["none", "127.0.0.0/8"])(
    "uses the actual Node socket with proxy policy %s",
    async (config) => {
      const app = new Hono()
        .use(clientIpMiddleware(config))
        .get("/", (c) => c.text(c.req.header("x-margaya-client-ip") ?? "none"));
      const server = serve({
        fetch: app.fetch,
        hostname: "127.0.0.1",
        port: 0,
      });
      await once(server, "listening");
      try {
        const response = await fetch(
          `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
          {
            headers: {
              "x-margaya-client-ip": "1.2.3.4",
              "cf-connecting-ip": "5.6.7.8",
              "x-forwarded-for": "1.2.3.4, 203.0.113.5",
            },
          },
        );
        expect(await response.text()).toBe(
          config === "none" ? "127.0.0.1" : "203.0.113.5",
        );
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
      }
    },
  );
});

describe("proxies missing from TRUSTED_PROXIES", () => {
  function resolverReporting(config = "") {
    const reported: string[] = [];
    const resolve = createClientIpResolver(config, {
      onUntrustedProxy: (address) => reported.push(address),
    });
    return { resolve, reported };
  }

  it("reports a private hop that forwarded for a client behind bundled nginx", () => {
    const { resolve, reported } = resolverReporting();
    expect(resolve("127.0.0.1", "203.0.113.9, 10.42.0.7")).toBe("10.42.0.7");
    expect(reported).toEqual(["10.42.0.7"]);
  });

  it("reports a private peer that sends X-Forwarded-For", () => {
    const { resolve, reported } = resolverReporting();
    expect(resolve("fd00::5", "2001:db8::1")).toBe("fd00::5");
    expect(reported).toEqual(["fd00::5"]);
  });

  it("stays quiet for direct visitors, trusted proxies and public peers", () => {
    const { resolve, reported } = resolverReporting("127.0.0.0/8,10.0.0.0/8");
    // A LAN visitor straight through bundled nginx: one hop, nothing further.
    resolve("127.0.0.1", "192.168.1.20");
    // The ingress is trusted.
    resolve("127.0.0.1", "203.0.113.9, 10.42.0.7");
    // No forwarding header at all.
    resolve("172.16.0.3", undefined);
    // A public address isn't a proxy of this install.
    resolve("203.0.113.5", "1.2.3.4");
    expect(reported).toEqual([]);
  });

  it("logs each untrusted proxy once from the middleware", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = new Hono()
      .use(clientIpMiddleware(""))
      .get("/", (c) => c.text(c.req.header("x-margaya-client-ip") ?? "none"));
    const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
    await once(server, "listening");
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
      for (let i = 0; i < 3; i++) {
        const response = await fetch(url, {
          headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.9" },
        });
        expect(await response.text()).toBe("10.0.0.9");
      }
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain(
        "10.0.0.9, which isn't in TRUSTED_PROXIES",
      );
    } finally {
      warn.mockRestore();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  it("warns when the setting trusts every address", () => {
    expect(trustedProxyWarnings("0.0.0.0/0")).toHaveLength(1);
    expect(trustedProxyWarnings("10.0.0.0/8, ::/0")[0]).toContain("::/0");
    expect(trustedProxyWarnings("10.0.0.0/8,fd00::/8")).toEqual([]);
    expect(trustedProxyWarnings("none")).toEqual([]);
    expect(trustedProxyWarnings("")).toEqual([]);
  });
});

describe("rate-limit keys", () => {
  it.each([
    ["2001:db8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2::/64"],
    ["2001:db8:1:2::9", "2001:db8:1:2::/64"],
    ["2001:0DB8:0001:0002:0:0:0:1", "2001:db8:1:2::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["::ffff:192.0.2.1", "192.0.2.1"],
    ["203.0.113.5", "203.0.113.5"],
  ])("counts %s as %s", (ip, key) => {
    expect(ipRateLimitKey(ip)).toBe(key);
  });

  it("puts every address of one IPv6 /64 in the same bucket", () => {
    expect(ipRateLimitKey("2001:db8:5:6::1")).toBe(
      ipRateLimitKey("2001:db8:5:6:ffff:ffff:ffff:ffff"),
    );
    expect(ipRateLimitKey("2001:db8:5:6::1")).not.toBe(
      ipRateLimitKey("2001:db8:5:7::1"),
    );
  });
});

describe("session IP display", () => {
  it.each([
    ["0000:0000:0000:0000:0000:0000:0000:0001", "::1"],
    ["2001:0db8:85a3:0000:0000:0000:0000:0000", "2001:db8:85a3::"],
    ["::ffff:192.0.2.1", "192.0.2.1"],
    ["0000:0000:0000:0000:0000:ffff:c000:0201", "192.0.2.1"],
    ["203.0.113.5", "203.0.113.5"],
    ["fe80::1%eth0", "fe80::1%eth0"],
  ])("shows %s as %s", (stored, shown) => {
    expect(compactIpAddress(stored)).toBe(shown);
  });

  it("drops addresses that say nothing", () => {
    expect(compactIpAddress("0000:0000:0000:0000:0000:0000:0000:0000")).toBe(
      null,
    );
    expect(compactIpAddress("")).toBeNull();
    expect(compactIpAddress(null)).toBeNull();
  });

  it("reads only a valid transport-resolved client IP", () => {
    const headers = (value: string) =>
      new Headers({ "x-margaya-client-ip": value });
    expect(clientIpFromHeaders(headers("2001:db8::7"))).toBe("2001:db8::7");
    expect(clientIpFromHeaders(headers("not-an-ip"))).toBeNull();
    expect(clientIpFromHeaders(new Headers())).toBeNull();
    expect(clientIpFromHeaders(undefined)).toBeNull();
  });
});
