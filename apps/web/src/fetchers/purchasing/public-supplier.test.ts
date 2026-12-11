import { afterEach, expect, it, vi } from "vitest";
import {
  confirmPublicOrder,
  declinePublicQuote,
  getPublicOrder,
  getPublicQuote,
  submitPublicQuote,
} from "./public-supplier";

// Through the real client: the link's token has to reach the API, and only
// as a header.

const TOKEN = "a-token-from-a-link";

afterEach(() => {
  vi.unstubAllGlobals();
});

it.each([
  ["reads a quote", () => getPublicQuote(TOKEN)],
  [
    "answers a quote",
    () => submitPublicQuote(TOKEN, { name: "Jo", currency: "USD", lines: [] }),
  ],
  [
    "declines a quote",
    () => declinePublicQuote(TOKEN, { name: "Jo", reason: null }),
  ],
  ["reads an order", () => getPublicOrder(TOKEN)],
  [
    "confirms an order",
    () => confirmPublicOrder(TOKEN, { name: "Jo", revision: 1 }),
  ],
])("%s with the token in a header, not in the address", async (_, call) => {
  const fetched = vi.fn(async (_input: unknown, _init?: RequestInit) =>
    Response.json({}),
  );
  vi.stubGlobal("fetch", fetched);
  await call();
  const [address, init] = fetched.mock.calls[0] ?? [];
  expect(new Headers(init?.headers).get("x-share-token")).toBe(TOKEN);
  expect(String(address)).not.toContain(TOKEN);
  expect(String(init?.body ?? "")).not.toContain(TOKEN);
});
