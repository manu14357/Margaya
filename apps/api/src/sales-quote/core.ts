import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  customerTable,
  salesOrderTable,
  salesQuoteBreakTable,
  salesQuoteLineTable,
  salesQuoteTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import {
  publishSalesChange,
  publishSalesEvent,
  recordEvent,
} from "../sales/platform";
import { SALES_QUOTE_RECORD_TYPE, type SalesEventName } from "../sales/types";
import {
  acknowledgementChanges,
  type PostingContext,
  type PostingProblem,
  STATUS_CONFLICT_CODE,
  type Transaction,
  withSafePosting,
} from "../utils/posting";
import { assertReadAt } from "../utils/read-at";
import { workspaceToday } from "../utils/timezone";
import {
  allowedQuoteActions,
  effectiveStatus,
  type QuoteAction,
  quoteAllows,
} from "./status";
import { QUOTE_NOT_FOUND } from "./types";

// Loading, locking and announcing a quote. Every change of one quote runs
// through `onQuote`: one transaction, the quote's row locked first, its state
// read under that lock. Of two people answering at once one wins.

export type QuoteRow = typeof salesQuoteTable.$inferSelect;
export type QuoteBreakRow = typeof salesQuoteBreakTable.$inferSelect;
export type QuoteLineRow = typeof salesQuoteLineTable.$inferSelect & {
  breaks: QuoteBreakRow[];
};

export async function loadQuote(
  executor: Executor,
  workspaceId: string,
  quoteId: string,
): Promise<QuoteRow> {
  const [row] = await executor
    .select()
    .from(salesQuoteTable)
    .where(
      and(
        eq(salesQuoteTable.id, quoteId),
        eq(salesQuoteTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: QUOTE_NOT_FOUND });
  return row;
}

export async function lockQuote(
  tx: Transaction,
  workspaceId: string,
  quoteId: string,
): Promise<QuoteRow | undefined> {
  const [row] = await tx
    .select()
    .from(salesQuoteTable)
    .where(
      and(
        eq(salesQuoteTable.id, quoteId),
        eq(salesQuoteTable.workspaceId, workspaceId),
      ),
    )
    .for("update");
  return row;
}

/** The lines of several quotes, each with its quantities, smallest first. */
export async function loadLinesOf(
  executor: Executor,
  quoteIds: readonly string[],
): Promise<Map<string, QuoteLineRow[]>> {
  const byQuote = new Map<string, QuoteLineRow[]>(
    quoteIds.map((id) => [id, []]),
  );
  if (quoteIds.length === 0) return byQuote;
  const lines = await executor
    .select()
    .from(salesQuoteLineTable)
    .where(inArray(salesQuoteLineTable.quoteId, [...quoteIds]))
    .orderBy(asc(salesQuoteLineTable.position), asc(salesQuoteLineTable.id));
  if (lines.length === 0) return byQuote;
  const breaks = await executor
    .select()
    .from(salesQuoteBreakTable)
    .where(
      inArray(
        salesQuoteBreakTable.lineId,
        lines.map((line) => line.id),
      ),
    )
    .orderBy(asc(salesQuoteBreakTable.quantity));
  const byLine = new Map<string, QuoteBreakRow[]>();
  for (const row of breaks) {
    const rows = byLine.get(row.lineId);
    if (rows) rows.push(row);
    else byLine.set(row.lineId, [row]);
  }
  for (const line of lines) {
    byQuote
      .get(line.quoteId)
      ?.push({ ...line, breaks: byLine.get(line.id) ?? [] });
  }
  return byQuote;
}

export async function loadQuoteLines(
  executor: Executor,
  quoteId: string,
): Promise<QuoteLineRow[]> {
  return (await loadLinesOf(executor, [quoteId])).get(quoteId) ?? [];
}

/** The order made from a quote, unless it was cancelled. */
export async function liveOrderOf(executor: Executor, quoteId: string) {
  const [order] = await executor
    .select({
      id: salesOrderTable.id,
      number: salesOrderTable.number,
      status: salesOrderTable.status,
    })
    .from(salesOrderTable)
    .where(
      and(
        eq(salesOrderTable.quoteId, quoteId),
        ne(salesOrderTable.status, "cancelled"),
      ),
    )
    .limit(1);
  return order ?? null;
}

export type QuoteCall = {
  workspaceId: string;
  /** Null for the customer, on the quote's page, and for the daily job. */
  userId: string | null;
  quoteId: string;
  idempotencyKey?: string | null;
  /** The quote's updatedAt when the caller read it. */
  readAt?: string;
};

export type LockedQuote = {
  quote: QuoteRow;
  lines: QuoteLineRow[];
  /** Today, in the workspace's time zone. */
  today: string;
  order: Awaited<ReturnType<typeof liveOrderOf>>;
};

export function onQuote<Result>(
  call: QuoteCall,
  scope: string,
  run: (state: LockedQuote, context: PostingContext) => Promise<Result>,
): Promise<{ result: Result; replayed: boolean }> {
  return withSafePosting(
    {
      workspaceId: call.workspaceId,
      userId: call.userId,
      scope: `sales.${scope}`,
      recordType: SALES_QUOTE_RECORD_TYPE,
      recordId: call.quoteId,
      idempotencyKey: call.idempotencyKey,
      lock: (tx) => lockQuote(tx, call.workspaceId, call.quoteId),
      notFoundMessage: QUOTE_NOT_FOUND,
    },
    async (quote, context) => {
      assertReadAt(quote, call.readAt);
      return run(await stateOf(context.tx, quote), context);
    },
  );
}

/** What a locked quote needs for its checks. */
export async function stateOf(
  tx: Transaction,
  quote: QuoteRow,
): Promise<LockedQuote> {
  return {
    quote,
    lines: await loadQuoteLines(tx, quote.id),
    today: await workspaceToday(quote.workspaceId, tx),
    order: await liveOrderOf(tx, quote.id),
  };
}

/** 409 (STATUS_CONFLICT) unless the quote's state allows `action`. */
export function assertQuoteAllows(
  action: QuoteAction,
  { quote, today, order }: Pick<LockedQuote, "quote" | "today" | "order">,
): void {
  const status = effectiveStatus(quote, today);
  if (quoteAllows(action, status, order !== null)) return;
  const message = order
    ? `${order.number} was made from this quote. Cancel that order first.`
    : `The quote is ${status.replaceAll("_", " ")}, so this isn't possible now.`;
  throw new HTTPException(409, {
    message,
    res: new Response(
      JSON.stringify({
        code: STATUS_CONFLICT_CODE,
        message,
        status,
        action,
        allowedActions: allowedQuoteActions(status, order !== null, () => true),
      }),
      { status: 409, headers: { "Content-Type": "application/json" } },
    ),
  });
}

/** One entry of the quote's history. Never pass prices, totals or costs. */
export function quoteHistory(
  tx: Transaction,
  quote: Pick<QuoteRow, "id" | "workspaceId">,
  action: string,
  actorId: string | null,
  changes?: Record<string, unknown> | null,
) {
  return recordEvent(tx, {
    workspaceId: quote.workspaceId,
    recordType: SALES_QUOTE_RECORD_TYPE,
    recordId: quote.id,
    action,
    actorId,
    changes: changes ?? null,
  });
}

/** Keeps the warnings somebody accepted in the quote's history. */
export async function quoteAcknowledged(
  tx: Transaction,
  quote: Pick<QuoteRow, "id" | "workspaceId">,
  userId: string | null,
  acknowledged: PostingProblem[],
) {
  if (acknowledged.length === 0) return;
  await quoteHistory(
    tx,
    quote,
    "warnings_acknowledged",
    userId,
    acknowledgementChanges(acknowledged),
  );
}

/** Tells open clients, after the commit, that the quote changed. */
export function announceQuote(
  context: Pick<PostingContext, "afterCommit">,
  quote: Pick<QuoteRow, "id" | "workspaceId">,
) {
  context.afterCommit(() =>
    publishSalesChange({
      workspaceId: quote.workspaceId,
      recordType: SALES_QUOTE_RECORD_TYPE,
      recordId: quote.id,
    }),
  );
}

/** "QT-00012", or "QT-00012 rev. 2" from the first revision on. */
export function quoteLabel(quote: Pick<QuoteRow, "number" | "revision">) {
  return quote.revision > 0
    ? `${quote.number} rev. ${quote.revision}`
    : quote.number;
}

/** After the commit: the number, the customer and statuses, never money. */
export async function publishQuoteEvent(
  context: PostingContext,
  name: SalesEventName,
  quote: QuoteRow,
  userId: string | null,
  previous?: string,
) {
  const [customer] = await context.tx
    .select({
      id: customerTable.id,
      number: customerTable.number,
      name: customerTable.name,
    })
    .from(customerTable)
    .where(eq(customerTable.id, quote.customerId));
  if (!customer) return;
  context.afterCommit(() =>
    publishSalesEvent(name, {
      workspaceId: quote.workspaceId,
      userId,
      record: {
        type: SALES_QUOTE_RECORD_TYPE,
        id: quote.id,
        number: quote.number,
        status: quote.status,
      },
      customer,
      ...(previous
        ? { changes: { status: { old: previous, new: quote.status } } }
        : {}),
    }),
  );
}

/** Every revision of the quote's number, newest first. */
export function revisionsOf(
  executor: Executor,
  quote: Pick<QuoteRow, "workspaceId" | "number">,
): Promise<QuoteRow[]> {
  return executor
    .select()
    .from(salesQuoteTable)
    .where(
      and(
        eq(salesQuoteTable.workspaceId, quote.workspaceId),
        sql`lower(${salesQuoteTable.number}) = lower(${quote.number})`,
      ),
    )
    .orderBy(sql`${salesQuoteTable.revision} desc`);
}
