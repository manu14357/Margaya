import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import net, { type LookupFunction } from "node:net";
import { Agent, buildConnector } from "undici";

// Outbound requests go only to public unicast addresses. It is an allow
// rule on purpose: a special range nobody listed is refused, not reached.

/** The 32-bit value of a dotted IPv4 address, or null when it is not one. */
function ipv4Value(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const byte = Number(part);
    if (byte > 255) return null;
    value = value * 256 + byte;
  }
  return value;
}

function ipv4Block(base: string, bits: number) {
  const start = ipv4Value(base) ?? 0;
  return { start, end: start + 2 ** (32 - bits) - 1 };
}

// Every IPv4 range that is not public unicast: IANA's special-purpose
// registry, multicast and the reserved class E. The few globally reachable
// anycast services inside these blocks never receive webhooks.
const NON_PUBLIC_IPV4 = [
  ipv4Block("0.0.0.0", 8), // "this network"
  ipv4Block("10.0.0.0", 8),
  // 100.64.0.0/10, RFC 6598. Several hosted Kubernetes offerings put pod
  // and service networks in here, where it reaches the same neighbours
  // 10/8 does on a plain VPC.
  ipv4Block("100.64.0.0", 10),
  ipv4Block("127.0.0.0", 8),
  ipv4Block("169.254.0.0", 16), // link-local, cloud metadata
  ipv4Block("172.16.0.0", 12),
  ipv4Block("192.0.0.0", 24), // protocol assignments
  ipv4Block("192.0.2.0", 24), // documentation
  ipv4Block("192.88.99.0", 24), // retired 6to4 relay anycast
  ipv4Block("192.168.0.0", 16),
  ipv4Block("198.18.0.0", 15), // benchmarking between a network's own devices
  ipv4Block("198.51.100.0", 24), // documentation
  ipv4Block("203.0.113.0", 24), // documentation
  ipv4Block("224.0.0.0", 4), // multicast
  ipv4Block("240.0.0.0", 4), // reserved, and the broadcast 255.255.255.255
];

function isPublicIpv4(ip: string): boolean {
  const value = ipv4Value(ip);
  if (value === null) return false;
  return !NON_PUBLIC_IPV4.some(
    (block) => value >= block.start && value <= block.end,
  );
}

/** The eight 16-bit groups of an IPv6 address, or null when it is not one. */
function ipv6Groups(ip: string): number[] | null {
  // A zone id (fe80::1%eth0) names an interface, not another address.
  let text = ip.toLowerCase().split("%")[0] ?? "";
  // A dotted IPv4 tail (::ffff:127.0.0.1) is two groups.
  const tail = text.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (tail) {
    const bytes = tail.slice(1, 5).map(Number);
    if (bytes.some((byte) => byte > 255)) return null;
    const [a = 0, b = 0, c = 0, d = 0] = bytes;
    const hex = `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
    text = text.slice(0, tail.index) + hex;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const read = (part: string) =>
    part === ""
      ? []
      : part.split(":").map((group) => Number.parseInt(group, 16));
  const head = read(halves[0] ?? "");
  const rest = halves.length === 2 ? read(halves[1] ?? "") : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const groups = [...head, ...new Array<number>(missing).fill(0), ...rest];
  return groups.some((group) => Number.isNaN(group) || group > 0xffff)
    ? null
    : groups;
}

function isPublicIpv6(ip: string): boolean {
  const groups = ipv6Groups(ip);
  if (!groups) return false;
  const [first = 0, second = 0] = groups;
  const ipv4At = (index: number) => {
    const high = groups[index] ?? 0;
    const low = groups[index + 1] ?? 0;
    return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
  };
  const zeroFrom = (from: number, to: number) =>
    groups.slice(from, to).every((group) => group === 0);

  // An IPv4 destination wearing an IPv6 shape goes where the IPv4 address
  // goes: IPv4-mapped ::ffff:a.b.c.d (the URL parser writes it in hex) and
  // NAT64's well-known prefix 64:ff9b::/96, which IPv6-only networks with
  // DNS64 use to reach public IPv4 hosts.
  if (zeroFrom(0, 5) && groups[5] === 0xffff) return isPublicIpv4(ipv4At(6));
  if (first === 0x64 && second === 0xff9b && zeroFrom(2, 6)) {
    return isPublicIpv4(ipv4At(6));
  }
  // 6to4 (2002::/16) carries the IPv4 address in its second and third groups.
  if (first === 0x2002) return isPublicIpv4(ipv4At(1));

  // Only global unicast (2000::/3) is public. That leaves out ::/8 (the
  // unspecified address, loopback and the retired IPv4-compatible ::a.b.c.d),
  // local-use NAT64 (64:ff9b:1::/48), discard (100::/64), unique local
  // (fc00::/7), link-local (fe80::/10), site-local (fec0::/10) and multicast.
  if ((first & 0xe000) !== 0x2000) return false;
  return !(
    // IETF protocol assignments (2001::/23): Teredo, benchmarking, ORCHID.
    (
      (first === 0x2001 && second < 0x200) ||
      // Documentation: 2001:db8::/32 and 3fff::/20.
      (first === 0x2001 && second === 0xdb8) ||
      (first === 0x3fff && second < 0x1000)
    )
  );
}

/** Whether an IP literal is a public unicast address. */
export function isPublicUnicastAddress(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return isPublicIpv4(ip);
  if (version === 6) return isPublicIpv6(ip);
  return false;
}

/**
 * Whether a host must not be connected to: "localhost", or an IP literal
 * that is not public unicast. Other names are checked once resolved.
 */
export function isDisallowedAddress(address: string): boolean {
  // URL.hostname keeps the brackets on IPv6 literals, and net.isIP rejects
  // those, which would let http://[::1] slip past the checks below.
  const bare = address.replace(/^\[|\]$/g, "");

  if (bare === "localhost") {
    return true;
  }

  if (net.isIP(bare) === 0) {
    return false;
  }

  return !isPublicUnicastAddress(bare);
}

function privateDestinationsAllowed(): boolean {
  return (
    process.env.MARGAYA_ALLOW_PRIVATE_WEBHOOK_DESTINATIONS === "true" ||
    process.env.MARGAYA_ALLOW_PRIVATE_WEBHOOK_DESTINATIONS === "1"
  );
}

const DEFAULT_PORTS: Record<string, number> = { "http:": 80, "https:": 443 };

/**
 * The ports outbound destinations may use: 80 and 443, plus the
 * comma-separated MARGAYA_OUTBOUND_ALLOWED_PORTS (read on every call).
 * Entries that are not a port number are ignored.
 */
export function allowedOutboundPorts(): number[] {
  const ports = new Set([80, 443]);
  for (const entry of (process.env.MARGAYA_OUTBOUND_ALLOWED_PORTS ?? "").split(
    ",",
  )) {
    const text = entry.trim();
    if (!/^\d{1,5}$/.test(text)) continue;
    const port = Number(text);
    if (port >= 1 && port <= 65_535) ports.add(port);
  }
  return [...ports].sort((a, b) => a - b);
}

/** A destination on a port this instance does not connect to. */
export class DisallowedPortError extends Error {
  constructor(
    label: string,
    readonly port: number,
  ) {
    super(
      `${label} URL uses port ${port}; this server only connects to ports ${allowedOutboundPorts().join(", ")}`,
    );
    this.name = "DisallowedPortError";
  }
}

function portOf(protocol: string, port: string | number | undefined) {
  const explicit = Number(port);
  return explicit > 0 ? explicit : (DEFAULT_PORTS[protocol] ?? 0);
}

function privateAddressMessage(label: string) {
  return `${label} address is private or local. This server only connects to public addresses`;
}

function unknownAddressMessage(label: string) {
  return `${label} address can't be found. Check the spelling`;
}

export async function assertPublicDestination(
  destinationUrl: string,
  label: string,
): Promise<void> {
  const url = new URL(destinationUrl);

  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error(`${label} URL must use http or https`);
  }

  // The operator who allows private destinations trusts every receiver, so
  // the port rule is lifted with the rest.
  if (privateDestinationsAllowed()) {
    return;
  }

  if (isDisallowedAddress(url.hostname)) {
    throw new Error(privateAddressMessage(label));
  }

  const port = portOf(url.protocol, url.port);
  if (!allowedOutboundPorts().includes(port)) {
    throw new DisallowedPortError(label, port);
  }

  const addresses = await lookup(url.hostname, {
    all: true,
    verbatim: true,
  }).catch((cause) => {
    throw new Error(unknownAddressMessage(label), { cause });
  });
  if (addresses.length === 0) throw new Error(unknownAddressMessage(label));

  if (addresses.some((entry) => isDisallowedAddress(entry.address))) {
    throw new Error(privateAddressMessage(label));
  }
}

/** A request blocked because its connection would reach a private address. */
export class PrivateDestinationError extends Error {
  constructor() {
    super("Destination resolves to a non-routable address");
    this.name = "PrivateDestinationError";
  }
}

/**
 * A DNS lookup that refuses every answer that is not public unicast
 * (private, loopback, link-local, metadata, reserved, multicast). Used as
 * the connection's own lookup, so the address checked is the address
 * connected to: a name that answers differently the second time (DNS
 * rebinding) cannot slip past an earlier check.
 */
export function createPublicOnlyLookup(makeError: () => Error): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(
      hostname,
      { ...options, all: true, verbatim: true },
      (error, found) => {
        if (error) {
          callback(error, "", 4);
          return;
        }
        const addresses = found as unknown as LookupAddress[];
        if (
          addresses.length === 0 ||
          addresses.some((entry) => isDisallowedAddress(entry.address))
        ) {
          callback(makeError() as NodeJS.ErrnoException, "", 4);
          return;
        }
        if (options.all) {
          (callback as unknown as (e: null, a: LookupAddress[]) => void)(
            null,
            addresses,
          );
          return;
        }
        const [first] = addresses as [LookupAddress];
        callback(null, first.address, first.family);
      },
    );
  };
}

const connectPublic = buildConnector({
  lookup: createPublicOnlyLookup(() => new PrivateDestinationError()),
} as buildConnector.BuildOptions);

/**
 * Every connection is checked where it is made: names through the lookup
 * above, and IP literals (which never reach a lookup, as after a redirect to
 * http://169.254.169.254/) and the port here.
 */
const publicAgent = new Agent({
  connect(options, callback) {
    if (isDisallowedAddress(options.hostname)) {
      callback(new PrivateDestinationError(), null);
      return;
    }
    const port = portOf(options.protocol, options.port);
    if (!allowedOutboundPorts().includes(port)) {
      callback(new DisallowedPortError("Destination", port), null);
      return;
    }
    connectPublic(options, callback);
  },
});

/**
 * Adds the connection-time check to a fetch() init. Use it on every request
 * to an address someone outside the server chose, right after
 * assertPublicDestination (which stays for its early, friendly error). When
 * the operator allows private destinations, the init is returned unchanged.
 */
export function withPublicDispatcher<T extends RequestInit>(init: T): T {
  if (privateDestinationsAllowed()) return init;
  return { ...init, dispatcher: publicAgent } as T;
}
