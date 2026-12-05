import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// DNS rebinding: a name answers a public address to the check and a private
// one to the connection. "rebind.test" does exactly that here: the promise
// lookup (the up-front check) sees a public address, the callback lookup
// (the one a connection uses) sees loopback, where an "internal service"
// listens.
vi.mock("node:dns", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:dns")>();
  const lookup = ((hostname: string, options: unknown, callback: unknown) => {
    const done = (typeof options === "function" ? options : callback) as (
      error: Error | null,
      address: unknown,
      family?: number,
    ) => void;
    if (hostname !== "rebind.test") {
      return (actual.lookup as (...args: unknown[]) => void)(
        hostname,
        options,
        callback,
      );
    }
    const all =
      typeof options === "object" &&
      options !== null &&
      (options as { all?: boolean }).all;
    if (all) done(null, [{ address: "127.0.0.1", family: 4 }]);
    else done(null, "127.0.0.1", 4);
  }) as typeof actual.lookup;
  return { ...actual, default: { ...actual, lookup }, lookup };
});
vi.mock("node:dns/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:dns/promises")>();
  const lookup = (async (hostname: string, options?: unknown) =>
    hostname === "rebind.test"
      ? [{ address: "93.184.216.34", family: 4 }]
      : (actual.lookup as (...args: unknown[]) => unknown)(
          hostname,
          options,
        )) as typeof actual.lookup;
  return { ...actual, default: { ...actual, lookup }, lookup };
});

const { assertPublicDestination, withPublicDispatcher } = await import(
  "../../../apps/api/src/utils/assert-public-destination"
);

/** fetch() wraps connection errors; the cause says what stopped it. */
async function blockedBy(request: Promise<Response>) {
  const error = await request.then(
    () => null,
    (failure: unknown) => failure as { cause?: { name?: string } },
  );
  return error?.cause?.name ?? null;
}

let server: Server;
let port: number;
let hits = 0;

beforeAll(async () => {
  server = createServer((_request, response) => {
    hits += 1;
    response.end("internal secret");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("connection-time destination check", () => {
  it("stops a rebinding name that passed the up-front check", async () => {
    // The test server's port, so only the address decides.
    vi.stubEnv("MARGAYA_OUTBOUND_ALLOWED_PORTS", String(port));
    try {
      const url = `http://rebind.test:${port}/latest/meta-data`;
      // The old guard alone is fooled: the name looks public.
      await expect(
        assertPublicDestination(url, "Webhook"),
      ).resolves.toBeUndefined();

      hits = 0;
      expect(
        await blockedBy(fetch(url, withPublicDispatcher({ method: "GET" }))),
      ).toBe("PrivateDestinationError");
      expect(hits).toBe(0);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("stops a port outside the allowed ones where the connection is made", async () => {
    vi.stubEnv("MARGAYA_OUTBOUND_ALLOWED_PORTS", "");
    try {
      // A redirect to another port never passes assertPublicDestination.
      expect(
        await blockedBy(
          fetch("http://93.184.216.34:6379/", withPublicDispatcher({})),
        ),
      ).toBe("DisallowedPortError");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("stops a raw private IP, as after a redirect", async () => {
    hits = 0;
    expect(
      await blockedBy(
        fetch(`http://127.0.0.1:${port}/`, withPublicDispatcher({})),
      ),
    ).toBe("PrivateDestinationError");
    expect(hits).toBe(0);
  });

  it("leaves requests alone when private destinations are allowed", async () => {
    vi.stubEnv("MARGAYA_ALLOW_PRIVATE_WEBHOOK_DESTINATIONS", "true");
    try {
      hits = 0;
      const response = await fetch(
        `http://127.0.0.1:${port}/`,
        withPublicDispatcher({}),
      );
      expect(await response.text()).toBe("internal secret");
      expect(hits).toBe(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
