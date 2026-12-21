import { EventEmitter } from "node:events";
import net, { type LookupFunction } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { lookup } = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup, default: { lookup } }));

import {
  isPrinterAddress,
  refusedDestination,
  resolvePrinter,
} from "../../../apps/api/src/printing/destination";
import { printTransport } from "../../../apps/api/src/printing/transport";

beforeEach(() => {
  lookup.mockReset();
  vi.stubEnv("MARGAYA_PRINTER_ALLOWED_HOSTS", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("printer addresses", () => {
  it("takes private and public unicast addresses", () => {
    for (const ip of [
      "10.0.0.25",
      "172.16.4.1",
      "192.168.1.50",
      "100.64.0.9",
      "8.8.8.8",
      "fd12:3456::25",
      "2606:4700::1111",
      "::ffff:192.168.1.50",
    ]) {
      expect(isPrinterAddress(ip), ip).toBe(true);
    }
  });

  it("refuses the server itself, link-local, metadata and the rest", () => {
    for (const ip of [
      "127.0.0.1",
      "127.8.8.8",
      "0.0.0.0",
      "169.254.169.254",
      "169.254.1.1",
      "100.100.100.200",
      "168.63.129.16",
      "224.0.0.1",
      "255.255.255.255",
      "::",
      "::1",
      "fe80::1",
      "fe80::1%eth0",
      "ff02::1",
      "fd00:ec2::254",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::ffff:169.254.169.254",
      "::ffff:100.100.100.200",
      "64:ff9b::7f00:1",
      "printer.local",
      "",
    ]) {
      expect(isPrinterAddress(ip), ip).toBe(false);
    }
  });
});

describe("what the server prints to", () => {
  it("is ports 9100 to 9109 on any host by default", () => {
    expect(refusedDestination("10.0.0.25", 9100)).toBeNull();
    expect(refusedDestination("printer.local", 9109)).toBeNull();
    expect(refusedDestination("10.0.0.25", 9110)).toBe("port");
    expect(refusedDestination("10.0.0.25", 22)).toBe("port");
    expect(refusedDestination("127.0.0.1", 9100)).toBe("host");
    expect(refusedDestination("localhost", 9100)).toBe("host");
    expect(refusedDestination("a.localhost", 9100)).toBe("host");
  });

  it("is what the operator lists, and nothing more", () => {
    vi.stubEnv(
      "MARGAYA_PRINTER_ALLOWED_HOSTS",
      "10.0.20.0/24, labels.example.com:6101, [fd12::25]:9100-9101",
    );
    expect(refusedDestination("10.0.20.7", 9101)).toBeNull();
    expect(refusedDestination("10.0.21.7", 9100)).toBe("host");
    expect(refusedDestination("labels.example.com", 6101)).toBeNull();
    expect(refusedDestination("10.0.20.7", 6101)).toBe("port");
    expect(refusedDestination("fd12::25", 9101)).toBeNull();
    expect(refusedDestination("fd12::26", 9101)).toBe("host");
  });

  it("never lets the operator's list open the server itself", () => {
    vi.stubEnv("MARGAYA_PRINTER_ALLOWED_HOSTS", "127.0.0.1:9100,*:1-65535");
    expect(refusedDestination("127.0.0.1", 9100)).toBe("host");
    expect(refusedDestination("10.0.0.25", 22)).toBeNull();
  });

  it("allows nothing when the list can't be read", () => {
    for (const value of ["10.0.0.0/99", "host:port", "*:0", "*:9109-9100"]) {
      vi.stubEnv("MARGAYA_PRINTER_ALLOWED_HOSTS", value);
      expect(refusedDestination("10.0.0.25", 9100), value).toBe("host");
    }
  });
});

describe("resolving a printer", () => {
  it("refuses a name when any of its addresses is refused", async () => {
    lookup.mockResolvedValue([
      { address: "10.0.0.25", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]);
    await expect(resolvePrinter("printer.local", 9100)).rejects.toThrow(
      "PRINTER_UNREACHABLE",
    );
  });

  it("checks a name's address against the operator's ranges", async () => {
    vi.stubEnv("MARGAYA_PRINTER_ALLOWED_HOSTS", "10.0.20.0/24");
    lookup.mockResolvedValue([{ address: "10.0.21.7", family: 4 }]);
    await expect(resolvePrinter("printer.local", 9100)).rejects.toThrow(
      "PRINTER_UNREACHABLE",
    );
    lookup.mockResolvedValue([{ address: "10.0.20.7", family: 4 }]);
    await expect(resolvePrinter("printer.local", 9100)).resolves.toHaveLength(
      1,
    );
  });
});

describe("sending", () => {
  const socket = (on: (socket: EventEmitter) => void) => {
    const fake = Object.assign(new EventEmitter(), {
      destroy: vi.fn(),
      end: vi.fn((_text: string, _encoding: string, done: () => void) =>
        done(),
      ),
    });
    queueMicrotask(() => on(fake));
    return fake;
  };
  const input = { host: "printer.local", port: 9100, payload: "^XA^XZ" };

  it("asks for the name once and connects to the checked address", async () => {
    lookup.mockResolvedValue([{ address: "10.0.0.25", family: 4 }]);
    const connect = vi
      .spyOn(net, "createConnection")
      .mockImplementation((() => socket((s) => s.emit("connect"))) as never);
    await printTransport.send(input);
    expect(lookup).toHaveBeenCalledTimes(1);
    const options = connect.mock.calls[0]?.[0] as unknown as {
      lookup: LookupFunction;
    };
    // A later answer for the same name is not asked for, nor used.
    lookup.mockResolvedValue([{ address: "127.0.0.1", family: 4 }]);
    const answer = vi.fn();
    options.lookup("printer.local", {}, answer);
    expect(answer).toHaveBeenCalledWith(null, "10.0.0.25", 4);
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it("does not connect at all to a refused address", async () => {
    const connect = vi.spyOn(net, "createConnection");
    lookup.mockResolvedValue([{ address: "169.254.169.254", family: 4 }]);
    await expect(printTransport.send(input)).rejects.toThrow(
      "PRINTER_UNREACHABLE",
    );
    await expect(
      printTransport.send({ ...input, host: "::ffff:127.0.0.1" }),
    ).rejects.toThrow("PRINTER_UNREACHABLE");
    expect(connect).not.toHaveBeenCalled();
  });

  it("gives every failure the same answer", async () => {
    const messages: string[] = [];
    const attempt = () =>
      printTransport
        .send({ ...input, timeoutMs: 20 })
        .catch((error: Error) => messages.push(error.message));
    const connect = vi.spyOn(net, "createConnection");

    lookup.mockRejectedValueOnce(new Error("ENOTFOUND printer.local"));
    await attempt();
    lookup.mockResolvedValue([{ address: "10.0.0.25", family: 4 }]);
    connect.mockImplementation((() =>
      socket((s) => s.emit("error", new Error("ECONNREFUSED")))) as never);
    await attempt();
    connect.mockImplementation((() => socket(() => {})) as never);
    await attempt();
    expect(messages).toEqual([
      "PRINTER_UNREACHABLE",
      "PRINTER_UNREACHABLE",
      "PRINTER_UNREACHABLE",
    ]);
  });

  it("does not print after it gave up waiting for the name", async () => {
    const connect = vi.spyOn(net, "createConnection");
    let answer: (value: unknown) => void = () => {};
    lookup.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await expect(
      printTransport.send({ ...input, timeoutMs: 10 }),
    ).rejects.toThrow("PRINTER_UNREACHABLE");
    answer([{ address: "10.0.0.25", family: 4 }]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(connect).not.toHaveBeenCalled();
  });
});
