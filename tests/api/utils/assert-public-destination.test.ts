import { describe, expect, it } from "vitest";
import { isDisallowedAddress } from "../../../apps/api/src/utils/assert-public-destination";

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
    expect(isDisallowedAddress("192.0.2.1")).toBe(false);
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
