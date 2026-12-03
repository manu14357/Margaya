import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import net, { type LookupFunction } from "node:net";
import { Agent, buildConnector } from "undici";

function isDisallowedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4 || parts.some(Number.isNaN)) {
    return true;
  }

  const [a, b] = parts as [number, number, number, number];

  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    // 100.64.0.0/10, RFC 6598. Several hosted Kubernetes offerings put pod
    // and service networks in here, where it reaches the same neighbours
    // 10/8 does on a plain VPC.
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    // 192.0.0.0/24: protocol assignments, never a public service.
    (a === 192 && b === 0 && parts[2] === 0) ||
    (a === 192 && b === 168) ||
    // 198.18.0.0/15: benchmarking between a network's own devices.
    (a === 198 && (b === 18 || b === 19)) ||
    // Multicast, reserved and broadcast.
    a >= 224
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

function isDisallowedIpv6(ip: string): boolean {
  const groups = ipv6Groups(ip);
  if (!groups) return true;
  const [first = 0, second = 0] = groups;
  const ipv4At = (index: number) => {
    const high = groups[index] ?? 0;
    const low = groups[index + 1] ?? 0;
    return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
  };
  const zeroUpTo = (count: number) =>
    groups.slice(0, count).every((group) => group === 0);

  // An IPv4 destination wearing an IPv6 shape goes where the IPv4 address
  // goes: ::ffff:a.b.c.d, which the URL parser writes in hex.
  if (zeroUpTo(5) && groups[5] === 0xffff) return isDisallowedIpv4(ipv4At(6));
  // ::, ::1 and the retired IPv4-compatible form (::a.b.c.d).
  if (zeroUpTo(6)) return true;
  // NAT64 (64:ff9b::/96) and 6to4 (2002::/16) carry an IPv4 address too.
  if (first === 0x64 && second === 0xff9b) {
    return groups.slice(2, 6).some((group) => group !== 0)
      ? true
      : isDisallowedIpv4(ipv4At(6));
  }
  if (first === 0x2002) return isDisallowedIpv4(ipv4At(1));

  return (
    // Unique local (fc00::/7), link-local (fe80::/10), site-local (fec0::/10).
    (first & 0xfe00) === 0xfc00 ||
    (first & 0xff80) === 0xfe80 ||
    // Multicast.
    (first & 0xff00) === 0xff00 ||
    // Teredo tunnels (2001::/32) and documentation (2001:db8::/32).
    (first === 0x2001 && (second === 0 || second === 0xdb8))
  );
}

export function isDisallowedAddress(address: string): boolean {
  // URL.hostname keeps the brackets on IPv6 literals, and net.isIP rejects
  // those, which would let http://[::1] slip past the checks below.
  const bare = address.replace(/^\[|\]$/g, "");

  if (bare === "localhost") {
    return true;
  }

  const version = net.isIP(bare);
  if (version === 4) {
    return isDisallowedIpv4(bare);
  }

  if (version === 6) {
    return isDisallowedIpv6(bare);
  }

  return false;
}

function privateDestinationsAllowed(): boolean {
  return (
    process.env.MARGAYA_ALLOW_PRIVATE_WEBHOOK_DESTINATIONS === "true" ||
    process.env.MARGAYA_ALLOW_PRIVATE_WEBHOOK_DESTINATIONS === "1"
  );
}

export async function assertPublicDestination(
  destinationUrl: string,
  label: string,
): Promise<void> {
  const url = new URL(destinationUrl);

  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error(`${label} URL must use http or https`);
  }

  if (privateDestinationsAllowed()) {
    return;
  }

  if (isDisallowedAddress(url.hostname)) {
    throw new Error(`${label} destination resolves to a non-routable address`);
  }

  const addresses = await lookup(url.hostname, { all: true, verbatim: true });
  if (addresses.length === 0) {
    throw new Error(`${label} destination could not be resolved`);
  }

  if (addresses.some((entry) => isDisallowedAddress(entry.address))) {
    throw new Error(`${label} destination resolves to a non-routable address`);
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
 * A DNS lookup that refuses private, loopback, link-local and metadata
 * addresses. Used as the connection's own lookup, so the address checked is
 * the address connected to: a name that answers differently the second time
 * (DNS rebinding) cannot slip past an earlier check.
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
 * http://169.254.169.254/) here.
 */
const publicAgent = new Agent({
  connect(options, callback) {
    if (isDisallowedAddress(options.hostname)) {
      callback(new PrivateDestinationError(), null);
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
