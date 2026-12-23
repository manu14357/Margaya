import { eq } from "drizzle-orm";
import { createRedactor } from "../ai/redact";
import db from "../database";
import { memberProfileTable } from "../database/schema";
import { peopleOf } from "../people/members";

// Text that goes to a model without the people in it: ideas from the
// suggestion box and a technician's notes. Every member's name is taken
// out the same way, so a missing name never points at one of them.
// Unlike the gateway's redaction nothing is put back into the answer.

const PLACEHOLDER = /\[(EMAIL|PHONE|CARD|IBAN|SECRET)_\d+\]/g;
const MIN_NAME = 3;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const whole = (text: string, flags: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${escaped(text)}(?![\\p{L}\\p{N}])`, flags);

// "₹ 1,200.50", "$40", "40 EUR", "1.200 €".
const CURRENCY =
  "(?:USD|EUR|GBP|INR|JPY|CNY|CHF|AUD|CAD|SEK|NOK|DKK|PLN|TRY|BRL|MXN|KRW|SGD|AED|SAR|ZAR|RUB|UAH|AZN|IDR|VND|Rs\\.?|[$€£¥₹₩₽₺₴₫₼])";
const NUMBER = "\\d(?:[\\d.,' \\u00a0]*\\d)?";
const MONEY = new RegExp(
  `(?<![\\p{L}])${CURRENCY}\\s?${NUMBER}|${NUMBER}\\s?${CURRENCY}(?![\\p{L}])`,
  "gu",
);

/** Pure: amounts of money become [amount]. */
export function maskMoney(text: string): string {
  return text.replace(MONEY, "[amount]");
}

/**
 * Pure: takes the given names (whole, and each part of three letters or
 * more as it is written), addresses, phone numbers and secrets out.
 */
export function scrubText(text: string, names: readonly string[]): string {
  let out = createRedactor()
    .redact(text)
    .replace(PLACEHOLDER, (_, kind: string) => `[${kind.toLowerCase()}]`);
  const full = [...new Set(names.map((name) => name.trim()))]
    .filter((name) => name.length >= MIN_NAME)
    .sort((a, b) => b.length - a.length);
  for (const name of full) out = out.replace(whole(name, "giu"), "[name]");
  const parts = new Set(
    full
      .flatMap((name) => name.split(/[\s.,_-]+/))
      .filter(
        // A part is only a name as it is written: "Mark", not "mark the bin".
        (part) => part.length >= MIN_NAME && !/^\d+$/.test(part),
      ),
  );
  for (const part of parts) out = out.replace(whole(part, "gu"), "[name]");
  return out.replace(/\[name\](?:\s+\[name\])+/g, "[name]");
}

/** The names, emails and employee numbers of everyone in the workspace. */
export async function workspaceNames(workspaceId: string): Promise<string[]> {
  const [people, profiles] = await Promise.all([
    peopleOf(db, workspaceId),
    db
      .select({ number: memberProfileTable.employeeNumber })
      .from(memberProfileTable)
      .where(eq(memberProfileTable.workspaceId, workspaceId)),
  ]);
  return [
    ...people.flatMap((person) => [person.name, person.email]),
    ...profiles.flatMap(({ number }) => (number ? [number] : [])),
  ];
}
