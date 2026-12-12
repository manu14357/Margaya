import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, asc, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryDocumentTable,
  inventoryLedgerTable,
  type WorkOrderStatus,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { numberCell } from "../inventory-stock/movements";
import {
  LOT_NOT_FOUND,
  type LotSummary,
  loadLotSummaries,
  visibleOrders,
} from "../lot/queries";
import type { LotReader } from "../lot/reader";
import type { CellValue } from "../task-export/encoders/cell";
import {
  type TraceDirection,
  type TraceLink,
  type Walk,
  walkLots,
} from "./walk";

// A trace ready to show: the lots of a walk with what is left of them, the
// work orders between them, and who it reaches outside (the suppliers going
// up, the customers going down). Documents and names need stock:read.

/** What one screen can show; a recall goes further. */
export const TRACE_LIMITS = { depth: 20, lots: 500 } as const;
const MAX_DOCUMENTS = 500;

export type TraceOrder = {
  id: string;
  /** Null: an order the reader may not see. */
  number: string | null;
  status: WorkOrderStatus | null;
  item: {
    id: string;
    number: string;
    revision: string;
    name: string;
    unitCode: string;
    /** False: what it makes has no lots, so the trace ends there. */
    tracked: boolean;
  } | null;
};

export type TraceDocument = {
  documentId: string;
  number: string;
  purpose: string | null;
  partnerName: string | null;
  postingDate: string;
  lotId: string;
  /** In the unit of the lot's item. */
  quantity: string;
};

export type Traced = {
  lots: (LotSummary & { depth: number })[];
  orders: TraceOrder[];
  links: TraceLink[];
  stopped: Walk["stopped"];
  /** Receipts going up, shipments going down; null without stock:read. */
  documents: TraceDocument[] | null;
  documentsCut: boolean;
};

/** Documents that brought lots in from, or sent them, outside. */
export async function partnerDocuments(
  executor: Executor,
  workspaceId: string,
  lotIds: readonly string[],
  kind: "receipt" | "shipment",
  limit: number,
): Promise<TraceDocument[]> {
  if (lotIds.length === 0) return [];
  const docs = inventoryDocumentTable;
  const ledger = inventoryLedgerTable;
  const rows = await executor
    .select({
      documentId: docs.id,
      number: docs.number,
      purpose: docs.purpose,
      partnerName: docs.partnerName,
      postingDate: sql<string>`min(${ledger.postingDate})::text`,
      lotId: ledger.lotId,
      quantity: sql<string>`sum(${ledger.quantity})`,
    })
    .from(ledger)
    .innerJoin(docs, eq(docs.id, ledger.documentId))
    .where(
      and(
        eq(ledger.workspaceId, workspaceId),
        inArray(ledger.lotId, [...lotIds]),
        isNotNull(ledger.lotId),
        eq(docs.kind, kind),
        // Output of a work order came from inside.
        or(sql`${docs.sourceType} is null`, ne(docs.sourceType, "work_order")),
        // What a customer sent back did not come from there.
        or(sql`${docs.purpose} is null`, ne(docs.purpose, "customer_return")),
      ),
    )
    .groupBy(docs.id, ledger.lotId)
    .having(sql`sum(${ledger.quantity}) <> 0`)
    .orderBy(asc(sql`min(${ledger.postingDate})`), asc(docs.number))
    .limit(limit);
  return rows.map((row) => ({
    ...row,
    lotId: row.lotId ?? "",
    quantity: addDecimal(row.quantity, "0").replace(/^-/, ""),
  }));
}

export async function describeWalk(
  executor: Executor,
  reader: LotReader,
  walk: Walk,
  direction: TraceDirection,
  documentLimit: number = MAX_DOCUMENTS,
): Promise<Traced> {
  const orderIds = [...walk.orderIds];
  const [summaries, orders, documents] = await Promise.all([
    loadLotSummaries(executor, reader, [...walk.lots.keys()]),
    visibleOrders(executor, reader, orderIds),
    reader.stock
      ? partnerDocuments(
          executor,
          reader.workspaceId,
          [...walk.lots.keys()],
          direction === "up" ? "receipt" : "shipment",
          documentLimit + 1,
        )
      : null,
  ]);
  return {
    lots: [...walk.lots]
      .flatMap(([id, depth]) => {
        const lot = summaries.get(id);
        return lot ? [{ ...lot, depth }] : [];
      })
      .sort(
        (a, b) =>
          a.depth - b.depth ||
          a.item.number.localeCompare(b.item.number) ||
          a.number.localeCompare(b.number),
      ),
    orders: orderIds.map((id): TraceOrder => {
      const order = orders.get(id);
      return {
        id,
        number: order?.number ?? null,
        status: order?.status ?? null,
        item: order
          ? {
              id: order.itemId,
              number: order.itemNumber,
              revision: order.itemRevision,
              name: order.itemName,
              unitCode: order.unitCode,
              tracked:
                order.tracking === "batch" || order.tracking === "serial",
            }
          : null,
      };
    }),
    // Quantities are for people who may read stock.
    links: reader.stock
      ? walk.links
      : walk.links.map((link) => ({ ...link, quantity: "" })),
    stopped: walk.stopped,
    documents: documents?.slice(0, documentLimit) ?? null,
    documentsCut: (documents?.length ?? 0) > documentLimit,
  };
}

export async function traceLot(
  reader: LotReader,
  lotId: string,
  input: { direction: TraceDirection | "both"; depth?: number },
): Promise<{ up: Traced | null; down: Traced | null }> {
  const found = await loadLotSummaries(db, { ...reader, stock: false }, [
    lotId,
  ]);
  if (!found.has(lotId)) {
    throw new HTTPException(404, { message: LOT_NOT_FOUND });
  }
  const run = async (direction: TraceDirection) => {
    if (input.direction !== "both" && input.direction !== direction) {
      return null;
    }
    const walk = await walkLots(db, {
      workspaceId: reader.workspaceId,
      lotIds: [lotId],
      direction,
      limits: {
        ...TRACE_LIMITS,
        depth: Math.min(input.depth ?? TRACE_LIMITS.depth, TRACE_LIMITS.depth),
      },
    });
    return describeWalk(db, reader, walk, direction);
  };
  const [up, down] = await Promise.all([run("up"), run("down")]);
  return { up, down };
}

/** The partners a trace reaches, with how many lots each. */
export function partnersOf(documents: readonly TraceDocument[]) {
  const byName = new Map<string, { name: string; lotIds: Set<string> }>();
  for (const { partnerName, lotId } of documents) {
    const name = partnerName?.trim();
    if (!name) continue;
    const known = byName.get(name.toLowerCase()) ?? {
      name,
      lotIds: new Set<string>(),
    };
    known.lotIds.add(lotId);
    byName.set(name.toLowerCase(), known);
  }
  return [...byName.values()]
    .map(({ name, lotIds }) => ({ name, lots: lotIds.size }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export const TRACE_CSV_HEADERS = [
  "direction",
  "step",
  "type",
  "lot",
  "item",
  "revision",
  "name",
  "status",
  "on_hand",
  "unit",
  "expires_on",
  "document",
  "partner",
  "date",
  "quantity",
] as const;

const amountCell = (value: string | null): CellValue =>
  value ? numberCell(value) : "";

/** Every lot of the trace, then the documents that left or came in. */
export function traceRows(direction: string, traced: Traced): CellValue[][] {
  const lots = new Map(traced.lots.map((lot) => [lot.id, lot]));
  const itemCells = (lot: LotSummary | undefined): CellValue[] => [
    lot?.number ?? "",
    lot?.item.number ?? "",
    lot?.item.revision ?? "",
    lot?.item.name ?? "",
    lot?.status ?? "",
  ];
  return [
    ...traced.lots.map((lot): CellValue[] => [
      direction,
      lot.depth,
      "lot",
      ...itemCells(lot),
      amountCell(lot.onHand),
      lot.item.unitCode,
      lot.expiresOn ?? "",
      "",
      "",
      "",
      "",
    ]),
    ...(traced.documents ?? []).map((document): CellValue[] => {
      const lot = lots.get(document.lotId);
      return [
        direction,
        lot?.depth ?? "",
        direction === "up" ? "receipt" : "shipment",
        ...itemCells(lot),
        "",
        lot?.item.unitCode ?? "",
        lot?.expiresOn ?? "",
        document.number,
        document.partnerName ?? "",
        document.postingDate,
        amountCell(document.quantity),
      ];
    }),
  ];
}

/** Lots of the walk that still have stock. */
export const inStock = (lots: readonly LotSummary[]) =>
  lots.filter((lot) => compareDecimal(lot.onHand ?? "0", "0") > 0);
