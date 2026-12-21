import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  assertCustomerParts,
  customerProblems,
  loadCustomer,
} from "../customer/service";
import {
  customerContactTable,
  customerSiteTable,
  salesQuoteLineTable,
  salesQuoteTable,
  workspaceUserTable,
} from "../database/schema";
import { documentExchangeRate } from "../finance/sales-tax";
import type { Executor } from "../inventory/catalog";
import { linkRecordToTask } from "../record-link/service";
import { takeNextNumber } from "../sales/platform";
import { salesSettings } from "../sales/settings";
import { SALES_QUOTE_RECORD_TYPE } from "../sales/types";
import { isValidDateString } from "../utils/calendar-date";
import {
  assertPreflight,
  type PostingContext,
  type Transaction,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { announceQuote, quoteAcknowledged, quoteHistory } from "./core";
import {
  type PreparedQuoteLine,
  prepareQuoteLine,
  type QuoteLineInput,
  quoteRuleProblems,
  writeBreaks,
} from "./lines";
import { MAX_LINES } from "./types";

export type { QuoteBreakInput, QuoteLineInput } from "./lines";

// Sales quotes as the other folders use them: the pipeline and the request
// intake start a draft here.

/** The customer's primary contact and default addresses. */
export async function customerDefaults(
  executor: Executor,
  customerId: string,
): Promise<{
  contactId: string | null;
  shipToId: string | null;
  billToId: string | null;
}> {
  const [contact] = await executor
    .select({ id: customerContactTable.id })
    .from(customerContactTable)
    .where(
      and(
        eq(customerContactTable.customerId, customerId),
        eq(customerContactTable.isPrimary, true),
      ),
    )
    .limit(1);
  const sites = await executor
    .select({
      id: customerSiteTable.id,
      isShipTo: customerSiteTable.isShipTo,
      isBillTo: customerSiteTable.isBillTo,
    })
    .from(customerSiteTable)
    .where(eq(customerSiteTable.customerId, customerId));
  return {
    contactId: contact?.id ?? null,
    shipToId: sites.find((site) => site.isShipTo)?.id ?? null,
    billToId: sites.find((site) => site.isBillTo)?.id ?? null,
  };
}

export async function assertQuoteOwner(
  executor: Executor,
  workspaceId: string,
  userId: string,
) {
  const [member] = await executor
    .select({ id: workspaceUserTable.userId })
    .from(workspaceUserTable)
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        eq(workspaceUserTable.userId, userId),
      ),
    )
    .limit(1);
  if (!member) {
    throw new HTTPException(400, {
      message: "ownerId: not a member of this workspace",
    });
  }
}

/** Saves prepared lines at the end of a quote; answers with their ids. */
export async function insertQuoteLines(
  tx: Transaction,
  quote: { id: string; workspaceId: string },
  lines: readonly PreparedQuoteLine[],
  firstPosition = 0,
): Promise<string[]> {
  const ids: string[] = [];
  for (const [index, { breaks, ...values }] of lines.entries()) {
    const [row] = await tx
      .insert(salesQuoteLineTable)
      .values({
        ...values,
        workspaceId: quote.workspaceId,
        quoteId: quote.id,
        position: firstPosition + index,
      })
      .returning({ id: salesQuoteLineTable.id });
    if (!row) throw new Error("The quote line was not saved");
    await writeBreaks(
      tx,
      { id: row.id, workspaceId: quote.workspaceId },
      breaks.map(({ id: _known, ...entry }) => entry),
    );
    ids.push(row.id);
  }
  return ids;
}

export type CreateSalesQuoteInput = {
  workspaceId: string;
  /** Null when nobody asked: a request that came in by email or form. */
  userId: string | null;
  customerId: string;
  /** Left out: the customer's primary contact and default addresses. */
  contactId?: string | null;
  shipToId?: string | null;
  billToId?: string | null;
  /** The customer's own reference for its request. */
  reference?: string | null;
  ownerId?: string | null;
  /** The customer's currency when left out. */
  currency?: string;
  /** The customer's tax when left out, in percent. */
  taxPercent?: string;
  /** Null or left out: counted from the day it is sent. */
  expiresOn?: string | null;
  terms?: string | null;
  customerNotes?: string | null;
  internalNotes?: string | null;
  /** The pipeline task and the request; the caller may see them. */
  opportunityTaskId?: string | null;
  requestTaskId?: string | null;
  lines?: readonly QuoteLineInput[];
  acknowledgedWarnings?: readonly string[];
};

/**
 * Writes a draft quote, in the caller's transaction. The caller has checked
 * sales_quote:create and, when it names prices, sales_price:read. An inactive
 * customer answers 422; one on hold, and broken sales rules, 409 until they
 * are acknowledged. With `userId` null warnings are only kept in the history.
 */
export async function createSalesQuote(
  context: PostingContext,
  input: CreateSalesQuoteInput,
): Promise<{ id: string; number: string }> {
  const { tx } = context;
  const { workspaceId, userId } = input;
  const wanted = input.lines ?? [];
  if (wanted.length > MAX_LINES) {
    throw new HTTPException(400, {
      message: `A quote has at most ${MAX_LINES} lines`,
    });
  }
  const customer = await loadCustomer(tx, workspaceId, input.customerId);
  await assertCustomerParts(tx, customer, input);
  if (input.ownerId) await assertQuoteOwner(tx, workspaceId, input.ownerId);
  if (input.expiresOn && !isValidDateString(input.expiresOn)) {
    throw new HTTPException(400, { message: "expiresOn: use YYYY-MM-DD" });
  }
  const settings = await salesSettings(tx, workspaceId);
  const defaults = await customerDefaults(tx, customer.id);
  const currency = (input.currency ?? customer.currency).toUpperCase();
  const today = await workspaceToday(workspaceId, tx);

  const lines: PreparedQuoteLine[] = [];
  for (const line of wanted) {
    lines.push(
      await prepareQuoteLine(
        tx,
        { workspaceId, customer, currency, today },
        line,
      ),
    );
  }
  const problems = [
    ...customerProblems(customer, "draft"),
    ...(await quoteRuleProblems(
      tx,
      customer,
      lines.map((line, index) => ({ ...line, id: `new-${index + 1}` })),
    )),
  ];
  const { acknowledged } = assertPreflight(
    problems,
    userId === null
      ? problems.map((problem) => problem.code)
      : input.acknowledgedWarnings,
  );

  const number = await takeNextNumber(tx, {
    workspaceId,
    sequenceKey: SALES_QUOTE_RECORD_TYPE,
  });
  const text = (value: string | null | undefined) => value?.trim() || null;
  const [quote] = await tx
    .insert(salesQuoteTable)
    .values({
      workspaceId,
      number,
      customerId: customer.id,
      contactId:
        input.contactId === undefined ? defaults.contactId : input.contactId,
      shipToId:
        input.shipToId === undefined ? defaults.shipToId : input.shipToId,
      billToId:
        input.billToId === undefined ? defaults.billToId : input.billToId,
      reference: text(input.reference),
      ownerId: input.ownerId ?? userId ?? customer.ownerId,
      expiresOn: input.expiresOn ?? null,
      currency,
      // Today's rate to the company currency, kept with the quote.
      exchangeRate: await documentExchangeRate(
        tx,
        workspaceId,
        currency,
        today,
      ),
      taxPercent: input.taxPercent ?? customer.taxPercent,
      terms: text(
        input.terms === undefined ? settings.quoteTerms : input.terms,
      ),
      customerNotes: text(input.customerNotes),
      internalNotes: text(input.internalNotes),
      opportunityTaskId: input.opportunityTaskId ?? null,
      requestTaskId: input.requestTaskId ?? null,
      createdBy: userId,
      updatedBy: userId,
    })
    .returning();
  if (!quote) throw new Error("The quote was not saved");
  await insertQuoteLines(tx, quote, lines);
  await quoteHistory(tx, quote, "created", userId, {
    customer: customer.name,
    lines: lines.length,
  });
  await quoteAcknowledged(tx, quote, userId, acknowledged);
  await linkQuoteTasks(tx, quote, userId);
  announceQuote(context, quote);
  return { id: quote.id, number };
}

/** The quote shows on its opportunity and on the request it answers. */
export async function linkQuoteTasks(
  tx: Transaction,
  quote: Pick<
    typeof salesQuoteTable.$inferSelect,
    "id" | "workspaceId" | "opportunityTaskId" | "requestTaskId"
  >,
  userId: string | null,
) {
  for (const taskId of new Set([
    quote.opportunityTaskId,
    quote.requestTaskId,
  ])) {
    if (!taskId) continue;
    await linkRecordToTask(tx, {
      workspaceId: quote.workspaceId,
      recordType: SALES_QUOTE_RECORD_TYPE,
      recordId: quote.id,
      taskId,
      userId,
    });
  }
}
