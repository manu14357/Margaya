import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  allowedOutboundPorts,
  assertPublicDestination,
  DisallowedPortError,
  isDisallowedAddress,
  isPublicUnicastAddress,
} from "../../../apps/api/src/utils/assert-public-destination";

describe("isDisallowedAddress", () => {
  it("blocks the ranges a webhook must never reach", () => {
    expect(isDisallowedAddress("localhost")).toBe(true);
    expect(isDisallowedAddress("127.0.0.1")).toBe(true);
    expect(isDisallowedAddress("10.0.0.1")).toBe(true);
    expect(isDisallowedAddress("172.16.0.1")).toBe(true);
    expect(isDisallowedAddress("192.168.1.1")).toBe(true);
    expect(isDisallowedAddress("169.254.169.254")).toBe(true);
    expect(isDisallowedAddress("[::1]")).toBe(true);
    expect(isDisallowedAddress("[::ffff:7f00:1]")).toBe(true);
  });

  // RFC 6598. Several hosted Kubernetes offerings put pod and service
  // networks in here, so on those clusters it reaches the same neighbours
  // 10/8 does on a plain VPC.
  it("blocks the shared address space", () => {
    expect(isDisallowedAddress("100.64.0.0")).toBe(true);
    expect(isDisallowedAddress("100.64.0.1")).toBe(true);
    expect(isDisallowedAddress("100.100.100.100")).toBe(true);
    expect(isDisallowedAddress("100.127.255.255")).toBe(true);
  });

  it("leaves the rest of 100.0.0.0/8 alone", () => {
    expect(isDisallowedAddress("100.63.255.255")).toBe(false);
    expect(isDisallowedAddress("100.128.0.0")).toBe(false);
    expect(isDisallowedAddress("100.0.0.1")).toBe(false);
  });

  it("allows a routable address", () => {
    expect(isDisallowedAddress("8.8.8.8")).toBe(false);
    expect(isDisallowedAddress("93.184.216.34")).toBe(false);
    expect(isDisallowedAddress("example.com")).toBe(false);
    expect(isDisallowedAddress("198.17.255.255")).toBe(false);
    expect(isDisallowedAddress("223.255.255.255")).toBe(false);
    expect(isDisallowedAddress("2606:4700:4700::1111")).toBe(false);
    expect(isDisallowedAddress("[2a00:1450:4001:81c::200e]")).toBe(false);
    expect(isDisallowedAddress("2001:4860:4860::8888")).toBe(false);
  });

  it("blocks reserved IPv4 ranges that never hold a public service", () => {
    for (const address of [
      "0.0.0.0",
      "192.0.0.1",
      "198.18.0.1",
      "198.19.255.255",
      "224.0.0.1",
      "239.255.255.250",
      "240.0.0.1",
      "255.255.255.255",
    ]) {
      expect(isDisallowedAddress(address), address).toBe(true);
    }
  });

  it("blocks local, tunnelled and multicast IPv6 addresses", () => {
    for (const address of [
      "::",
      "::1",
      "0:0:0:0:0:0:0:1",
      "fe80::1",
      "fe80::1%eth0",
      "febf::1",
      "fec0::1",
      "fc00::1",
      "fd12:3456:789a::1",
      "ff02::1",
      "2001::1",
      "2001:0:53aa:64c::1",
      // The retired IPv4-compatible form.
      "::7f00:1",
      "::127.0.0.1",
      "64:ff9b:1::a00:1",
    ]) {
      expect(isDisallowedAddress(address), address).toBe(true);
    }
  });

  it("follows an embedded IPv4 address to where it leads", () => {
    for (const [address, blocked] of [
      // IPv4-mapped, dotted and as the URL parser writes it.
      ["::ffff:10.0.0.1", true],
      ["::ffff:a00:1", true],
      ["::ffff:169.254.169.254", true],
      ["::ffff:8.8.8.8", false],
      // NAT64 reaches the IPv4 address in its last 32 bits.
      ["64:ff9b::a00:1", true],
      ["64:ff9b::169.254.169.254", true],
      ["64:ff9b::808:808", false],
      // 6to4 carries it in the second and third groups.
      ["2002:a00:1::1", true],
      ["2002:c0a8:101::1", true],
      ["2002:808:808::1", false],
    ] as const) {
      expect(isDisallowedAddress(address), address).toBe(blocked);
    }
  });
});

describe("isPublicUnicastAddress", () => {
  // One address at each edge of every IPv4 range that is not public unicast.
  it.each([
    ["0.0.0.0/8", ["0.0.0.0", "0.255.255.255"]],
    ["10.0.0.0/8", ["10.0.0.0", "10.255.255.255"]],
    ["100.64.0.0/10", ["100.64.0.0", "100.127.255.255"]],
    ["127.0.0.0/8", ["127.0.0.1", "127.255.255.255"]],
    ["169.254.0.0/16", ["169.254.0.0", "169.254.169.254", "169.254.255.255"]],
    ["172.16.0.0/12", ["172.16.0.0", "172.31.255.255"]],
    ["192.0.0.0/24", ["192.0.0.0", "192.0.0.255"]],
    ["192.0.2.0/24", ["192.0.2.0", "192.0.2.255"]],
    ["192.88.99.0/24", ["192.88.99.0", "192.88.99.255"]],
    ["192.168.0.0/16", ["192.168.0.0", "192.168.255.255"]],
    ["198.18.0.0/15", ["198.18.0.0", "198.19.255.255"]],
    ["198.51.100.0/24", ["198.51.100.0", "198.51.100.255"]],
    ["203.0.113.0/24", ["203.0.113.0", "203.0.113.255"]],
    ["224.0.0.0/4", ["224.0.0.0", "239.255.255.255"]],
    ["240.0.0.0/4", ["240.0.0.0", "255.255.255.254", "255.255.255.255"]],
  ])("refuses IPv4 %s", (_range, addresses) => {
    for (const address of addresses) {
      expect(isPublicUnicastAddress(address), address).toBe(false);
    }
  });

  it("accepts the public neighbours of those ranges", () => {
    for (const address of [
      "1.1.1.1",
      "9.255.255.255",
      "11.0.0.0",
      "100.63.255.255",
      "100.128.0.0",
      "126.255.255.255",
      "128.0.0.0",
      "169.253.255.255",
      "169.255.0.0",
      "172.15.255.255",
      "172.32.0.0",
      "192.0.1.0",
      "192.0.3.0",
      "192.88.98.255",
      "192.88.100.0",
      "192.167.255.255",
      "192.169.0.0",
      "198.17.255.255",
      "198.20.0.0",
      "198.51.99.255",
      "198.51.101.0",
      "203.0.112.255",
      "203.0.114.0",
      "223.255.255.255",
    ]) {
      expect(isPublicUnicastAddress(address), address).toBe(true);
    }
  });

  it.each([
    ["unspecified and loopback", ["::", "::1"]],
    ["IPv4-compatible", ["::8.8.8.8", "::808:808", "::127.0.0.1"]],
    ["IPv4-translated", ["::ffff:0:808:808"]],
    ["discard 100::/64", ["100::1"]],
    ["local-use NAT64 64:ff9b:1::/48", ["64:ff9b:1::808:808"]],
    ["NAT64 outside the /96", ["64:ff9b:0:1::808:808"]],
    [
      "IETF protocol assignments 2001::/23",
      ["2001::1", "2001:2::1", "2001:1ff::1"],
    ],
    ["documentation 2001:db8::/32", ["2001:db8::1"]],
    ["documentation 3fff::/20", ["3fff::1", "3fff:fff::1"]],
    ["unique local fc00::/7", ["fc00::1", "fdff::1"]],
    ["link-local fe80::/10", ["fe80::1", "febf::1"]],
    ["site-local fec0::/10", ["fec0::1"]],
    ["multicast ff00::/8", ["ff02::1", "ff0e::1"]],
    ["outside 2000::/3", ["1fff::1", "4000::1", "5f00::1"]],
  ])("refuses IPv6 %s", (_range, addresses) => {
    for (const address of addresses) {
      expect(isPublicUnicastAddress(address), address).toBe(false);
    }
  });

  it("follows IPv4 carried in IPv6 to where it leads", () => {
    for (const [address, isPublic] of [
      ["::ffff:8.8.8.8", true],
      ["::ffff:198.18.0.1", false],
      ["::ffff:192.0.0.8", false],
      ["::ffff:224.0.0.1", false],
      ["64:ff9b::8.8.8.8", true],
      ["64:ff9b::198.18.0.1", false],
      ["64:ff9b::c000:2", false],
      ["2002:808:808::1", true],
      ["2002:c612:1::1", false],
      ["2002:e000:1::1", false],
    ] as const) {
      expect(isPublicUnicastAddress(address), address).toBe(isPublic);
    }
  });

  it("accepts global unicast IPv6", () => {
    for (const address of [
      "2001:200::1",
      "2001:4860:4860::8888",
      "2606:4700:4700::1111",
      "2a00:1450:4001:81c::200e",
      "3ffe::1",
      "3fff:1000::1",
    ]) {
      expect(isPublicUnicastAddress(address), address).toBe(true);
    }
  });

  it("refuses names and garbage", () => {
    expect(isPublicUnicastAddress("example.com")).toBe(false);
    expect(isPublicUnicastAddress("8.8.8")).toBe(false);
    expect(isPublicUnicastAddress("")).toBe(false);
  });
});

describe("outbound ports", () => {
  beforeEach(() => {
    vi.stubEnv("MARGAYA_ALLOW_PRIVATE_WEBHOOK_DESTINATIONS", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("allows 80 and 443 by default", () => {
    vi.stubEnv("MARGAYA_OUTBOUND_ALLOWED_PORTS", "");
    expect(allowedOutboundPorts()).toEqual([80, 443]);
  });

  it("adds the ports an operator lists and ignores anything else", () => {
    vi.stubEnv(
      "MARGAYA_OUTBOUND_ALLOWED_PORTS",
      " 8443, 3000 ,abc,0,70000,8443,-1,",
    );
    expect(allowedOutboundPorts()).toEqual([80, 443, 3000, 8443]);
  });

  it("refuses another port with a clear message, before any lookup", async () => {
    vi.stubEnv("MARGAYA_OUTBOUND_ALLOWED_PORTS", "");
    const refused = assertPublicDestination(
      "https://93.184.216.34:8443/hook",
      "Webhook",
    );
    await expect(refused).rejects.toBeInstanceOf(DisallowedPortError);
    await expect(refused).rejects.toThrow(
      "Webhook URL uses port 8443; this server only connects to ports 80, 443",
    );
  });

  it("counts the scheme's default port", async () => {
    vi.stubEnv("MARGAYA_OUTBOUND_ALLOWED_PORTS", "");
    await expect(
      assertPublicDestination("http://93.184.216.34/hook", "Webhook"),
    ).resolves.toBeUndefined();
    await expect(
      assertPublicDestination("https://93.184.216.34:443/hook", "Webhook"),
    ).resolves.toBeUndefined();
    await expect(
      assertPublicDestination("http://93.184.216.34:443/hook", "Webhook"),
    ).resolves.toBeUndefined();
  });

  it("accepts a port the operator allowed", async () => {
    vi.stubEnv("MARGAYA_OUTBOUND_ALLOWED_PORTS", "8443");
    await expect(
      assertPublicDestination("https://93.184.216.34:8443/hook", "Webhook"),
    ).resolves.toBeUndefined();
  });

  it("lifts the port rule with the private-destination switch", async () => {
    vi.stubEnv("MARGAYA_ALLOW_PRIVATE_WEBHOOK_DESTINATIONS", "true");
    await expect(
      assertPublicDestination("http://10.0.0.5:8065/hooks/x", "Mattermost"),
    ).resolves.toBeUndefined();
  });

  it("still refuses a private address first", async () => {
    vi.stubEnv("MARGAYA_ALLOW_PRIVATE_WEBHOOK_DESTINATIONS", "");
    await expect(
      assertPublicDestination("http://127.0.0.1:8080/", "Webhook"),
    ).rejects.toThrow("private or local");
  });
});
