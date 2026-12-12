import { divideDecimal, isDecimalString } from "@margaya/apps";
import { and, asc, desc, eq, lte } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { exchangeRateTable } from "../database/schema";
import { companyCurrency } from "../item-cost/service";
import { announceExchangeRatesChanged } from "../ws/settings-hints";
import type { Executor } from "./db";

// The workspace's exchange rates (P4-1). A row says what one unit of a
// currency was worth in the company currency from a day on. Conversions go
// through the company currency; whoever converts stores the rate it used,
// so a rate added or removed later never changes a cost already written.

export const RATE_SCALE = 10;
const CURRENCY = /^[A-Z]{3}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export type ExchangeRateRow = typeof exchangeRateTable.$inferSelect;

/** The rate of `currency` in the company currency on `date`, or null. */
async function rateInCompany(
  executor: Executor,
  workspaceId: string,
  currency: string,
  date: string,
): Promise<string | null> {
  const [row] = await executor
    .select({ rate: exchangeRateTable.rate })
    .from(exchangeRateTable)
    .where(
      and(
        eq(exchangeRateTable.workspaceId, workspaceId),
        eq(exchangeRateTable.currency, currency),
        lte(exchangeRateTable.validFrom, date),
      ),
    )
    .orderBy(desc(exchangeRateTable.validFrom))
    .limit(1);
  return row?.rate ?? null;
}

/**
 * What one unit of `from` is worth in `to` on `date`: "1" for the same
 * currency, null when a needed rate is missing that day.
 */
export async function exchangeRateOn(
  executor: Executor,
  input: { workspaceId: string; from: string; to: string; date: string },
): Promise<string | null> {
  const { workspaceId, from, to, date } = input;
  if (from === to) return "1";
  const company = await companyCurrency(executor, workspaceId);
  const fromRate =
    from === company
      ? "1"
      : await rateInCompany(executor, workspaceId, from, date);
  const toRate =
    to === company ? "1" : await rateInCompany(executor, workspaceId, to, date);
  if (fromRate === null || toRate === null) return null;
  return divideDecimal(fromRate, toRate, RATE_SCALE);
}

/** Whether `from` can ever be converted to `to`: some rate exists. */
export async function canConvert(
  executor: Executor,
  input: { workspaceId: string; from: string; to: string },
): Promise<boolean> {
  return (
    (await exchangeRateOn(executor, { ...input, date: "9999-12-31" })) !== null
  );
}

export async function listExchangeRates(workspaceId: string) {
  const [rows, company] = await Promise.all([
    db
      .select()
      .from(exchangeRateTable)
      .where(eq(exchangeRateTable.workspaceId, workspaceId))
      .orderBy(
        asc(exchangeRateTable.currency),
        desc(exchangeRateTable.validFrom),
      ),
    companyCurrency(db, workspaceId),
  ]);
  return {
    companyCurrency: company,
    rates: rows.map((row) => ({
      id: row.id,
      currency: row.currency,
      rate: row.rate,
      validFrom: row.validFrom,
      createdAt: row.createdAt,
    })),
  };
}

/**
 * Adds a rate. One per currency and day: a second for the same day is 409.
 * A rate for the company currency itself is 422 (it is always 1).
 */
export async function addExchangeRate(input: {
  workspaceId: string;
  userId: string;
  currency: string;
  rate: string;
  validFrom: string;
}) {
  const currency = input.currency.trim().toUpperCase();
  if (!CURRENCY.test(currency)) {
    throw new HTTPException(422, { message: "currency: a 3-letter code" });
  }
  if (
    !isDecimalString(input.rate) ||
    input.rate.startsWith("-") ||
    Number(input.rate) <= 0
  ) {
    throw new HTTPException(422, { message: "rate: a number above 0" });
  }
  if (!DAY.test(input.validFrom)) {
    throw new HTTPException(422, { message: "validFrom: a date" });
  }
  if (currency === (await companyCurrency(db, input.workspaceId))) {
    throw new HTTPException(422, {
      message: "The company currency is always worth 1 of itself.",
    });
  }
  const [row] = await db
    .insert(exchangeRateTable)
    .values({
      workspaceId: input.workspaceId,
      currency,
      rate: input.rate,
      validFrom: input.validFrom,
      createdBy: input.userId,
    })
    .onConflictDoNothing()
    .returning();
  if (!row) {
    throw new HTTPException(409, {
      message: `${currency} has a rate from ${input.validFrom} already. Remove it first.`,
    });
  }
  await announceExchangeRatesChanged(input.workspaceId, row.id);
  return row;
}

/**
 * Removes a rate. Costs priced with it keep it: each stored the rate it
 * used, so nothing written changes.
 */
export async function deleteExchangeRate(workspaceId: string, id: string) {
  const [row] = await db
    .delete(exchangeRateTable)
    .where(
      and(
        eq(exchangeRateTable.workspaceId, workspaceId),
        eq(exchangeRateTable.id, id),
      ),
    )
    .returning({ id: exchangeRateTable.id });
  if (!row)
    throw new HTTPException(404, { message: "Exchange rate not found" });
  await announceExchangeRatesChanged(workspaceId, row.id);
  return row;
}
