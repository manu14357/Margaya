import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { clientIp } from "../../../apps/api/src/public-board/limits";

describe("clientIp rate-limit key", () => {
  const app = new Hono().get("/", (c) => c.text(clientIp(c)));
  const keyFor = async (ip?: string) =>
    (
      await app.request(
        "/",
        ip ? { headers: { "x-margaya-client-ip": ip } } : undefined,
      )
    ).text();

  it("counts an IPv6 client by its /64", async () => {
    expect(await keyFor("2001:db8:7:8::1")).toBe("2001:db8:7:8::/64");
    expect(await keyFor("2001:db8:7:8:abcd::2")).toBe("2001:db8:7:8::/64");
  });

  it("keeps IPv4 as it is, and one shared bucket without an address", async () => {
    expect(await keyFor("203.0.113.5")).toBe("203.0.113.5");
    expect(await keyFor()).toBe("unknown");
  });
});
