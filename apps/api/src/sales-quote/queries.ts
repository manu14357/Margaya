import { addDecimal, multiplyDecimal, roundDecimal } from "@margaya/apps";
import {
  and,
  count,
  desc,
  eq,
  exists,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  customerContactTable,
  customerSiteTable,
  customerTable,
  itemTable,
  projectTable,
  type SalesQuoteStatus,
  salesOrderTable,
  salesQuoteLineTable,
  salesQuoteTable,
  salesReasonTable,
  taskTable,
  userTable,
} from "../database/schema";
import { companyTotalOf, salesTaxRows } from "../finance/sales-tax";
import { loadTaxCodes } from "../finance/tax-codes";
import { picturesOfItems } from "../item/pictures";
import { notHiddenProject, withUnreadTasks } from "../project/visibility";
import { itemNumber, lineNames } from "../purchase-order/snapshot";
import { salesSettings } from "../sales/settings";
import { escapeLikePattern } from "../search/like-pattern";
import { shiftDate } from "../utils/calendar-date";
import { getWorkspaceTimezone, workspaceToday } from "../utils/timezone";
import {
  startOfLocalDayUtc,
  startOfNextLocalDayUtc,
} from "../utils/zoned-date";
import { compareQuotes } from "./compare";
import {
  liveOrderOf,
  loadLinesOf,
  loadQuote,
  loadQuoteLines,
  type QuoteLineRow,
  type QuoteRow,
  revisionsOf,
} from "./core";
import { breakAmount, marginPercent, quoteTotals } from "./money";
import { buildQuoteSnapshot, postalLines, sentSnapshot } from "./snapshot";
import { allowedQuoteActions, effectiveStatus } from "./status";

// Reads of quotes: the list, one quote and a comparison. Prices and totals
// are null when `prices` is false, costs and margins when `costs` is.

export type QuoteReader = {
  workspaceId: string;
  hiddenProjectIds: readonly string[];
  /** sales_price:read. */
  prices: boolean;
  /** cost:read, and prices: a margin would tell the price. */
  costs: boolean;
  can: (permission: Record<string, string[]>) => boolean;
};

export type QuoteSort = "created" | "number" | "customer" | "expires";

export type QuoteFilter = {
  q?: string;
  /** Statuses, "open" (draft and sent) or "won" (accepted, also in part). */
  status?: readonly (SalesQuoteStatus | "open" | "won")[];
  customerId?: string;
  ownerId?: string;
  itemId?: string;
  opportunityTaskId?: string;
  requestTaskId?: string;
  /** Created on these days, both ends included. */
  from?: string;
  to?: string;
};

const quotes = salesQuoteTable;
const lines = salesQuoteLineTable;

/** The status people see: a sent quote past its last day is expired. */
const statusIs = (status: SalesQuoteStatus, today: string): SQL => {
  const over = and(eq(quotes.status, "sent"), lt(quotes.expiresOn, today));
  if (status === "expired") {
    return or(eq(quotes.status, "expired"), over) as SQL;
  }
  if (status === "sent") {
    return and(
      eq(quotes.status, "sent"),
      or(isNull(quotes.expiresOn), gte(quotes.expiresOn, today)),
    ) as SQL;
  }
  return eq(quotes.status, status);
};

const withLine = (condition: SQL | undefined) =>
  exists(
    db
      .select({ one: sql`1` })
      .from(lines)
      .leftJoin(itemTable, eq(itemTable.id, lines.itemId))
      .where(and(eq(lines.quoteId, quotes.id), condition)),
  );

async function quoteConditions(
  workspaceId: string,
  filter: QuoteFilter,
  today: string,
): Promise<SQL | undefined> {
  const pattern = filter.q ? `%${escapeLikePattern(filter.q)}%` : null;
  const wanted = (filter.status ?? []).flatMap((status) =>
    status === "open"
      ? (["draft", "sent"] as const)
      : status === "won"
        ? (["accepted", "partly_accepted"] as const)
        : [status],
  );
  const zone =
    filter.from || filter.to ? await getWorkspaceTimezone(workspaceId) : "UTC";
  return and(
    eq(quotes.workspaceId, workspaceId),
    wanted.length > 0
      ? or(...wanted.map((status) => statusIs(status, today)))
      : // Old revisions are on their quote's page.
        ne(quotes.status, "replaced"),
    filter.customerId ? eq(quotes.customerId, filter.customerId) : undefined,
    filter.ownerId ? eq(quotes.ownerId, filter.ownerId) : undefined,
    filter.opportunityTaskId
      ? eq(quotes.opportunityTaskId, filter.opportunityTaskId)
      : undefined,
    filter.requestTaskId
      ? eq(quotes.requestTaskId, filter.requestTaskId)
      : undefined,
    filter.itemId ? withLine(eq(lines.itemId, filter.itemId)) : undefined,
    filter.from
      ? gte(quotes.createdAt, startOfLocalDayUtc(filter.from, zone))
      : undefined,
    filter.to
      ? lt(quotes.createdAt, startOfNextLocalDayUtc(filter.to, zone))
      : undefined,
    pattern
      ? or(
          ilike(quotes.number, pattern),
          ilike(quotes.reference, pattern),
          ilike(customerTable.name, pattern),
          withLine(
            or(
              ilike(lines.description, pattern),
              ilike(lines.customerPartNumber, pattern),
              ilike(itemTable.number, pattern),
            ),
          ),
        )
      : undefined,
  );
}

const SORTS: Record<QuoteSort, SQL> = {
  created: sql`${quotes.createdAt}`,
  number: sql`${quotes.number}`,
  customer: sql`lower(${customerTable.name})`,
  expires: sql`${quotes.expiresOn}`,
};

export async function listQuotes(
  reader: QuoteReader,
  filter: QuoteFilter,
  page: { sort: QuoteSort; desc: boolean; limit: number; offset: number },
) {
  const today = await workspaceToday(reader.workspaceId);
  const where = await quoteConditions(reader.workspaceId, filter, today);
  const by = SORTS[page.sort];
  const [rows, [total]] = await Promise.all([
    db
      .select({
        quote: quotes,
        customerName: customerTable.name,
        ownerName: userTable.name,
      })
      .from(quotes)
      .innerJoin(customerTable, eq(customerTable.id, quotes.customerId))
      .leftJoin(userTable, eq(userTable.id, quotes.ownerId))
      .where(where)
      .orderBy(
        page.desc ? sql`${by} desc nulls last` : sql`${by} asc nulls last`,
        desc(quotes.revision),
        desc(quotes.id),
      )
      .limit(page.limit)
      .offset(page.offset),
    db
      .select({ value: count() })
      .from(quotes)
      .innerJoin(customerTable, eq(customerTable.id, quotes.customerId))
      .where(where),
  ]);
  const ids = rows.map((row) => row.quote.id);
  const [linesOf, orders] = await Promise.all([
    loadLinesOf(db, ids),
    ordersOf(reader, ids),
  ]);
  return {
    quotes: rows.map(({ quote, customerName, ownerName }) => {
      const own = linesOf.get(quote.id) ?? [];
      const totals = quoteTotals(quote, own);
      return {
        id: quote.id,
        number: quote.number,
        revision: quote.revision,
        status: effectiveStatus(quote, today),
        customer: { id: quote.customerId, name: customerName },
        owner:
          quote.ownerId && ownerName
            ? { id: quote.ownerId, name: ownerName }
            : null,
        reference: quote.reference,
        expiresOn: quote.expiresOn,
        currency: quote.currency,
        total: reader.prices ? totals.total : null,
        totalFrom: totals.from,
        lineCount: own.length,
        order: orders.get(quote.id) ?? null,
        sentAt: quote.sentAt,
        answeredAt: quote.answeredAt,
        createdAt: quote.createdAt,
      };
    }),
    total: total?.value ?? 0,
  };
}

/** Ids per query when reading many quotes. */
const CHUNK = 500;

/**
 * The filtered quotes for the CSV, newest first, at most `limit` of them,
 * each with its lines and quantities and its live order, plus the number and
 * unit of every item on them.
 */
export async function exportQuoteRows(
  reader: QuoteReader,
  filter: QuoteFilter,
  limit: number,
) {
  const today = await workspaceToday(reader.workspaceId);
  const rows = await db
    .select({
      quote: quotes,
      customerName: customerTable.name,
      customerNumber: customerTable.number,
      ownerName: userTable.name,
    })
    .from(quotes)
    .innerJoin(customerTable, eq(customerTable.id, quotes.customerId))
    .leftJoin(userTable, eq(userTable.id, quotes.ownerId))
    .where(await quoteConditions(reader.workspaceId, filter, today))
    .orderBy(desc(quotes.createdAt), desc(quotes.revision), desc(quotes.id))
    .limit(limit);
  const linesOf = new Map<string, QuoteLineRow[]>();
  const orders = new Map<string, { id: string; number: string }>();
  // In chunks, so no query carries too many ids.
  for (let start = 0; start < rows.length; start += CHUNK) {
    const ids = rows.slice(start, start + CHUNK).map((row) => row.quote.id);
    const [chunk, chunkOrders] = await Promise.all([
      loadLinesOf(db, ids),
      ordersOf(reader, ids),
    ]);
    for (const [id, own] of chunk) linesOf.set(id, own);
    for (const [id, order] of chunkOrders) orders.set(id, order);
  }
  const itemIds = [
    ...new Set(
      [...linesOf.values()].flatMap((own) =>
        own.flatMap((line) => line.itemId ?? []),
      ),
    ),
  ];
  const items = new Map<string, { number: string; unitId: string }>();
  for (let start = 0; start < itemIds.length; start += CHUNK) {
    const found = await db
      .select({
        id: itemTable.id,
        number: itemTable.number,
        revision: itemTable.revision,
        unitId: itemTable.unitId,
      })
      .from(itemTable)
      .where(inArray(itemTable.id, itemIds.slice(start, start + CHUNK)));
    for (const item of found) {
      items.set(item.id, { number: itemNumber(item), unitId: item.unitId });
    }
  }
  return {
    items,
    quotes: rows.map(({ quote, ...row }) => ({
      ...row,
      quote,
      status: effectiveStatus(quote, today),
      lines: linesOf.get(quote.id) ?? [],
      order: orders.get(quote.id) ?? null,
    })),
  };
}

/** The live order of each quote, for people who may see orders. */
async function ordersOf(reader: QuoteReader, quoteIds: readonly string[]) {
  if (quoteIds.length === 0 || !reader.can({ sales_order: ["read"] })) {
    return new Map<string, { id: string; number: string }>();
  }
  const rows = await db
    .select({
      id: salesOrderTable.id,
      number: salesOrderTable.number,
      quoteId: salesOrderTable.quoteId,
    })
    .from(salesOrderTable)
    .where(
      and(
        inArray(salesOrderTable.quoteId, [...quoteIds]),
        ne(salesOrderTable.status, "cancelled"),
      ),
    );
  return new Map(
    rows.flatMap(({ quoteId, ...order }) =>
      quoteId ? [[quoteId, order] as const] : [],
    ),
  );
}

async function peopleOf(ids: readonly (string | null)[]) {
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  const rows = wanted.length
    ? await db
        .select({ id: userTable.id, name: userTable.name })
        .from(userTable)
        .where(inArray(userTable.id, wanted))
    : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  return (id: string | null) => (id ? (byId.get(id) ?? null) : null);
}

/** Tasks by id, without those in projects the caller can't see. */
async function tasksOf(
  ids: readonly (string | null)[],
  hidden: readonly string[],
) {
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  const rows = wanted.length
    ? await db
        .select({
          id: taskTable.id,
          title: taskTable.title,
          number: taskTable.number,
          projectId: taskTable.projectId,
          projectSlug: projectTable.slug,
        })
        .from(taskTable)
        .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
        .where(
          and(
            inArray(taskTable.id, wanted),
            isNull(taskTable.deletedAt),
            notHiddenProject(
              taskTable.projectId,
              await withUnreadTasks(hidden),
            ),
          ),
        )
    : [];
  const byId = new Map(
    rows.map(({ number, projectSlug, ...row }) => [
      row.id,
      { ...row, key: `${projectSlug}-${number}` },
    ]),
  );
  return (id: string | null) => (id ? (byId.get(id) ?? null) : null);
}

async function sitesOf(ids: readonly (string | null)[]) {
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  const rows = wanted.length
    ? await db
        .select()
        .from(customerSiteTable)
        .where(inArray(customerSiteTable.id, wanted))
    : [];
  const byId = new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        name: row.name,
        address: postalLines({ ...row, name: "" }),
      },
    ]),
  );
  return (id: string | null) => (id ? (byId.get(id) ?? null) : null);
}

export async function quoteDetail(reader: QuoteReader, quoteId: string) {
  const { workspaceId, prices, costs } = reader;
  const quote = await loadQuote(db, workspaceId, quoteId);
  const quoteLines = await loadQuoteLines(db, quote.id);
  const pictures = await picturesOfItems(
    workspaceId,
    quoteLines.map((line) => line.itemId),
  );
  const [
    today,
    settings,
    { items, units },
    person,
    task,
    site,
    order,
    revisions,
    reasons,
    [about],
  ] = await Promise.all([
    workspaceToday(workspaceId),
    salesSettings(db, workspaceId),
    lineNames(db, quoteLines),
    peopleOf([
      quote.ownerId,
      quote.createdBy,
      quote.sentBy,
      quote.answerRecordedBy,
    ]),
    tasksOf(
      [quote.opportunityTaskId, quote.requestTaskId],
      reader.hiddenProjectIds,
    ),
    sitesOf([quote.shipToId, quote.billToId]),
    liveOrderOf(db, quote.id),
    revisionsOf(db, quote),
    reasonNames([
      quote.lostReasonId,
      ...quoteLines.map((line) => line.noQuoteReasonId),
    ]),
    db
      .select({
        customer: {
          id: customerTable.id,
          number: customerTable.number,
          name: customerTable.name,
          status: customerTable.status,
        },
        contact: {
          id: customerContactTable.id,
          name: customerContactTable.name,
          email: customerContactTable.email,
          phone: customerContactTable.phone,
        },
      })
      .from(quotes)
      .innerJoin(customerTable, eq(customerTable.id, quotes.customerId))
      .leftJoin(
        customerContactTable,
        eq(customerContactTable.id, quotes.contactId),
      )
      .where(eq(quotes.id, quote.id)),
  ]);
  if (!about) throw new Error("The quote's customer is missing");
  const status = effectiveStatus(quote, today);
  // Tax code labels for the lines and the breakdown.
  const taxCodes = await loadTaxCodes(
    db,
    quote.workspaceId,
    quoteLines.flatMap((line) => line.taxCodeId ?? []),
  );
  const taxLabel = (id: string | null) =>
    id ? (taxCodes.get(id)?.code ?? null) : null;
  const totals = quoteTotals(
    quote,
    quoteLines.map((line) => ({ ...line, taxCode: taxLabel(line.taxCodeId) })),
  );

  return {
    id: quote.id,
    number: quote.number,
    revision: quote.revision,
    status,
    customer: about.customer,
    contact: about.contact,
    shipTo: site(quote.shipToId),
    billTo: site(quote.billToId),
    reference: quote.reference,
    owner: person(quote.ownerId),
    currency: quote.currency,
    taxPercent: roundDecimal(quote.taxPercent, 3),
    expiresOn: quote.expiresOn,
    validDays: settings.quoteValidDays,
    terms: quote.terms,
    customerNotes: quote.customerNotes,
    internalNotes: quote.internalNotes,
    opportunityTask: task(quote.opportunityTaskId),
    requestTask: task(quote.requestTaskId),
    subtotal: prices ? totals.subtotal : null,
    taxAmount: prices ? totals.tax : null,
    total: prices ? totals.total : null,
    taxes: salesTaxRows(totals.taxes, prices),
    exchangeRate: quote.exchangeRate,
    ...(await companyTotalOf(db, quote, totals.total, prices)),
    totalFrom: totals.from,
    ...marginOf(quote, quoteLines, totals.subtotal, costs),
    pricesHidden: !prices,
    costsHidden: !costs,
    onlineAnswers: settings.onlineAnswers,
    createdBy: person(quote.createdBy),
    createdAt: quote.createdAt,
    updatedAt: quote.updatedAt,
    sentBy: person(quote.sentBy),
    sentAt: quote.sentAt,
    answer: quote.answeredAt
      ? {
          answeredAt: quote.answeredAt,
          name: quote.answeredByName,
          email: quote.answeredByEmail,
          recordedBy: person(quote.answerRecordedBy),
          online: quote.answerRecordedBy === null,
          customerPo: quote.customerPo,
          note: quote.answerNote ?? quote.lostNote,
          lostReason: reasons(quote.lostReasonId),
        }
      : null,
    order: order && reader.can({ sales_order: ["read"] }) ? order : null,
    ordered: order !== null,
    revisions: revisions.map((row) => ({
      id: row.id,
      revision: row.revision,
      status: effectiveStatus(row, today),
      sentAt: row.sentAt,
      createdAt: row.createdAt,
    })),
    allowedActions: allowedQuoteActions(status, order !== null, reader.can),
    lines: quoteLines.map((line) => {
      const item = line.itemId ? items.get(line.itemId) : undefined;
      const unitCost =
        line.unitCost === null ? null : roundDecimal(line.unitCost);
      return {
        id: line.id,
        kind: line.kind,
        item: item
          ? {
              id: item.id,
              number: itemNumber(item),
              name: item.name,
              unitCode: item.unitCode,
              picture: pictures.get(item.id) ?? null,
            }
          : null,
        description: line.description,
        customerPartNumber: line.customerPartNumber,
        unitId: line.unitId,
        unitCode: line.unitId ? (units.get(line.unitId) ?? null) : null,
        noQuote: line.noQuote,
        noQuoteReason: reasons(line.noQuoteReasonId),
        unitCost: costs ? unitCost : null,
        taxCodeId: line.taxCodeId,
        taxCode: taxLabel(line.taxCodeId),
        taxRate: line.taxRate === null ? null : roundDecimal(line.taxRate, 3),
        note: line.note,
        internalNote: line.internalNote,
        acceptedBreakId: line.acceptedBreakId,
        breaks: line.breaks.map((entry) => ({
          id: entry.id,
          quantity: roundDecimal(entry.quantity),
          unitPrice:
            prices && entry.priceSource !== null
              ? roundDecimal(entry.unitPrice)
              : null,
          discountPercent: prices
            ? roundDecimal(entry.discountPercent, 3)
            : null,
          amount:
            prices && entry.priceSource !== null
              ? breakAmount(entry, quote.currency)
              : null,
          priceSource: prices ? entry.priceSource : null,
          // The pricing rule's trace, and the cost rolled up at this
          // quantity with its markup.
          priceTrace: prices ? entry.priceTrace : null,
          unitCost:
            costs && entry.unitCost !== null
              ? roundDecimal(entry.unitCost)
              : null,
          costBreakdown: costs ? entry.costBreakdown : null,
          markupPercent:
            costs && entry.markupPercent !== null
              ? roundDecimal(entry.markupPercent, 3)
              : null,
          markups: costs ? entry.markups : null,
          priced: entry.priceSource !== null,
          leadTimeDays: entry.leadTimeDays,
          marginPercent:
            costs && entry.priceSource !== null
              ? marginPercent(
                  entry,
                  entry.unitCost !== null
                    ? roundDecimal(entry.unitCost)
                    : unitCost,
                )
              : null,
        })),
      };
    }),
  };
}

/**
 * What the counted lines cost, and what is left of the subtotal. Null when a
 * line of goods has no cost: part of a margin would mislead.
 */
function marginOf(
  quote: QuoteRow,
  quoteLines: Awaited<ReturnType<typeof loadQuoteLines>>,
  subtotal: string,
  costs: boolean,
): { cost: string | null; marginPercent: string | null } {
  const none = { cost: null, marginPercent: null };
  if (!costs) return none;
  const taken = quoteLines.some((line) => line.acceptedBreakId !== null);
  let cost = "0";
  for (const line of quoteLines) {
    if (line.noQuote) continue;
    const chosen = taken
      ? line.breaks.find((entry) => entry.id === line.acceptedBreakId)
      : line.breaks[0];
    if (!chosen) continue;
    // The cost rolled up at the chosen quantity, else the line's.
    const unitCost = chosen.unitCost ?? line.unitCost;
    if (unitCost === null) {
      if (line.kind === "charge") continue;
      return none;
    }
    cost = addDecimal(cost, multiplyDecimal(unitCost, chosen.quantity));
  }
  return {
    cost: breakAmount({ quantity: "1", unitPrice: cost }, quote.currency),
    marginPercent: marginPercent(
      { unitPrice: subtotal, discountPercent: "0" },
      cost,
    ),
  };
}

async function reasonNames(ids: readonly (string | null)[]) {
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  const rows = wanted.length
    ? await db
        .select({ id: salesReasonTable.id, name: salesReasonTable.name })
        .from(salesReasonTable)
        .where(inArray(salesReasonTable.id, wanted))
    : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  return (id: string | null) => (id ? (byId.get(id) ?? null) : null);
}

/** What changed from the older quote to the newer one. */
export async function quoteComparison(
  reader: QuoteReader,
  quoteId: string,
  otherId: string,
) {
  if (quoteId === otherId) {
    throw new HTTPException(400, {
      message: "with: choose another quote to compare",
    });
  }
  const [one, two] = await Promise.all([
    loadQuote(db, reader.workspaceId, quoteId),
    loadQuote(db, reader.workspaceId, otherId),
  ]);
  const [before, after] =
    one.createdAt <= two.createdAt ? [one, two] : [two, one];
  const [was, is] = await Promise.all([asSent(before), asSent(after)]);
  const changes = compareQuotes(was, is);
  const about = (quote: QuoteRow) => ({
    id: quote.id,
    number: quote.number,
    revision: quote.revision,
    currency: quote.currency,
  });
  const hide = (
    entry: (typeof changes.lines)[number]["breaks"][number]["before"],
  ) =>
    entry &&
    (reader.prices
      ? entry
      : { ...entry, unitPrice: null, discountPercent: null, amount: null });
  return {
    before: about(before),
    after: about(after),
    ...changes,
    lines: changes.lines.map((line) => ({
      ...line,
      breaks: line.breaks.map((entry) => ({
        quantity: entry.quantity,
        before: hide(entry.before),
        after: hide(entry.after),
      })),
    })),
  };
}

/** What the customer read; a draft as it stands. */
async function asSent(quote: QuoteRow) {
  const today = await workspaceToday(quote.workspaceId);
  const snapshot =
    sentSnapshot(quote) ??
    (await buildQuoteSnapshot(
      db,
      quote,
      await loadQuoteLines(db, quote.id),
      today,
    ));
  if (snapshot.expiresOn || quote.status !== "draft") return snapshot;
  // A draft without a date gets one when it is sent.
  const { quoteValidDays } = await salesSettings(db, quote.workspaceId);
  return { ...snapshot, expiresOn: shiftDate(today, quoteValidDays) };
}
