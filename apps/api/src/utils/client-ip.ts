import { BlockList, isIP } from "node:net";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { MiddlewareHandler } from "hono";

const CLIENT_IP_HEADER = "x-margaya-client-ip";
const DEFAULT_TRUSTED_PROXIES = "127.0.0.0/8,::1/128";

// Addresses a reverse proxy usually has: private, shared (CGNAT), link-local
// and unique-local ranges. A request that names a client behind one of these
// and isn't trusted most likely came through a proxy missing from
// TRUSTED_PROXIES, which makes every visitor look like that proxy.
const PROXY_LIKE = new BlockList();
for (const [address, prefix, family] of [
  ["10.0.0.0", 8, "ipv4"],
  ["172.16.0.0", 12, "ipv4"],
  ["192.168.0.0", 16, "ipv4"],
  ["100.64.0.0", 10, "ipv4"],
  ["169.254.0.0", 16, "ipv4"],
  ["fc00::", 7, "ipv6"],
  ["fe80::", 10, "ipv6"],
] as const) {
  PROXY_LIKE.addSubnet(address, prefix, family);
}

function familyOf(address: string) {
  return isIP(address) === 4 ? "ipv4" : "ipv6";
}

type ResolverOptions = {
  /** Called with an untrusted, private address that forwarded a request. */
  onUntrustedProxy?: (address: string) => void;
};

/**
 * Problems with a TRUSTED_PROXIES value that still parses: a range that
 * covers every address lets any client name its own IP, which defeats the
 * per-client rate limits and the audit log.
 */
export function trustedProxyWarnings(
  config = process.env.TRUSTED_PROXIES,
): string[] {
  const raw = config?.trim();
  if (!raw || raw === "none") return [];
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => /\/0+$/.test(entry))
    .map(
      (entry) =>
        `TRUSTED_PROXIES contains ${entry}, which trusts every address: any client can set its own IP with X-Forwarded-For and get around rate limits. List only your proxies' addresses or subnets.`,
    );
}

export function createClientIpResolver(
  config = process.env.TRUSTED_PROXIES,
  { onUntrustedProxy }: ResolverOptions = {},
) {
  const trusted = new BlockList();
  const raw = config?.trim() || DEFAULT_TRUSTED_PROXIES;
  for (const entry of raw === "none" ? [] : raw.split(",")) {
    const parts = entry.trim().split("/");
    const [address = "", prefix] = parts;
    const family = isIP(address);
    const bits = family === 4 ? 32 : 128;
    if (
      !family ||
      parts.length > 2 ||
      (prefix !== undefined && (!/^\d+$/.test(prefix) || Number(prefix) > bits))
    ) {
      throw new Error(
        "TRUSTED_PROXIES must contain valid IP addresses or CIDR ranges, or 'none'",
      );
    }
    if (prefix === undefined)
      trusted.addAddress(address, family === 4 ? "ipv4" : "ipv6");
    else
      trusted.addSubnet(
        address,
        Number(prefix),
        family === 4 ? "ipv4" : "ipv6",
      );
  }
  const isTrusted = (address: string) =>
    trusted.check(address, familyOf(address));
  const reportIfProxy = (address: string) => {
    if (onUntrustedProxy && PROXY_LIKE.check(address, familyOf(address)))
      onUntrustedProxy(address);
  };

  return (
    peer: string | undefined,
    forwarded: string | undefined,
  ): string | null => {
    if (!peer || !isIP(peer)) return null;
    if (!forwarded?.trim()) return peer;
    if (!isTrusted(peer)) {
      reportIfProxy(peer);
      return peer;
    }
    if (forwarded.length > 8192) return peer;
    const hops = forwarded.split(",");
    if (hops.length > 64) return peer;
    let current = peer;
    for (let i = hops.length - 1; i >= 0; i--) {
      if (!isTrusted(current)) {
        // It names a client further left, so it forwarded the request.
        reportIfProxy(current);
        break;
      }
      const candidate = hops[i]?.trim() ?? "";
      // A malformed chain has no reliable client identity; keep the transport peer.
      if (!isIP(candidate)) return peer;
      current = candidate;
    }
    return current;
  };
}

const MAX_PROXY_WARNINGS = 5;

export function clientIpMiddleware(config?: string): MiddlewareHandler {
  for (const warning of trustedProxyWarnings(config)) console.warn(warning);
  // Once per address, and only a few: a misconfigured install would
  // otherwise log on every request.
  const warned = new Set<string>();
  const resolve = createClientIpResolver(config, {
    onUntrustedProxy: (address) => {
      if (warned.has(address) || warned.size >= MAX_PROXY_WARNINGS) return;
      warned.add(address);
      console.warn(
        `Requests arrive through ${address}, which isn't in TRUSTED_PROXIES. If that's your reverse proxy or ingress, add its address or subnet to TRUSTED_PROXIES: until then every visitor looks like ${address}, shares one rate limit, and the audit log shows that address.`,
      );
    },
  });
  return async (c, next) => {
    let peer: string | undefined;
    // app.request() and non-Node adapters have no socket. Do not trust headers
    // in that case: Better Auth uses its shared fallback rate-limit bucket.
    try {
      peer = getConnInfo(c).remote.address;
    } catch {
      /* no transport peer */
    }
    const ip = resolve(peer, c.req.header("x-forwarded-for"));
    const headers = new Headers(c.req.raw.headers);
    headers.delete(CLIENT_IP_HEADER);
    if (ip) headers.set(CLIENT_IP_HEADER, ip);
    c.req.raw = new Request(c.req.raw, { headers });
    await next();
  };
}

/**
 * The key a per-IP rate limit counts under. An IPv6 client is counted by its
 * /64 network, the block one device or home usually gets, so changing
 * addresses inside it doesn't reset the count (Better Auth's sign-in limits
 * do the same). An IPv4-mapped IPv6 address counts as its IPv4 address.
 */
export function ipRateLimitKey(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  const host = compactIpAddress(ip);
  if (!host) return ip;
  if (isIP(host) === 4) return host;
  let groups: string[];
  try {
    groups = expandIpv6(host);
  } catch {
    return ip;
  }
  return `${groups.slice(0, 4).join(":")}::/64`;
}

function expandIpv6(address: string): string[] {
  const [head = "", tail] = address.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  if (tail === undefined && left.length !== 8) throw new Error("not IPv6");
  const zeros = Array(8 - left.length - right.length).fill("0");
  const groups = [...left, ...(tail === undefined ? [] : zeros), ...right];
  if (groups.length !== 8) throw new Error("not IPv6");
  return groups.map((group) => group.toLowerCase().replace(/^0+(?=.)/, ""));
}

/**
 * The client IP the transport middleware resolved for this request. Better
 * Auth records an IPv6 client by its /64 network (its rate-limit key), so a
 * session would otherwise keep "2001:db8:1:2::" or, for a loopback peer, "::".
 */
export function clientIpFromHeaders(
  headers: Headers | null | undefined,
): string | null {
  const ip = headers?.get(CLIENT_IP_HEADER)?.trim();
  return ip && isIP(ip) ? ip : null;
}

/**
 * An IP for people to read: IPv6 in its short form ("::1"), and an
 * IPv4-mapped IPv6 address as plain IPv4. The unspecified address ("::",
 * what Better Auth's /64 masking left of a loopback peer) says nothing and
 * becomes null. Anything else that isn't an IP is returned as it was.
 */
export function compactIpAddress(
  value: string | null | undefined,
): string | null {
  const ip = value?.trim();
  if (!ip) return null;
  if (isIP(ip) !== 6) return ip;
  let host: string;
  try {
    host = new URL(`http://[${ip}]`).hostname.slice(1, -1);
  } catch {
    // Zone ids ("fe80::1%eth0") aren't valid in a URL; keep them as stored.
    return ip;
  }
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (mapped?.[1] && mapped[2]) {
    const high = Number.parseInt(mapped[1], 16);
    const low = Number.parseInt(mapped[2], 16);
    return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
  }
  return host === "::" ? null : host;
}
