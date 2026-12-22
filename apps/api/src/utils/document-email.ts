import { z } from "../openapi";

// The addresses a document email goes to. Every document email (quote,
// order, invoice, purchase order, estimate, service report, return slip)
// takes the same copy list, so one rule decides how it is read.

export const MAX_CC = 10;

const address = z.string().trim().toLowerCase().pipe(z.email());

export const ccField = z.array(address).max(MAX_CC).default([]).openapi({
  description:
    "Copies: these people get the same email and see who else got it. Someone already in to is left out.",
});

const unique = (list: readonly string[]) => [
  ...new Set(
    list.map((one) => one.trim().toLowerCase()).filter((one) => one !== ""),
  ),
];

/** One header each; a copy never goes to someone the mail is already for. */
export function emailAddresses(
  to: readonly string[],
  cc: readonly string[] = [],
): { to: string; cc: string | null } {
  const main = unique(to);
  const copies = unique(cc).filter((one) => !main.includes(one));
  return {
    to: main.join(", "),
    cc: copies.length > 0 ? copies.join(", ") : null,
  };
}
