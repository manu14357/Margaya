import net, { type LookupFunction } from "node:net";
import { PRINTER_UNREACHABLE, resolvePrinter } from "./destination";

// Raw TCP printing (port 9100 by default): open, write the ZPL, close. No
// printer drivers, no cloud services. Only hosts on the workspace's
// allow-list are ever reached (service.ts checks before every send), and
// only at addresses and ports this server prints to (destination.ts).

export const PRINT_TIMEOUT_MS = 8000;

export type PrintTransport = {
  send: (input: {
    host: string;
    port: number;
    payload: string;
    timeoutMs?: number;
  }) => Promise<void>;
};

/**
 * Every failure is the same PRINTER_UNREACHABLE: whether the name did not
 * resolve, the port was closed or nothing answered would tell the person
 * printing what else is on the server's network.
 */
async function sendOverTcp(input: {
  host: string;
  port: number;
  payload: string;
  timeoutMs?: number;
}): Promise<void> {
  const host = input.host.replace(/^\[(.*)\]$/, "$1");
  let socket: net.Socket | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expired = false;
  // One deadline for the name, the connection and the write together.
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      expired = true;
      reject(new Error(PRINTER_UNREACHABLE));
    }, input.timeoutMs ?? PRINT_TIMEOUT_MS);
  });
  const deliver = async () => {
    const addresses = await resolvePrinter(host, input.port);
    // Reported as failed already: printing now would print it twice.
    if (expired) return;
    // The checked answer is the connection's own lookup, so a name that
    // resolves differently the second time cannot slip past the check.
    const checked: LookupFunction = (_name, options, callback) => {
      const [first] = addresses;
      if (options.all || !first) callback(null, addresses);
      else callback(null, first.address, first.family);
    };
    await new Promise<void>((resolve, reject) => {
      const open = net.createConnection({
        host,
        port: input.port,
        lookup: checked,
      });
      socket = open;
      open.once("error", reject);
      open.once("close", () => reject(new Error(PRINTER_UNREACHABLE)));
      open.once("connect", () => {
        open.end(input.payload, "utf8", () => resolve());
      });
    });
  };
  try {
    await Promise.race([deliver(), deadline]);
  } catch {
    throw new Error(PRINTER_UNREACHABLE);
  } finally {
    clearTimeout(timer);
    socket?.destroy();
  }
}

/** Swappable in tests; production sends over TCP. */
export const printTransport: PrintTransport = { send: sendOverTcp };
