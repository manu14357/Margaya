import { and, eq, isNotNull, lt, sql } from "drizzle-orm";
import db from "../database";
import { salesQuoteTable, workspaceAppTable } from "../database/schema";
import { SALES_APP_KEY, SALES_EVENTS } from "../sales/types";
import { HOURLY_JOB_HOLD_MS, withJobLease } from "../scheduler/leader-lock";
import { workspaceToday } from "../utils/timezone";
import {
  announceQuote,
  onQuote,
  publishQuoteEvent,
  quoteHistory,
} from "./core";
import { notifyQuoteExpired } from "./notify";

// Sent quotes whose last day is over in their workspace's time zone become
// "expired". Hourly, so a quote ends at most an hour after its midnight, on
// one instance at a time, with or without Redis. Reads and answers already go
// by the day itself; this writes it down and tells the owner, once: the
// status is checked again under the quote's lock.

const EXPIRY_LEASE = "sales-quote-expiry";
const LEASE_MS = 10 * 60 * 1000;
const WORKSPACES = 500;
const QUOTES = 500;

export type QuoteExpiryOutcome = { degraded: boolean; expired: number };

export async function expireQuotesOf(
  workspaceId: string,
  today: string,
): Promise<number> {
  const over = await db
    .select({ id: salesQuoteTable.id })
    .from(salesQuoteTable)
    .where(
      and(
        eq(salesQuoteTable.workspaceId, workspaceId),
        eq(salesQuoteTable.status, "sent"),
        lt(salesQuoteTable.expiresOn, today),
      ),
    )
    .orderBy(salesQuoteTable.expiresOn)
    .limit(QUOTES);
  let expired = 0;
  for (const { id } of over) {
    const { result } = await onQuote(
      { workspaceId, userId: null, quoteId: id },
      "quote_expire",
      async ({ quote }, context) => {
        // Answered, revised or cancelled a moment ago.
        if (quote.status !== "sent") return false;
        const [saved] = await context.tx
          .update(salesQuoteTable)
          .set({ status: "expired", updatedAt: new Date() })
          .where(eq(salesQuoteTable.id, quote.id))
          .returning();
        if (!saved) return false;
        await quoteHistory(context.tx, quote, "expired", null);
        announceQuote(context, quote);
        await publishQuoteEvent(
          context,
          SALES_EVENTS.quoteExpired,
          saved,
          null,
          quote.status,
        );
        context.afterCommit(() => notifyQuoteExpired(saved));
        return true;
      },
    );
    if (result) expired += 1;
  }
  return expired;
}

async function expireQuotes(now: Date): Promise<QuoteExpiryOutcome> {
  let degraded = false;
  let expired = 0;
  const workspaces = await db
    .selectDistinct({ id: salesQuoteTable.workspaceId })
    .from(salesQuoteTable)
    .innerJoin(
      workspaceAppTable,
      and(
        eq(workspaceAppTable.workspaceId, salesQuoteTable.workspaceId),
        eq(workspaceAppTable.appKey, SALES_APP_KEY),
        eq(workspaceAppTable.enabled, true),
      ),
    )
    .where(
      and(
        eq(salesQuoteTable.status, "sent"),
        isNotNull(salesQuoteTable.expiresOn),
        // No time zone is more than a day ahead of UTC.
        sql`${salesQuoteTable.expiresOn} < (${now.toISOString()}::timestamptz at time zone 'UTC')::date + 1`,
      ),
    )
    .limit(WORKSPACES);
  for (const { id } of workspaces) {
    try {
      expired += await expireQuotesOf(id, await workspaceToday(id));
    } catch (error) {
      degraded = true;
      console.error("sales: failed to expire quotes", error);
    }
  }
  return { degraded, expired };
}

/** The scheduler entry: one bounded pass on one instance at a time. */
export function runQuoteExpiry(now: Date = new Date()) {
  return withJobLease(
    EXPIRY_LEASE,
    () => expireQuotes(now),
    () => ({ degraded: false, expired: 0 }),
    { leaseMs: LEASE_MS, holdMs: HOURLY_JOB_HOLD_MS },
  );
}
