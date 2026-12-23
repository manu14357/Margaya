import { lookup } from "node:dns/promises";
import net from "node:net";
import { isPublicUnicastAddress } from "../utils/assert-public-destination";

// Where this server may send labels. Printers sit on private networks, so
// private ranges are fine here (unlike webhooks), but never the server
// itself, link-local addresses or a cloud's metadata service, and only on
// the ports label printers use. The server's operator narrows or widens the
// hosts and ports with MARGAYA_PRINTER_ALLOWED_HOSTS; a workspace's own
// allow-list (service.ts) comes on top and can never go past it.

export const PRINTER_PORTS = { from: 9100, to: 9109 } as const;

/** The one code for "no label went through", whatever the network said. */
export const PRINTER_UNREACHABLE = "PRINTER_UNREACHABLE";

/** Private ranges printers live in, next to public unicast addresses. */
const PRIVATE = new net.BlockList();
PRIVATE.addSubnet("10.0.0.0", 8, "ipv4");
PRIVATE.addSubnet("172.16.0.0", 12, "ipv4");
PRIVATE.addSubnet("192.168.0.0", 16, "ipv4");
PRIVATE.addSubnet("100.64.0.0", 10, "ipv4");
PRIVATE.addSubnet("fc00::", 7, "ipv6");

/** Metadata services that sit inside an otherwise reachable range. */
const METADATA = new net.BlockList();
METADATA.addAddress("100.100.100.200", "ipv4");
METADATA.addAddress("168.63.129.16", "ipv4");
METADATA.addAddress("fd00:ec2::254", "ipv6");
METADATA.addAddress("fd20:ce::254", "ipv6");

const family = (ip: string) => (net.isIP(ip) === 6 ? "ipv6" : "ipv4");

/**
 * Whether a label may go to this IP address: private or public unicast.
 * Loopback, link-local, metadata, unspecified and multicast addresses are
 * refused, also written as IPv4-mapped IPv6 (BlockList reads those as the
 * IPv4 address they carry).
 */
export function isPrinterAddress(ip: string): boolean {
  if (net.isIP(ip) === 0 || ip.includes("%")) return false;
  if (METADATA.check(ip, family(ip))) return false;
  return PRIVATE.check(ip, family(ip)) || isPublicUnicastAddress(ip);
}

type Rule = {
  /** A host name; null when the rule names addresses, or everything. */
  name: string | null;
  addresses: net.BlockList | null;
  from: number;
  to: number;
};

function parseRule(value: string): Rule | null {
  const text = value.trim().toLowerCase();
  // "[v6]:ports", "v6" without ports, or "host:ports".
  const match =
    /^\[([^\]]+)\](?::(.+))?$/.exec(text) ??
    (text.split(":").length > 2
      ? [text, text, undefined]
      : /^([^:]+)(?::(.+))?$/.exec(text));
  if (!match) return null;
  const host = match[1] ?? "";
  const ports = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(
    match[2] ?? `${PRINTER_PORTS.from}-${PRINTER_PORTS.to}`,
  );
  if (!ports) return null;
  const from = Number(ports[1]);
  const to = Number(ports[2] ?? ports[1]);
  if (from < 1 || to > 65_535 || from > to) return null;
  if (host === "*") return { name: null, addresses: null, from, to };
  const [base = "", bits] = host.split("/");
  const version = net.isIP(base);
  if (version === 0) {
    return /^[a-z0-9.-]+$/.test(host)
      ? { name: host, addresses: null, from, to }
      : null;
  }
  const size = version === 4 ? 32 : 128;
  const prefix = bits === undefined ? size : Number(bits);
  if (!/^\d{1,3}$/.test(bits ?? "0") || prefix > size) return null;
  const addresses = new net.BlockList();
  addresses.addSubnet(base, prefix, family(base));
  return { name: null, addresses, from, to };
}

/**
 * The operator's rules, read on every call: comma-separated `host`,
 * `host:port` or `host:from-to`, where a host is a name, an address, a
 * range (10.0.20.0/24) or `*`. Unset: any host on ports 9100-9109. Set but
 * unreadable: nothing, never everything.
 */
function operatorRules(): Rule[] {
  const value = process.env.MARGAYA_PRINTER_ALLOWED_HOSTS?.trim() || "*";
  return value.split(",").flatMap((entry) => parseRule(entry) ?? []);
}

const inRule = (rule: Rule, host: string, address: string | null) =>
  rule.name !== null
    ? rule.name === host
    : rule.addresses === null ||
      // A name's address is only known when it is resolved, at the send.
      address === null ||
      rule.addresses.check(address, family(address));

/**
 * What can be said about host:port without asking the network: "host" when
 * this server never prints there, "port" when it does but not on that port.
 * A name that passes is checked again by its address when a label is sent.
 */
export function refusedDestination(
  host: string,
  port: number,
): "host" | "port" | null {
  const address = net.isIP(host) ? host : null;
  if (address ? !isPrinterAddress(address) : /(^|\.)localhost$/.test(host)) {
    return "host";
  }
  const rules = operatorRules().filter((rule) => inRule(rule, host, address));
  if (rules.length === 0) return "host";
  return rules.some((rule) => port >= rule.from && port <= rule.to)
    ? null
    : "port";
}

/**
 * Resolves the host once and answers the addresses to connect to. Every
 * address must be one this server may print to, so a name that points at
 * the server itself is refused, and the connection uses this answer instead
 * of asking again.
 */
export async function resolvePrinter(
  host: string,
  port: number,
): Promise<{ address: string; family: number }[]> {
  if (refusedDestination(host, port)) throw new Error(PRINTER_UNREACHABLE);
  const found = net.isIP(host)
    ? [{ address: host, family: net.isIP(host) }]
    : await lookup(host, { all: true, verbatim: true });
  const rules = operatorRules().filter(
    (rule) => port >= rule.from && port <= rule.to,
  );
  const allowed = found.every(
    ({ address }) =>
      isPrinterAddress(address) &&
      rules.some((rule) => inRule(rule, host, address)),
  );
  if (found.length === 0 || !allowed) throw new Error(PRINTER_UNREACHABLE);
  return found;
}
