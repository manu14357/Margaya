import { and, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  rfqLineTable,
  rfqTable,
  supplierItemTable,
  supplierQuoteLineTable,
  supplierQuotePriceTable,
  supplierQuoteTable,
  supplierTable,
} from "../database/schema";
import { loadStockItems, unitFactor } from "../inventory/catalog";
import { supplierContactId } from "../purchase-order/create";
import { removeRecordData, takeNextNumber } from "../purchasing/platform";
import {
  RFQ_RECORD_TYPE,
  SUPPLIER_QUOTE_RECORD_TYPE,
} from "../purchasing/types";
import { diffFields } from "../record-event";
import { revokeShareLinks } from "../share-link/service";
import { loadSupplier } from "../supplier/lookup";
import {
  assertTransition,
  type PostingContext,
  type Transaction,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  announce,
  assertUsableSupplier,
  comparisonRate,
  deleteQuoteLinks,
  loadRfq,
  loadRfqLines,
  lockRfq,
  lockRfqQuotes,
  type QuoteRow,
  quoteHistory,
  type RfqLineRow,
  type RfqRow,
  rfqHistory,
} from "./core";
import { type LineTarget, prepareQuoteLine } from "./lines";
import { rfqMachine } from "./status";
import { LINE_NOT_FOUND, MAX_LINES, MAX_SUPPLIERS } from "./types";

// Requests for quote: the lines to price and the suppliers asked. A
// supplier joins as a draft quote, so inviting, sending and answering are
// one record all the way.

type Actor = { workspaceId: string; userId: string };

export type RfqFields = {
  title?: string;
  dueDate?: string | null;
  requiredDate?: string | null;
  supplierNotes?: string | null;
  internalNotes?: string | null;
};

export type RfqLineInput = Omit<
  LineTarget,
  "supplierPartNumber" | "conversionFactor"
> & {
  quantities: string[];
  note?: string | null;
};

const text = (value: string | null | undefined) => value?.trim() || null;

async function rfqLineValues(
  tx: Transaction,
  workspaceId: string,
  input: RfqLineInput,
) {
  const line = await prepareQuoteLine(
    tx,
    {
      workspaceId,
      supplierId: null,
      currency: "USD",
      date: await workspaceToday(workspaceId, tx),
    },
    input,
    input.quantities,
  );
  return {
    itemId: line.itemId,
    description: line.description,
    unitId: line.unitId,
    quantities: line.quantities,
    note: text(input.note),
  };
}

export async function createRfq(
  context: PostingContext,
  input: Actor &
    RfqFields & {
      title: string;
      lines?: readonly RfqLineInput[];
      supplierIds?: readonly string[];
    },
): Promise<RfqRow> {
  const { tx } = context;
  const { workspaceId, userId } = input;
  const number = await takeNextNumber(tx, {
    workspaceId,
    sequenceKey: RFQ_RECORD_TYPE,
  });
  const [rfq] = await tx
    .insert(rfqTable)
    .values({
      workspaceId,
      number,
      title: input.title.trim(),
      dueDate: input.dueDate ?? null,
      requiredDate: input.requiredDate ?? null,
      supplierNotes: text(input.supplierNotes),
      internalNotes: text(input.internalNotes),
      createdBy: userId,
    })
    .returning();
  if (!rfq) throw new Error("The request was not saved");
  const lines = [];
  for (const [position, line] of (input.lines ?? []).entries()) {
    lines.push({
      ...(await rfqLineValues(tx, workspaceId, line)),
      workspaceId,
      rfqId: rfq.id,
      position,
    });
  }
  if (lines.length > 0) await tx.insert(rfqLineTable).values(lines);
  await rfqHistory(tx, rfq, "created", userId, { number, title: rfq.title });
  for (const supplierId of new Set(input.supplierIds ?? [])) {
    await inviteSupplier(tx, rfq, { userId, supplierId });
  }
  announce(context, { rfq });
  return rfq;
}

export async function updateRfq(
  context: PostingContext,
  input: Actor & { rfqId: string; patch: RfqFields },
): Promise<RfqRow> {
  const { tx } = context;
  const before = await lockRfq(tx, input.workspaceId, input.rfqId);
  if (before.status === "closed" || before.status === "cancelled") {
    throw new HTTPException(409, {
      message: `A request that is ${before.status} can't be changed`,
    });
  }
  const { patch } = input;
  const set = {
    ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
    ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate } : {}),
    ...(patch.requiredDate !== undefined
      ? { requiredDate: patch.requiredDate }
      : {}),
    ...(patch.supplierNotes !== undefined
      ? { supplierNotes: text(patch.supplierNotes) }
      : {}),
    ...(patch.internalNotes !== undefined
      ? { internalNotes: text(patch.internalNotes) }
      : {}),
  };
  const changes = diffFields(before, set, Object.keys(set));
  if (Object.keys(changes).length === 0) return before;
  const [rfq] = await tx
    .update(rfqTable)
    .set(set)
    .where(eq(rfqTable.id, before.id))
    .returning();
  if (!rfq) throw new Error("The request was not saved");
  await rfqHistory(tx, rfq, "updated", input.userId, changes);
  announce(context, { rfq });
  return rfq;
}

/** Locks a request whose lines and suppliers may still change. */
async function lockEditable(tx: Transaction, input: Actor, rfqId: string) {
  const rfq = await lockRfq(tx, input.workspaceId, rfqId);
  assertTransition(rfqMachine, rfq.status, "edit");
  return rfq;
}

export async function addRfqLine(
  context: PostingContext,
  input: Actor & { rfqId: string; line: RfqLineInput },
) {
  const { tx } = context;
  const rfq = await lockEditable(tx, input, input.rfqId);
  const [known] = await tx
    .select({
      count: sql<number>`count(*)::int`,
      last: sql<number>`coalesce(max(${rfqLineTable.position}), -1)::int`,
    })
    .from(rfqLineTable)
    .where(eq(rfqLineTable.rfqId, rfq.id));
  if ((known?.count ?? 0) >= MAX_LINES) {
    throw new HTTPException(422, {
      message: `A request has at most ${MAX_LINES} lines`,
    });
  }
  const values = await rfqLineValues(tx, input.workspaceId, input.line);
  await tx.insert(rfqLineTable).values({
    ...values,
    workspaceId: input.workspaceId,
    rfqId: rfq.id,
    position: (known?.last ?? -1) + 1,
  });
  await rfqHistory(tx, rfq, "line_added", input.userId, {
    line: values.description,
  });
  announce(context, { rfq });
}

async function rfqLine(tx: Transaction, rfqId: string, lineId: string) {
  const [line] = await tx
    .select()
    .from(rfqLineTable)
    .where(and(eq(rfqLineTable.id, lineId), eq(rfqLineTable.rfqId, rfqId)))
    .limit(1);
  if (!line) throw new HTTPException(404, { message: LINE_NOT_FOUND });
  return line;
}

export async function updateRfqLine(
  context: PostingContext,
  input: Actor & { rfqId: string; lineId: string; line: RfqLineInput },
) {
  const { tx } = context;
  const rfq = await lockEditable(tx, input, input.rfqId);
  const before = await rfqLine(tx, rfq.id, input.lineId);
  const values = await rfqLineValues(tx, input.workspaceId, input.line);
  await tx
    .update(rfqLineTable)
    .set(values)
    .where(eq(rfqLineTable.id, before.id));
  await rfqHistory(tx, rfq, "line_updated", input.userId, {
    line: values.description,
  });
  announce(context, { rfq });
}

export async function deleteRfqLine(
  context: PostingContext,
  input: Actor & { rfqId: string; lineId: string },
) {
  const { tx } = context;
  const rfq = await lockEditable(tx, input, input.rfqId);
  const line = await rfqLine(tx, rfq.id, input.lineId);
  await tx.delete(rfqLineTable).where(eq(rfqLineTable.id, line.id));
  await rfqHistory(tx, rfq, "line_removed", input.userId, {
    line: line.description,
  });
  announce(context, { rfq });
}

/** A draft quote for the supplier, in the supplier's own currency. */
async function inviteSupplier(
  tx: Transaction,
  rfq: RfqRow,
  input: { userId: string; supplierId: string; contactId?: string | null },
): Promise<QuoteRow> {
  const supplier = await assertUsableSupplier(
    tx,
    rfq.workspaceId,
    input.supplierId,
  );
  const [known] = await tx
    .select({
      count: sql<number>`count(*)::int`,
      here: sql<boolean>`coalesce(bool_or(${supplierQuoteTable.supplierId} = ${supplier.id}), false)`,
    })
    .from(supplierQuoteTable)
    .where(eq(supplierQuoteTable.rfqId, rfq.id));
  if (known?.here) {
    throw new HTTPException(409, {
      message: `${supplier.name} is on this request already`,
    });
  }
  if ((known?.count ?? 0) >= MAX_SUPPLIERS) {
    throw new HTTPException(422, {
      message: `A request goes to at most ${MAX_SUPPLIERS} suppliers`,
    });
  }
  const number = await takeNextNumber(tx, {
    workspaceId: rfq.workspaceId,
    sequenceKey: SUPPLIER_QUOTE_RECORD_TYPE,
  });
  const [quote] = await tx
    .insert(supplierQuoteTable)
    .values({
      workspaceId: rfq.workspaceId,
      number,
      rfqId: rfq.id,
      supplierId: supplier.id,
      contactId: await supplierContactId(tx, supplier.id, input.contactId),
      currency: supplier.currency,
      ...(await comparisonRate(tx, rfq.workspaceId, supplier.currency)),
      createdBy: input.userId,
    })
    .returning();
  if (!quote) throw new Error("The quote was not saved");
  await rfqHistory(tx, rfq, "supplier_added", input.userId, {
    supplier: supplier.name,
  });
  await quoteHistory(tx, quote, "created", input.userId, {
    number,
    request: rfq.number,
    supplier: supplier.name,
  });
  return quote;
}

export type RequestLine = RfqLineRow & { conversionFactor: string };

/**
 * A request's lines with the factor from the asked unit to the item's own.
 * The unit is the request's, so a supplier's pack size plays no part.
 */
export async function requestLines(
  tx: Transaction,
  rfq: Pick<RfqRow, "id" | "workspaceId">,
): Promise<RequestLine[]> {
  const lines = await loadRfqLines(tx, rfq.id);
  const items = await loadStockItems(
    tx,
    rfq.workspaceId,
    lines.flatMap((line) => line.itemId ?? []),
  );
  const result: RequestLine[] = [];
  for (const line of lines) {
    const item = line.itemId ? items.get(line.itemId) : undefined;
    const factor =
      item && line.unitId
        ? await unitFactor(tx, rfq.workspaceId, line.unitId, item.unitId)
        : "1";
    if (!factor) {
      throw new HTTPException(422, {
        message: `${line.description}: there is no conversion from the asked unit to ${item?.unitCode} any more`,
      });
    }
    result.push({ ...line, conversionFactor: factor });
  }
  return result;
}

/** Gives an invited supplier's quote the request's lines, unpriced. */
export async function copyRequestLines(
  tx: Transaction,
  quote: QuoteRow,
  lines: readonly RequestLine[],
) {
  const itemIds = lines.flatMap((line) => line.itemId ?? []);
  const known = itemIds.length
    ? await tx
        .select({
          itemId: supplierItemTable.itemId,
          partNumber: supplierItemTable.supplierPartNumber,
        })
        .from(supplierItemTable)
        .where(
          and(
            eq(supplierItemTable.supplierId, quote.supplierId),
            inArray(supplierItemTable.itemId, itemIds),
          ),
        )
    : [];
  const partNumbers = new Map(known.map((row) => [row.itemId, row.partNumber]));
  const saved = await tx
    .insert(supplierQuoteLineTable)
    .values(
      lines.map((line) => ({
        workspaceId: quote.workspaceId,
        quoteId: quote.id,
        rfqLineId: line.id,
        position: line.position,
        itemId: line.itemId,
        description: line.description,
        supplierPartNumber: line.itemId
          ? (partNumbers.get(line.itemId) ?? null)
          : null,
        unitId: line.unitId,
        conversionFactor: line.conversionFactor,
      })),
    )
    .returning({
      id: supplierQuoteLineTable.id,
      rfqLineId: supplierQuoteLineTable.rfqLineId,
    });
  const quantities = new Map(lines.map((line) => [line.id, line.quantities]));
  await tx.insert(supplierQuotePriceTable).values(
    saved.flatMap((line) =>
      (quantities.get(line.rfqLineId ?? "") ?? []).map((quantity) => ({
        workspaceId: quote.workspaceId,
        lineId: line.id,
        quantity,
      })),
    ),
  );
}

/**
 * Adds a supplier. While the request is a draft they are asked when it is
 * sent; on a sent one the quote waits, with its lines, until it is sent.
 */
export async function addRfqSupplier(
  context: PostingContext,
  input: Actor & {
    rfqId: string;
    supplierId: string;
    contactId?: string | null;
  },
): Promise<QuoteRow> {
  const { tx } = context;
  const rfq = await lockRfq(tx, input.workspaceId, input.rfqId);
  if (rfq.status !== "draft" && rfq.status !== "sent") {
    assertTransition(rfqMachine, rfq.status, "edit");
  }
  const quote = await inviteSupplier(tx, rfq, input);
  if (rfq.status === "sent") {
    await copyRequestLines(tx, quote, await requestLines(tx, rfq));
  }
  announce(context, { rfq, quote });
  return quote;
}

/** Removes a supplier nobody has asked yet. */
export async function removeRfqSupplier(
  context: PostingContext,
  input: Actor & { rfqId: string; supplierId: string },
) {
  const { tx } = context;
  const rfq = await lockRfq(tx, input.workspaceId, input.rfqId);
  const quote = (await lockRfqQuotes(tx, rfq.id)).find(
    (row) => row.supplierId === input.supplierId,
  );
  if (!quote) {
    throw new HTTPException(404, {
      message: "This supplier is not on the request",
    });
  }
  if (quote.status !== "draft") {
    throw new HTTPException(409, {
      message: "This supplier was asked already. Cancel their quote instead",
    });
  }
  const supplier = await loadSupplier(tx, rfq.workspaceId, quote.supplierId);
  await dropQuotes(tx, rfq.workspaceId, [quote.id]);
  await rfqHistory(tx, rfq, "supplier_removed", input.userId, {
    supplier: supplier.name,
  });
  announce(context, { rfq, quote });
}

/** Deletes quotes with their links, history and task links. */
export async function dropQuotes(
  tx: Transaction,
  workspaceId: string,
  quoteIds: readonly string[],
) {
  for (const recordId of quoteIds) {
    await removeRecordData(tx, {
      workspaceId,
      recordType: SUPPLIER_QUOTE_RECORD_TYPE,
      recordId,
    });
  }
  await deleteQuoteLinks(tx, workspaceId, quoteIds);
  if (quoteIds.length > 0) {
    await tx
      .delete(supplierQuoteTable)
      .where(inArray(supplierQuoteTable.id, [...quoteIds]));
  }
}

export async function deleteRfq(
  context: PostingContext,
  input: Actor & { rfqId: string },
) {
  const { tx } = context;
  const rfq = await lockRfq(tx, input.workspaceId, input.rfqId);
  assertTransition(rfqMachine, rfq.status, "delete");
  const quotes = await lockRfqQuotes(tx, rfq.id);
  if (quotes.some((quote) => quote.purchaseOrderId)) {
    throw new HTTPException(409, {
      message: "A quote of this request became an order, so it stays",
    });
  }
  await dropQuotes(
    tx,
    rfq.workspaceId,
    quotes.map((quote) => quote.id),
  );
  await removeRecordData(tx, {
    workspaceId: rfq.workspaceId,
    recordType: RFQ_RECORD_TYPE,
    recordId: rfq.id,
  });
  await tx.delete(rfqTable).where(eq(rfqTable.id, rfq.id));
  announce(context, { rfq });
}

export async function changeRfqStatus(
  context: PostingContext,
  input: Actor & { rfqId: string; action: "close" | "reopen" | "cancel" },
): Promise<void> {
  const { tx } = context;
  const rfq = await lockRfq(tx, input.workspaceId, input.rfqId);
  const status = assertTransition(rfqMachine, rfq.status, input.action);
  const quotes = await lockRfqQuotes(tx, rfq.id);
  if (input.action !== "close" && quotes.some((q) => q.status === "ordered")) {
    throw new HTTPException(409, {
      message: "A quote of this request became an order already",
    });
  }
  if (input.action === "cancel") {
    const open = quotes.filter((quote) => quote.status !== "cancelled");
    if (open.length > 0) {
      await tx
        .update(supplierQuoteTable)
        .set({ status: "cancelled" })
        .where(
          inArray(
            supplierQuoteTable.id,
            open.map((quote) => quote.id),
          ),
        );
    }
    for (const quote of open) {
      await quoteHistory(tx, quote, "status_changed", input.userId, {
        status: { from: quote.status, to: "cancelled" },
      });
      await revokeShareLinks(context, {
        workspaceId: quote.workspaceId,
        userId: input.userId,
        recordType: SUPPLIER_QUOTE_RECORD_TYPE,
        recordId: quote.id,
      });
    }
  }
  await tx
    .update(rfqTable)
    .set({ status, closedAt: status === "sent" ? null : new Date() })
    .where(eq(rfqTable.id, rfq.id));
  await rfqHistory(tx, rfq, "status_changed", input.userId, {
    status: { from: rfq.status, to: status },
  });
  announce(context, { rfq });
}

/** A new draft with the same lines and suppliers; nothing else comes along. */
export async function duplicateRfq(
  context: PostingContext,
  input: Actor & { rfqId: string },
): Promise<RfqRow> {
  const { tx } = context;
  const from = await loadRfq(tx, input.workspaceId, input.rfqId);
  const lines = await loadRfqLines(tx, from.id);
  const suppliers = await tx
    .select({ id: supplierTable.id })
    .from(supplierQuoteTable)
    .innerJoin(
      supplierTable,
      eq(supplierTable.id, supplierQuoteTable.supplierId),
    )
    .where(
      and(
        eq(supplierQuoteTable.rfqId, from.id),
        // Suppliers turned off since are left out, not an error.
        inArray(supplierTable.status, ["active", "pending"]),
      ),
    );
  return createRfq(context, {
    workspaceId: input.workspaceId,
    userId: input.userId,
    title: from.title,
    supplierNotes: from.supplierNotes,
    internalNotes: from.internalNotes,
    lines,
    supplierIds: suppliers.map((supplier) => supplier.id),
  });
}
