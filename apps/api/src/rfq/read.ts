import { compareDecimal, multiplyDecimal, roundDecimal } from "@margaya/apps";
import { and, count, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import db from "../database";
import {
  purchaseOrderTable,
  type RfqStatus,
  rfqLineTable,
  rfqTable,
  type SupplierQuoteStatus,
  shareLinkTable,
  supplierContactTable,
  supplierQuoteTable,
  supplierTable,
  userTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { companyCurrency } from "../item-cost/service";
import { currencyDigits, lineAmount } from "../purchase-order/money";
import { itemNumber, lineNames } from "../purchase-order/snapshot";
import { SUPPLIER_QUOTE_RECORD_TYPE } from "../purchasing/types";
import { escapeLikePattern } from "../search/like-pattern";
import { allowedActions } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  loadQuote,
  loadQuoteLines,
  loadRfq,
  loadRfqLines,
  type QuotePriceRow,
  type QuoteRow,
} from "./core";
import {
  type QuoteAction,
  quoteMachine,
  requestAllows,
  rfqMachine,
} from "./status";
import { PAGE_SIZE } from "./types";

// What the app shows of requests and quotes. Every price passes through
// `money` below, which turns it into null for people who may not see
// purchase prices; the fields themselves always stay.

export type Viewer = {
  /** From maySeePrices. */
  prices: boolean;
  can: (permission: Record<string, string[]>) => boolean;
};

const money = (viewer: Viewer, value: string | null, scale = 6) =>
  viewer.prices && value !== null ? roundDecimal(value, scale) : null;

const like = (text: string) => `%${escapeLikePattern(text.trim())}%`;

const supplierRef = { id: supplierTable.id, name: supplierTable.name };

export async function listRfqs(
  workspaceId: string,
  query: { q?: string; status?: RfqStatus | "open"; page: number },
) {
  const where = and(
    eq(rfqTable.workspaceId, workspaceId),
    query.status === "open"
      ? inArray(rfqTable.status, ["draft", "sent"])
      : query.status
        ? eq(rfqTable.status, query.status)
        : undefined,
    query.q?.trim()
      ? or(
          ilike(rfqTable.number, like(query.q)),
          ilike(rfqTable.title, like(query.q)),
        )
      : undefined,
  );
  const [rows, [total]] = await Promise.all([
    db
      .select({
        id: rfqTable.id,
        number: rfqTable.number,
        title: rfqTable.title,
        status: rfqTable.status,
        dueDate: rfqTable.dueDate,
        createdAt: rfqTable.createdAt,
      })
      .from(rfqTable)
      .where(where)
      .orderBy(desc(rfqTable.createdAt), desc(rfqTable.id))
      .limit(PAGE_SIZE)
      .offset((query.page - 1) * PAGE_SIZE),
    db.select({ value: count() }).from(rfqTable).where(where),
  ]);
  const ids = rows.map((row) => row.id);
  const [lines, quotes] = ids.length
    ? await Promise.all([
        db
          .select({ rfqId: rfqLineTable.rfqId, value: count() })
          .from(rfqLineTable)
          .where(inArray(rfqLineTable.rfqId, ids))
          .groupBy(rfqLineTable.rfqId),
        db
          .select({
            rfqId: supplierQuoteTable.rfqId,
            asked: sql<number>`count(*) filter (where ${supplierQuoteTable.status} <> 'cancelled')::int`,
            answered: sql<number>`count(*) filter (where ${supplierQuoteTable.status} in ('submitted', 'declined', 'active', 'ordered'))::int`,
          })
          .from(supplierQuoteTable)
          .where(inArray(supplierQuoteTable.rfqId, ids))
          .groupBy(supplierQuoteTable.rfqId),
      ])
    : [[], []];
  const lineCounts = new Map(lines.map((row) => [row.rfqId, row.value]));
  const quoteCounts = new Map(quotes.map((row) => [row.rfqId, row]));
  return {
    rfqs: rows.map((row) => ({
      ...row,
      lineCount: lineCounts.get(row.id) ?? 0,
      supplierCount: quoteCounts.get(row.id)?.asked ?? 0,
      answeredCount: quoteCounts.get(row.id)?.answered ?? 0,
    })),
    total: total?.value ?? 0,
    pageSize: PAGE_SIZE,
  };
}

export async function listQuotes(
  workspaceId: string,
  query: {
    q?: string;
    status?: SupplierQuoteStatus | "open";
    supplierId?: string;
    page: number;
  },
) {
  const where = and(
    eq(supplierQuoteTable.workspaceId, workspaceId),
    query.status === "open"
      ? inArray(supplierQuoteTable.status, [
          "draft",
          "requested",
          "submitted",
          "active",
        ])
      : query.status
        ? eq(supplierQuoteTable.status, query.status)
        : undefined,
    query.supplierId
      ? eq(supplierQuoteTable.supplierId, query.supplierId)
      : undefined,
    query.q?.trim()
      ? or(
          ilike(supplierQuoteTable.number, like(query.q)),
          ilike(supplierQuoteTable.supplierReference, like(query.q)),
          ilike(supplierTable.name, like(query.q)),
        )
      : undefined,
  );
  const [rows, [total]] = await Promise.all([
    db
      .select({
        id: supplierQuoteTable.id,
        number: supplierQuoteTable.number,
        status: supplierQuoteTable.status,
        supplier: supplierRef,
        rfqId: rfqTable.id,
        rfqNumber: rfqTable.number,
        rfqTitle: rfqTable.title,
        supplierReference: supplierQuoteTable.supplierReference,
        currency: supplierQuoteTable.currency,
        validUntil: supplierQuoteTable.validUntil,
        createdAt: supplierQuoteTable.createdAt,
      })
      .from(supplierQuoteTable)
      .innerJoin(
        supplierTable,
        eq(supplierTable.id, supplierQuoteTable.supplierId),
      )
      .leftJoin(rfqTable, eq(rfqTable.id, supplierQuoteTable.rfqId))
      .where(where)
      .orderBy(desc(supplierQuoteTable.createdAt), desc(supplierQuoteTable.id))
      .limit(PAGE_SIZE)
      .offset((query.page - 1) * PAGE_SIZE),
    db
      .select({ value: count() })
      .from(supplierQuoteTable)
      .innerJoin(
        supplierTable,
        eq(supplierTable.id, supplierQuoteTable.supplierId),
      )
      .where(where),
  ]);
  return {
    quotes: rows.map(({ rfqId, rfqNumber, rfqTitle, ...row }) => ({
      ...row,
      rfq: rfqId
        ? { id: rfqId, number: rfqNumber ?? "", title: rfqTitle ?? "" }
        : null,
    })),
    total: total?.value ?? 0,
    pageSize: PAGE_SIZE,
  };
}

async function personName(executor: Executor, userId: string | null) {
  if (!userId) return null;
  const [person] = await executor
    .select({ name: userTable.name })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .limit(1);
  return person?.name ?? null;
}

/** Item number and name, and the unit's code, for lines of any table. */
async function labels(
  lines: readonly { itemId: string | null; unitId: string | null }[],
) {
  const { items, units } = await lineNames(db, lines);
  return (line: { itemId: string | null; unitId: string | null }) => {
    const item = line.itemId ? items.get(line.itemId) : undefined;
    return {
      item: item
        ? { id: item.id, number: itemNumber(item), name: item.name }
        : null,
      unitId: line.unitId,
      unitCode: line.unitId ? (units.get(line.unitId) ?? null) : null,
    };
  };
}

export async function getRfq(
  workspaceId: string,
  rfqId: string,
  viewer: Viewer,
) {
  const rfq = await loadRfq(db, workspaceId, rfqId);
  const [lines, quotes, createdByName] = await Promise.all([
    loadRfqLines(db, rfq.id),
    db
      .select({
        quoteId: supplierQuoteTable.id,
        quoteNumber: supplierQuoteTable.number,
        status: supplierQuoteTable.status,
        supplier: supplierRef,
        contactName: supplierContactTable.name,
        contactEmail: supplierContactTable.email,
        supplierEmail: supplierTable.email,
        submittedAt: supplierQuoteTable.submittedAt,
        submittedByName: supplierQuoteTable.submittedByName,
        declineReason: supplierQuoteTable.declineReason,
        validUntil: supplierQuoteTable.validUntil,
        orderId: purchaseOrderTable.id,
        orderNumber: purchaseOrderTable.number,
      })
      .from(supplierQuoteTable)
      .innerJoin(
        supplierTable,
        eq(supplierTable.id, supplierQuoteTable.supplierId),
      )
      .leftJoin(
        supplierContactTable,
        eq(supplierContactTable.id, supplierQuoteTable.contactId),
      )
      .leftJoin(
        purchaseOrderTable,
        eq(purchaseOrderTable.id, supplierQuoteTable.purchaseOrderId),
      )
      .where(eq(supplierQuoteTable.rfqId, rfq.id))
      .orderBy(supplierQuoteTable.createdAt, supplierQuoteTable.id),
    personName(db, rfq.createdBy),
  ]);
  const opened = quotes.length
    ? await db
        .select({
          quoteId: shareLinkTable.recordId,
          openedAt: sql<string | null>`max(${shareLinkTable.lastOpenedAt})`,
        })
        .from(shareLinkTable)
        .where(
          and(
            eq(shareLinkTable.workspaceId, workspaceId),
            eq(shareLinkTable.recordType, SUPPLIER_QUOTE_RECORD_TYPE),
            inArray(
              shareLinkTable.recordId,
              quotes.map((quote) => quote.quoteId),
            ),
          ),
        )
        .groupBy(shareLinkTable.recordId)
    : [];
  const openedAt = new Map(opened.map((row) => [row.quoteId, row.openedAt]));
  const label = await labels(lines);
  return {
    id: rfq.id,
    number: rfq.number,
    title: rfq.title,
    status: rfq.status,
    dueDate: rfq.dueDate,
    requiredDate: rfq.requiredDate,
    supplierNotes: rfq.supplierNotes,
    internalNotes: rfq.internalNotes,
    sentAt: rfq.sentAt,
    closedAt: rfq.closedAt,
    createdByName,
    createdAt: rfq.createdAt,
    updatedAt: rfq.updatedAt,
    allowedActions: allowedActions(rfqMachine, rfq.status, viewer.can).filter(
      (action) =>
        // A decided request neither reopens nor goes away.
        !quotes.some((quote) => quote.status === "ordered") ||
        action === "close",
    ),
    canEdit:
      (rfq.status === "draft" || rfq.status === "sent") &&
      viewer.can({ rfq: ["update"] }),
    lines: lines.map((line) => ({
      id: line.id,
      ...label(line),
      description: line.description,
      quantities: line.quantities.map((quantity) => roundDecimal(quantity)),
      note: line.note,
    })),
    suppliers: quotes.map(
      ({
        contactName,
        contactEmail,
        supplierEmail,
        orderId,
        orderNumber,
        ...quote
      }) => {
        const opened = openedAt.get(quote.quoteId);
        return {
          ...quote,
          contactName,
          email: contactEmail || supplierEmail || null,
          lastOpenedAt: opened ? new Date(opened) : null,
          order: orderId ? { id: orderId, number: orderNumber ?? "" } : null,
        };
      },
    ),
  };
}
export type RfqDetails = Awaited<ReturnType<typeof getRfq>>;

const amountOf = (
  price: Pick<QuotePriceRow, "quantity" | "unitPrice" | "setupPrice">,
  currency: string,
) =>
  price.unitPrice === null
    ? null
    : lineAmount(
        {
          quantity: price.quantity,
          receivedQuantity: "0",
          shortClosedAt: null,
          unitPrice: price.unitPrice,
          setupPrice: price.setupPrice,
        },
        currency,
      );

/** The moves the quote's status and its request both allow the viewer. */
function quoteActions(
  quote: Pick<QuoteRow, "status">,
  rfqStatus: RfqStatus | null,
  viewer: Viewer,
): QuoteAction[] {
  return allowedActions(quoteMachine, quote.status, viewer.can).filter(
    (action) => requestAllows(action, rfqStatus),
  );
}

export async function getQuote(
  workspaceId: string,
  quoteId: string,
  viewer: Viewer,
) {
  const quote = await loadQuote(db, workspaceId, quoteId);
  const [
    [supplier],
    [contact],
    [rfq],
    [order],
    lines,
    createdByName,
    company,
    today,
  ] = await Promise.all([
    db
      .select({ ...supplierRef, email: supplierTable.email })
      .from(supplierTable)
      .where(eq(supplierTable.id, quote.supplierId)),
    quote.contactId
      ? db
          .select({
            id: supplierContactTable.id,
            name: supplierContactTable.name,
            email: supplierContactTable.email,
          })
          .from(supplierContactTable)
          .where(eq(supplierContactTable.id, quote.contactId))
      : [],
    quote.rfqId
      ? db
          .select({
            id: rfqTable.id,
            number: rfqTable.number,
            title: rfqTable.title,
            status: rfqTable.status,
          })
          .from(rfqTable)
          .where(eq(rfqTable.id, quote.rfqId))
      : [],
    quote.purchaseOrderId
      ? db
          .select({
            id: purchaseOrderTable.id,
            number: purchaseOrderTable.number,
          })
          .from(purchaseOrderTable)
          .where(eq(purchaseOrderTable.id, quote.purchaseOrderId))
      : [],
    loadQuoteLines(db, [quote.id]),
    personName(db, quote.createdBy),
    companyCurrency(db, workspaceId),
    workspaceToday(workspaceId),
  ]);
  const label = await labels(lines);
  return {
    id: quote.id,
    number: quote.number,
    status: quote.status,
    supplier: { id: quote.supplierId, name: supplier?.name ?? "" },
    contact: contact ?? null,
    email: contact?.email || supplier?.email || null,
    rfq: rfq ?? null,
    order: order ?? null,
    currency: quote.currency,
    companyCurrency: company,
    exchangeRate: money(viewer, quote.exchangeRate, 12),
    supplierReference: quote.supplierReference,
    validUntil: quote.validUntil,
    expired: quote.validUntil !== null && quote.validUntil < today,
    shippingCost: money(viewer, quote.shippingCost, 4),
    supplierNote: quote.supplierNote,
    internalNotes: quote.internalNotes,
    declineReason: quote.declineReason,
    submittedAt: quote.submittedAt,
    submittedByName: quote.submittedByName,
    createdByName,
    createdAt: quote.createdAt,
    updatedAt: quote.updatedAt,
    pricesHidden: !viewer.prices,
    allowedActions: quoteActions(quote, rfq?.status ?? null, viewer),
    lines: lines.map((line) => ({
      id: line.id,
      fromRequest: line.rfqLineId !== null,
      ...label(line),
      description: line.description,
      supplierPartNumber: line.supplierPartNumber,
      conversionFactor: roundDecimal(line.conversionFactor, 12),
      noBid: line.noBid,
      supplierNote: line.supplierNote,
      prices: line.prices.map((price) => ({
        id: price.id,
        quantity: roundDecimal(price.quantity),
        priced: price.unitPrice !== null,
        unitPrice: money(viewer, price.unitPrice),
        setupPrice: money(viewer, price.setupPrice, 4),
        amount: money(viewer, amountOf(price, quote.currency), 4),
        leadTimeDays: price.leadTimeDays,
        selected: price.selected,
      })),
    })),
  };
}
export type QuoteDetails = Awaited<ReturnType<typeof getQuote>>;

type ComparedCell = {
  quoteId: string;
  lineId: string;
  priceId: string;
  quantity: string;
  unitPrice: string | null;
  setupPrice: string | null;
  leadTimeDays: number | null;
  amount: string | null;
  comparable: string | null;
  best: boolean;
  selected: boolean;
};

/**
 * Amounts in the company's currency, so quotes in different currencies can
 * stand side by side. Null until someone typed the rate of a foreign one.
 */
export function comparableAmount(
  amount: string | null,
  quote: Pick<QuoteRow, "currency" | "exchangeRate">,
  company: string,
): string | null {
  if (amount === null) return null;
  if (quote.currency === company) return roundDecimal(amount, 4);
  if (compareDecimal(quote.exchangeRate, "1", 12) === 0) return null;
  return roundDecimal(
    multiplyDecimal(amount, quote.exchangeRate, 12),
    currencyDigits(company),
  );
}

/**
 * Marks the lowest amount of each quantity; ties are all best. Nothing is
 * marked while one offer can't be compared, or when there is only one.
 */
export function markBest<
  T extends { quantity: string; comparable: string | null },
>(cells: readonly T[]): (T & { best: boolean })[] {
  return cells.map((cell) => {
    const { comparable } = cell;
    const offers = cells.filter(
      (other) => compareDecimal(other.quantity, cell.quantity) === 0,
    );
    return {
      ...cell,
      best:
        comparable !== null &&
        offers.length > 1 &&
        offers.every(
          (other) =>
            other.comparable !== null &&
            compareDecimal(comparable, other.comparable) <= 0,
        ),
    };
  });
}

/** The answers to a request side by side, per line and quantity. */
export async function compareRfq(
  workspaceId: string,
  rfqId: string,
  viewer: Viewer,
) {
  const rfq = await loadRfq(db, workspaceId, rfqId);
  const [lines, quotes, company, today] = await Promise.all([
    loadRfqLines(db, rfq.id),
    db
      .select({ quote: supplierQuoteTable, supplierName: supplierTable.name })
      .from(supplierQuoteTable)
      .innerJoin(
        supplierTable,
        eq(supplierTable.id, supplierQuoteTable.supplierId),
      )
      .where(
        and(
          eq(supplierQuoteTable.rfqId, rfq.id),
          inArray(supplierQuoteTable.status, [
            "requested",
            "submitted",
            "declined",
            "active",
            "ordered",
          ]),
        ),
      )
      .orderBy(supplierTable.name, supplierQuoteTable.id),
    companyCurrency(db, workspaceId),
    workspaceToday(workspaceId),
  ]);
  const byId = new Map(quotes.map((row) => [row.quote.id, row.quote]));
  const [quoteLines, label] = await Promise.all([
    loadQuoteLines(db, [...byId.keys()]),
    labels(lines),
  ]);
  // Only an answer counts: a half-typed or declined quote is not an offer.
  const answered = (quote: QuoteRow) =>
    quote.status === "submitted" ||
    quote.status === "active" ||
    quote.status === "ordered";
  const cellsOf = (rfqLineId: string): ComparedCell[] => {
    const cells = quoteLines
      .filter((line) => line.rfqLineId === rfqLineId && !line.noBid)
      .flatMap((line) => {
        const quote = byId.get(line.quoteId);
        if (!quote || !answered(quote)) return [];
        return line.prices.flatMap((price) => {
          const amount = amountOf(price, quote.currency);
          if (amount === null) return [];
          return [
            {
              quoteId: quote.id,
              lineId: line.id,
              priceId: price.id,
              quantity: roundDecimal(price.quantity),
              unitPrice: roundDecimal(price.unitPrice ?? "0"),
              setupPrice: roundDecimal(price.setupPrice, 4),
              leadTimeDays: price.leadTimeDays,
              amount,
              comparable: comparableAmount(amount, quote, company),
              selected: price.selected,
            },
          ];
        });
      });
    return markBest(cells).map((cell) =>
      viewer.prices
        ? cell
        : {
            ...cell,
            unitPrice: null,
            setupPrice: null,
            amount: null,
            comparable: null,
            // Who is cheapest is a price too.
            best: false,
          },
    );
  };
  return {
    currency: company,
    pricesHidden: !viewer.prices,
    canChoose:
      rfq.status === "sent" && viewer.prices && viewer.can({ rfq: ["update"] }),
    canOrder:
      rfq.status === "sent" &&
      viewer.prices &&
      viewer.can({ rfq: ["send"], purchase_order: ["create"] }),
    canSavePrices: viewer.can({ supplier: ["update"] }),
    quotes: quotes.map(({ quote, supplierName }) => ({
      id: quote.id,
      number: quote.number,
      supplier: { id: quote.supplierId, name: supplierName },
      status: quote.status,
      currency: quote.currency,
      exchangeRate: money(viewer, quote.exchangeRate, 12),
      /** A foreign currency with no rate typed: not compared. */
      rateMissing:
        quote.currency !== company &&
        compareDecimal(quote.exchangeRate, "1", 12) === 0,
      shippingCost: money(viewer, quote.shippingCost, 4),
      validUntil: quote.validUntil,
      expired: quote.validUntil !== null && quote.validUntil < today,
      answered: answered(quote),
    })),
    lines: lines.map((line) => ({
      id: line.id,
      ...label(line),
      description: line.description,
      quantities: line.quantities.map((quantity) => roundDecimal(quantity)),
      noBidQuoteIds: quoteLines
        .filter((row) => row.rfqLineId === line.id && row.noBid)
        .map((row) => row.quoteId),
      cells: cellsOf(line.id),
    })),
  };
}
export type Comparison = Awaited<ReturnType<typeof compareRfq>>;
