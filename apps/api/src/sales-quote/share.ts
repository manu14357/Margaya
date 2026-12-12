import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { customerContactTable, salesQuoteTable } from "../database/schema";
import { maySeeSalesPrices, publishSalesChange } from "../sales/platform";
import { salesSettings } from "../sales/settings";
import { SALES_QUOTE_RECORD_TYPE } from "../sales/types";
import {
  registerSharedRecord,
  type SharedRecordRef,
} from "../share-link/registry";
import { MAX_LINK_DAYS } from "../share-link/service";
import { daySpan } from "../utils/calendar-date";
import type { Transaction } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { lockQuote } from "./core";
import { effectiveStatus } from "./status";
import { QUOTE_NOT_FOUND } from "./types";

// A quote behind a link: who may share it, and when.

const notFound = () => new HTTPException(404, { message: QUOTE_NOT_FOUND });

/**
 * How long a link to a quote lives: the workspace's own setting, and at
 * least through the quote's last day.
 */
export function quoteLinkDays(
  settingDays: number,
  today: string,
  expiresOn: string | null,
): number {
  // The last day itself counts, and one more wherever the customer is.
  const needed = expiresOn ? daySpan(today, expiresOn) + 2 : 0;
  return Math.min(Math.max(settingDays, needed, 1), MAX_LINK_DAYS);
}

registerSharedRecord(SALES_QUOTE_RECORD_TYPE, {
  read: { sales_quote: ["read"] },
  share: { sales_quote: ["send"] },
  showsHiddenPrices: async (c: Context) => !(await maySeeSalesPrices(c)),
  // Quotes belong to no project; one of another workspace is not found.
  projectOf: async (_c: Context, ref: SharedRecordRef) => {
    const [row] = await db
      .select({ id: salesQuoteTable.id })
      .from(salesQuoteTable)
      .where(
        and(
          eq(salesQuoteTable.id, ref.recordId),
          eq(salesQuoteTable.workspaceId, ref.workspaceId),
        ),
      )
      .limit(1);
    if (!row) throw notFound();
    return null;
  },
  lockShareable: async (tx: Transaction, ref: SharedRecordRef) => {
    const quote = await lockQuote(tx, ref.workspaceId, ref.recordId);
    if (!quote) throw notFound();
    const today = await workspaceToday(ref.workspaceId, tx);
    if (effectiveStatus(quote, today) !== "sent") {
      throw new HTTPException(422, {
        message:
          quote.status === "draft"
            ? "Send the quote before you share it"
            : "The quote no longer waits for an answer",
      });
    }
    if (!quote.contactId) return { contact: null };
    const [contact] = await tx
      .select({
        name: customerContactTable.name,
        email: customerContactTable.email,
      })
      .from(customerContactTable)
      .where(eq(customerContactTable.id, quote.contactId))
      .limit(1);
    return { contact: contact ?? null };
  },
  publish: ({ workspaceId, recordId }) =>
    publishSalesChange({
      workspaceId,
      recordType: SALES_QUOTE_RECORD_TYPE,
      recordId,
    }),
  defaultDays: async (tx, workspaceId) =>
    (await salesSettings(tx, workspaceId)).shareLinkDays,
});
