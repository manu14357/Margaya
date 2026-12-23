import {
  addDecimal,
  compareDecimal,
  fitsQuantityColumn,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  inventoryDocumentLineLotTable,
  inventoryDocumentLineTable,
  inventoryDocumentTable,
} from "../database/schema";
import { holdReceivedOutput } from "../inspection-lot/final-hold";
import { cancelReceiptLots, openReceiptLots } from "../inspection-lot/receipt";
import {
  type Executor,
  loadBins,
  loadStockItems,
  loadStockSettings,
  type StockItem,
  stockItemLabel,
} from "../inventory/catalog";
import { postStock, reverseStock } from "../inventory/ledger";
import { STOCK_DOCUMENT_RECORD_TYPE } from "../inventory/types";
import { acceptLots, holdLots, releaseHoldsOf } from "../lot/holds";
import { isTracked } from "../lot/service";
import { assertQuantityFitsUnit } from "../unit/service";
import {
  acknowledgementChanges,
  assertTransition,
  type PostingContext,
  type PostingProblem,
  type Transaction,
  withSafePosting,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { approvalProblem } from "./approval-rule";
import { lineEntries } from "./entries";
import {
  assertLotQuantity,
  type LineLotRow,
  loadLineLots,
  lotQuantity,
  prepareLots,
  resolveLineLots,
  sumOf,
} from "./line-lots";
import {
  assertBinAt,
  type DocumentRow,
  effectiveQuantity,
  isSiteTransfer,
  type LineRow,
  loadLines,
  type NewLineRow,
  usualBins,
} from "./lines";
import type {
  PostedSourceDocument,
  PostSourceDocumentInput,
  SourceDocumentLine,
} from "./post-source";
import {
  documentProblems,
  holdProblems,
  inspectedOnArrival,
  inspectionBin,
  loadReasonKinds,
} from "./rules";
import { documentSource, type ReversedLine } from "./sources";
import { documentMachine } from "./status";
import {
  announce,
  everPosted,
  insertDocument,
  liveRows,
  lockDocument,
  setDocument,
  writeHistory,
} from "./store";
import { overQuantityProblem } from "./tolerance";
import {
  DOCUMENT_CORRECTED_EVENT,
  DOCUMENT_NOT_FOUND,
  DOCUMENT_POSTED_EVENT,
  DOCUMENT_VOIDED_EVENT,
  type DocumentPurpose,
  LINE_NOT_FOUND,
  TRANSFER_SHIPPED_EVENT,
} from "./types";

// Posting a stock document, voiding it and correcting one of its lines.
// Transfers have their own steps in transfer.ts.
//
// Each action is one safe posting: the document's row is locked first and
// its status read under that lock, so of two people pressing Post together
// one posts and the other gets 409. Lock order everywhere: the document,
// its lines by id, the source record (void and correction), then balances.

export type DocumentCall = {
  workspaceId: string;
  userId: string;
  documentId: string;
  idempotencyKey?: string | null;
};

export type PostCall = DocumentCall & {
  /** YYYY-MM-DD; the workspace's today when left out. */
  postingDate?: string | null;
  acknowledgedWarnings?: readonly string[];
};

export type DocumentRef = { documentId: string; number: string };

export const refOf = (document: DocumentRow): DocumentRef => ({
  documentId: document.id,
  number: document.number,
});

/** One safe posting on a document and its lines, both locked. */
export async function onDocument<Result>(
  call: DocumentCall,
  scope: string,
  run: (
    document: DocumentRow,
    lines: LineRow[],
    context: PostingContext,
  ) => Promise<Result>,
): Promise<Result> {
  const { result } = await withSafePosting(
    {
      workspaceId: call.workspaceId,
      userId: call.userId,
      scope,
      recordType: STOCK_DOCUMENT_RECORD_TYPE,
      recordId: call.documentId,
      idempotencyKey: call.idempotencyKey,
      lock: lockDocument(call.workspaceId, call.documentId),
      notFoundMessage: DOCUMENT_NOT_FOUND,
    },
    async (document, context) =>
      run(document, await loadLines(context.tx, document.id, true), context),
  );
  return result;
}

export const block = (
  code: string,
  message: string,
  values?: PostingProblem["values"],
): PostingProblem => ({ code, severity: "block", message, values });

export function lineOf(lines: readonly LineRow[], lineId: string): LineRow {
  const line = lines.find((entry) => entry.id === lineId);
  if (!line) throw new HTTPException(404, { message: LINE_NOT_FOUND });
  return line;
}

export async function acknowledgeInHistory(
  tx: Transaction,
  document: DocumentRow,
  userId: string | null,
  acknowledged: PostingProblem[],
) {
  if (acknowledged.length === 0) return;
  await writeHistory(
    tx,
    document,
    userId,
    "warnings_acknowledged",
    acknowledgementChanges(acknowledged),
  );
}

const idsOf = (lots: readonly LineLotRow[]) =>
  lots.flatMap((lot) => lot.lotId ?? []);

/** Lots waiting for inspection are held, wherever they go, until a result. */
async function holdInspectedLots(
  context: PostingContext,
  document: DocumentRow,
  lines: readonly LineRow[],
  userId: string | null,
) {
  for (const line of lines) {
    if (document.kind !== "receipt" || line.inspection !== "pending") continue;
    const lotIds = idsOf(
      line.lots.filter((lot) => compareDecimal(lotQuantity(lot), "0") > 0),
    );
    if (lotIds.length === 0) continue;
    await holdLots(context, {
      workspaceId: document.workspaceId,
      userId,
      lotIds,
      source: "inspection",
      sourceId: line.id,
      reason: `Waiting for inspection, ${document.number}`,
    });
  }
}

/** A voided receipt takes back what its inspection did to the lots. */
async function undoInspection(
  context: PostingContext,
  document: DocumentRow,
  lines: readonly LineRow[],
  userId: string | null,
) {
  const { workspaceId } = document;
  const note = `${document.number} was voided`;
  for (const line of lines) {
    const lotIds = idsOf(line.lots);
    if (document.kind !== "receipt" || lotIds.length === 0) continue;
    if (line.inspection === "pending") {
      await releaseHoldsOf(context, {
        workspaceId,
        userId,
        source: "inspection",
        sourceId: line.id,
        note,
      });
    } else if (line.inspection === "failed") {
      await acceptLots(context, { workspaceId, userId, lotIds, reason: note });
    }
  }
}

/**
 * Batches and serials a customer sent back are held for their return line
 * until a later document of that line takes them: into stock, or back to the
 * customer. `hold` puts the hold there, otherwise it is taken off.
 */
async function settleReturnHolds(
  context: PostingContext,
  document: DocumentRow,
  lines: readonly LineRow[],
  userId: string | null,
  step: "post" | "void",
) {
  if (document.sourceType !== "service_return") return;
  if (document.kind === "adjustment") return;
  const { workspaceId } = document;
  const hold = (document.kind === "receipt") === (step === "post");
  for (const line of lines) {
    const lotIds = idsOf(
      line.lots.filter((lot) => compareDecimal(lotQuantity(lot), "0") > 0),
    );
    if (!line.sourceLineId || lotIds.length === 0) continue;
    const source = {
      workspaceId,
      userId,
      lotIds,
      source: "inspection" as const,
      sourceId: line.sourceLineId,
    };
    if (hold) {
      await holdLots(context, {
        ...source,
        reason: `Sent back by a customer, ${document.number}`,
      });
    } else {
      await releaseHoldsOf(context, source);
    }
  }
}

/**
 * Writes the stock of `lines` and moves the document on. The caller holds
 * the document's lock and has checked its status.
 */
export async function postLines(
  context: PostingContext,
  input: {
    document: DocumentRow;
    /** The lines this call moves. */
    lines: LineRow[];
    userId: string;
    postingDate: string;
    /** False: record the document without touching stock. */
    writeStock: boolean;
    /** Items outside stock are recorded only, instead of refused. */
    skipUnstocked?: boolean;
    problems?: readonly PostingProblem[];
    acknowledgedWarnings?: readonly string[];
    /** Where the document stands afterwards. */
    next: "posted" | "in_transit";
    /** The history entry; "line_moved" announces nothing until the last. */
    history: "posted" | "shipped" | "line_moved";
  },
): Promise<DocumentRow> {
  const { tx } = context;
  const { userId, postingDate, next } = input;
  let { document, lines } = input;
  const problems = [
    ...(input.problems ?? []),
    ...(await documentProblems(tx, {
      document,
      lines,
      postingDate,
      today: await workspaceToday(document.workspaceId, tx),
    })),
  ];
  if (input.writeStock) {
    const inspected = await inspectedOnArrival(tx, document, lines);
    problems.push(...inspected.problems);
    if (inspected.lineIds.size > 0 && inspected.binId) {
      const binId = inspected.binId;
      await tx
        .update(inventoryDocumentLineTable)
        .set({ toBinId: binId, inspection: "pending", updatedAt: new Date() })
        .where(inArray(inventoryDocumentLineTable.id, [...inspected.lineIds]));
      lines = lines.map((line) =>
        inspected.lineIds.has(line.id)
          ? { ...line, toBinId: binId, inspection: "pending" as const }
          : line,
      );
    }
    const resolved = await resolveLineLots(context, {
      document,
      lines,
      userId,
      postingDate,
    });
    lines = resolved.lines;
    problems.push(...resolved.problems);
    // The decision on a return frees its lots; a receipt holds them below.
    if (document.kind !== "receipt") {
      await settleReturnHolds(context, document, lines, userId, "post");
    }
  }
  const reasonKinds = await loadReasonKinds(tx, document.workspaceId, lines);
  let stocked: readonly LineRow[] = input.writeStock ? lines : [];
  if (input.skipUnstocked && stocked.length > 0) {
    const items = await loadStockItems(
      tx,
      document.workspaceId,
      stocked.flatMap((line) => line.itemId ?? []),
    );
    stocked = stocked.filter(
      (line) => (items.get(line.itemId ?? "")?.tracking ?? "none") !== "none",
    );
  }
  const entries = stocked.flatMap((line) =>
    lineEntries(document, line, reasonKinds),
  );
  const { acknowledged } = await postStock(context, {
    workspaceId: document.workspaceId,
    userId,
    postingDate,
    entries,
    // A site may let shipments go below zero; nothing else ever does.
    shortStock: document.kind === "shipment" ? "site" : "refuse",
    returnsToSupplier:
      document.kind === "shipment" && document.purpose === "supplier_return",
    problems,
    whileLocked: () =>
      input.writeStock ? holdProblems(tx, document, lines) : [],
    acknowledgedWarnings: input.acknowledgedWarnings,
  });
  await holdInspectedLots(context, document, lines, userId);
  if (document.kind === "receipt" && document.sourceType === "work_order") {
    await holdReceivedOutput(context, {
      workspaceId: document.workspaceId,
      workOrderId: document.sourceId ?? "",
      lotIds: lines.flatMap((line) =>
        idsOf(
          line.lots.filter((lot) => compareDecimal(lotQuantity(lot), "0") > 0),
        ),
      ),
      userId,
    });
  }
  if (input.writeStock && document.kind === "receipt") {
    await openReceiptLots(context, document, lines, userId);
  }
  if (document.kind === "receipt") {
    await settleReturnHolds(context, document, lines, userId, "post");
  }
  const now = new Date();
  const leaves =
    document.kind === "shipment" ||
    (document.kind === "transfer" && !document.shippedAt);
  document = await setDocument(tx, document, {
    status: next,
    stockPosted: document.stockPosted || entries.length > 0,
    postingDate: document.postingDate ?? postingDate,
    ...(leaves ? { shippedBy: userId, shippedAt: now } : {}),
    ...(next === "posted" ? { postedBy: userId, postedAt: now } : {}),
  });
  await acknowledgeInHistory(tx, document, userId, acknowledged);
  await writeHistory(tx, document, userId, input.history, {
    postingDate,
    lines: lines.length,
  });
  if (next === "posted") {
    announce(context, DOCUMENT_POSTED_EVENT, document, lines, userId);
  } else if (input.history === "shipped") {
    announce(context, TRANSFER_SHIPPED_EVENT, document, lines, userId);
  }
  return document;
}

/**
 * Posts a document: a receipt, a shipment, an adjustment, or every move of
 * a transfer inside a site that was not made yet ("pick all"). A transfer to
 * another site leaves the first one and is in transit.
 */
export function postDocument(call: PostCall): Promise<DocumentRef> {
  return onDocument(
    call,
    "inventory.document_post",
    (document, lines, context) =>
      postLocked(context, { ...call, document, lines }),
  );
}

/** `postDocument` for a caller that holds the document's lock already. */
export async function postLocked(
  context: PostingContext,
  call: Pick<PostCall, "userId" | "postingDate" | "acknowledgedWarnings"> & {
    document: DocumentRow;
    lines: LineRow[];
  },
): Promise<DocumentRef> {
  const { document, userId } = call;
  const { tx } = context;
  const between = isSiteTransfer(document);
  assertTransition(documentMachine, document.status, between ? "ship" : "post");
  let { lines } = call;
  if (document.status === "in_transit") {
    const moved = new Set(
      (await liveRows(tx, document.id)).map((row) => row.documentLineId),
    );
    lines = lines.filter((line) => !moved.has(line.id));
  }
  const approval = await approvalProblem(tx, document);
  await postLines(context, {
    document,
    lines,
    userId,
    postingDate:
      call.postingDate ?? (await workspaceToday(document.workspaceId, tx)),
    writeStock: true,
    problems: approval ? [approval] : [],
    acknowledgedWarnings: call.acknowledgedWarnings,
    next: between ? "in_transit" : "posted",
    history: between ? "shipped" : "posted",
  });
  return refOf(document);
}

/** Why a source's document exists, as a person picks it on their own ones. */
function sourcePurpose({
  source,
  kind,
}: Pick<PostSourceDocumentInput, "source" | "kind">): DocumentPurpose | null {
  switch (source.type) {
    case "work_order":
      return "production";
    case "purchase_order":
      return kind === "receipt" ? "supplier" : "supplier_return";
    case "sales_order":
      return "customer";
    case "service_return":
      return kind === "shipment" ? "customer" : "customer_return";
    case "supplier_return":
      return "supplier_return";
    case "handling_unit":
    case "service_job":
    case "maintenance_order":
      return null;
  }
}

/** `postSourceDocument` of post-source.ts. */
export async function createAndPostForSource(
  context: PostingContext,
  input: PostSourceDocumentInput,
): Promise<PostedSourceDocument> {
  const { tx } = context;
  const { workspaceId, siteId, kind, userId } = input;
  if (
    input.lines.some(
      (line) =>
        !fitsQuantityColumn(line.quantity) ||
        compareDecimal(line.quantity, "0") <= 0,
    )
  ) {
    throw new HTTPException(400, { message: "quantity: a number above zero" });
  }
  if (input.postStock && !siteId) {
    throw new HTTPException(400, { message: "siteId: choose a site" });
  }
  const items = await loadStockItems(
    tx,
    workspaceId,
    input.lines.flatMap((line) => line.itemId ?? []),
  );
  const bins = await loadBins(
    tx,
    workspaceId,
    input.lines.flatMap((line) =>
      [line.binId, line.toBinId].flatMap((id) => id ?? []),
    ),
  );
  // Material going back into stock, and everything received, comes in.
  const isIncoming = (line: SourceDocumentLine) =>
    kind === "receipt" ||
    ((kind === "issue" || kind === "adjustment") && line.direction === "in");
  const usual = await usualBins(
    tx,
    workspaceId,
    input.postStock && siteId
      ? input.lines.flatMap((line) => {
          const { itemId } = line;
          if (!itemId) return [];
          const into = kind === "transfer" ? line.toBinId : line.binId;
          const arrives = kind === "transfer" || isIncoming(line);
          return [
            ...(arrives && !into
              ? [{ itemId, siteId, use: "in" as const }]
              : []),
            ...(!isIncoming(line) && !line.binId
              ? [{ itemId, siteId, use: "out" as const }]
              : []),
          ];
        })
      : [],
  );
  const returned = kind === "receipt" && input.source.type === "service_return";
  const holding =
    returned && input.postStock && siteId
      ? await inspectionBin(tx, workspaceId, siteId)
      : null;
  const problems: PostingProblem[] = [];
  const rows: NewLineRow[] = [];
  for (const [position, line] of input.lines.entries()) {
    const item = line.itemId ? items.get(line.itemId) : null;
    if (line.itemId && !item) {
      throw new HTTPException(400, { message: "Item not found" });
    }
    // A location and lots only mean something for stock this posting moves.
    const stocked =
      input.postStock && siteId && item && item.tracking !== "none";
    if (stocked) {
      assertBinAt(bins, line.binId, siteId);
      assertBinAt(bins, line.toBinId, siteId);
    }
    if (stocked && returned && item) {
      const bin = line.binId ? bins.get(line.binId) : holding;
      const label = stockItemLabel(item);
      const target = { type: "source_line", id: line.sourceLineId };
      if (!bin) {
        problems.push({
          ...block(
            "return_bin_missing",
            `${label}: choose a location for returned goods, or set the site's inspection location in the Inventory settings.`,
            { item: label },
          ),
          target,
        });
      } else if (bin.nettable && !isTracked(item)) {
        // Nothing but the location says these pieces are not for use yet.
        problems.push({
          ...block(
            "return_bin_available",
            `${label}: stock in ${bin.code} is available right away. Choose a location that is not.`,
            { item: label, bin: bin.code },
          ),
          target,
        });
      }
    }
    const lots =
      stocked && line.lots?.length
        ? await prepareLots(tx, {
            workspaceId,
            item,
            lots: line.lots,
            mode: kind === "receipt" ? "new" : "known",
          })
        : [];
    const binId = stocked
      ? (line.binId ??
        (returned
          ? (holding?.id ?? null)
          : isIncoming(line)
            ? usual.incoming(item.id, siteId)
            : usual.outgoing(item.id, siteId)))
      : null;
    rows.push({
      itemId: line.itemId,
      description: line.description?.trim() || null,
      quantity: roundDecimal(line.quantity),
      fromBinId: isIncoming(line) ? null : binId,
      toBinId: isIncoming(line)
        ? binId
        : kind === "transfer" && stocked
          ? (line.toBinId ?? usual.incoming(item.id, siteId))
          : null,
      direction:
        kind === "issue" || kind === "adjustment"
          ? (line.direction ?? "out")
          : null,
      reasonId: kind === "adjustment" ? (line.reasonId ?? null) : null,
      sourceLineId: line.sourceLineId,
      note: line.note?.trim() || null,
      position,
      lots,
    });
  }
  const { document, lines } = await insertDocument(
    tx,
    {
      workspaceId,
      userId,
      kind,
      siteId,
      source: input.source,
      purpose: sourcePurpose(input),
      reference: input.reference,
      partnerName: input.partnerName,
      shippingMethod: input.shippingMethod,
      incoterm: input.incoterm,
      carrier: input.carrier,
      trackingNumber: input.trackingNumber,
      notes: input.notes,
    },
    rows,
  );
  const approval = await approvalProblem(tx, document);
  await postLines(context, {
    document,
    lines,
    userId,
    postingDate: input.postingDate,
    writeStock: input.postStock,
    skipUnstocked: true,
    problems: [
      ...(input.problems ?? []),
      ...problems,
      ...(approval ? [approval] : []),
      ...(await overShipmentProblems(tx, input)),
    ],
    acknowledgedWarnings: input.acknowledgedWarnings,
    next: "posted",
    history: "posted",
  });
  // Read again: posting gave the new lots their ids.
  const lots = await loadLineLots(
    tx,
    lines.map((line) => line.id),
  );
  return {
    ...refOf(document),
    lines: lines.map((line) => ({
      id: line.id,
      sourceLineId: line.sourceLineId ?? "",
      itemId: line.itemId,
      quantity: roundDecimal(line.quantity),
      lots: (lots.get(line.id) ?? []).flatMap((lot) =>
        lot.lotId ? [{ lotId: lot.lotId, quantity: lotQuantity(lot) }] : [],
      ),
    })),
  };
}

async function overShipmentProblems(
  executor: Executor,
  input: PostSourceDocumentInput,
): Promise<PostingProblem[]> {
  const limited = input.lines.flatMap((line) =>
    line.limit ? [{ ...line, limit: line.limit }] : [],
  );
  if (input.kind !== "shipment" || limited.length === 0) return [];
  const settings = await loadStockSettings(executor, input.workspaceId);
  const items = await loadStockItems(
    executor,
    input.workspaceId,
    limited.flatMap((line) => line.itemId ?? []),
  );
  // Two document lines of one source line count together.
  const totals = new Map<string, (typeof limited)[number]>();
  for (const line of limited) {
    const known = totals.get(line.sourceLineId);
    totals.set(line.sourceLineId, {
      ...line,
      quantity: addDecimal(known?.quantity ?? "0", line.quantity),
    });
  }
  return [...totals.values()].flatMap((line) => {
    const item = line.itemId ? items.get(line.itemId) : undefined;
    const problem = overQuantityProblem({
      code: "over_shipment",
      label: item ? stockItemLabel(item) : (line.description ?? ""),
      unitCode: item?.unitCode,
      ordered: line.limit.ordered,
      alreadyPosted: line.limit.alreadyPosted,
      quantity: line.quantity,
      tolerancePct: settings.overShipmentTolerancePct,
      withinTolerance: settings.overShipmentWithinTolerance,
      target: { type: "source_line", id: line.sourceLineId },
    });
    return problem ? [problem] : [];
  });
}

/** Put-aways of inspected receipt lines that still stand block a reversal. */
async function putAwayProblems(
  executor: Executor,
  document: DocumentRow,
  lines: readonly LineRow[],
): Promise<PostingProblem[]> {
  const lineIds = lines
    .filter((line) => document.kind === "receipt" && line.inspection)
    .map((line) => line.id);
  if (lineIds.length === 0) return [];
  const rows = await executor
    .selectDistinct({ number: inventoryDocumentTable.number })
    .from(inventoryDocumentLineTable)
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryDocumentLineTable.documentId),
    )
    .where(
      and(
        eq(inventoryDocumentTable.workspaceId, document.workspaceId),
        eq(inventoryDocumentTable.purpose, "put_away"),
        sql`${inventoryDocumentTable.status} <> 'voided'`,
        inArray(inventoryDocumentLineTable.sourceLineId, lineIds),
      ),
    )
    .orderBy(asc(inventoryDocumentTable.number));
  if (rows.length === 0) return [];
  const documents = rows.map((row) => row.number).join(", ");
  return [
    block(
      "put_away_done",
      `Stock was put away already. Void ${documents} first.`,
      { documents },
    ),
  ];
}

/** How much of each lot goes back when `before` becomes `after` or nothing. */
function lotsTakenBack(
  before: readonly LineLotRow[],
  after: readonly LineLotRow[] = [],
): ReversedLine["lots"] {
  return before.flatMap((lot) => {
    const kept = after.find((other) => other.id === lot.id);
    const quantity = addDecimal(
      lotQuantity(lot),
      kept ? `-${lotQuantity(kept)}` : "0",
    );
    return lot.lotId && compareDecimal(quantity, "0") > 0
      ? [{ lotId: lot.lotId, quantity }]
      : [];
  });
}

async function tellSource(
  context: PostingContext,
  document: DocumentRow,
  userId: string,
  lines: ReversedLine[],
) {
  if (!document.sourceType || !document.sourceId || lines.length === 0) return;
  const source = documentSource(document.sourceType);
  // Without its handler the source's counters would silently stay wrong.
  if (!source) throw new Error(`No handler for ${document.sourceType}`);
  await source.onReversed(context, {
    workspaceId: document.workspaceId,
    userId,
    documentId: document.id,
    sourceId: document.sourceId,
    kind: document.kind,
    lines,
  });
}

/**
 * Takes back everything a document wrote, with opposite ledger rows dated
 * today. Refused when the stock is no longer where the document put it.
 */
export function voidDocument(
  call: DocumentCall & {
    reason: string;
    /**
     * A caller's own rule, checked on the locked document before anything
     * moves; it throws to refuse. Undoing one's own material issue uses it.
     */
    allow?: (document: DocumentRow, lines: readonly LineRow[]) => void;
  },
): Promise<DocumentRef> {
  return onDocument(
    call,
    "inventory.document_void",
    async (document, lines, context) => {
      call.allow?.(document, lines);
      const ref = await voidLocked(context, document, lines, call);
      // The other half of a pair booked together (a drop shipment's
      // receipt and shipment) goes with it, in the same transaction.
      if (document.linkedDocumentId) {
        const twin = await lockDocument(
          document.workspaceId,
          document.linkedDocumentId,
        )(context.tx);
        if (twin && twin.status !== "voided") {
          await voidLocked(
            context,
            twin,
            await loadLines(context.tx, twin.id, true),
            call,
          );
        }
      }
      return ref;
    },
  );
}

/** `voidDocument` on a document whose row and lines are locked already. */
async function voidLocked(
  context: PostingContext,
  document: DocumentRow,
  lines: LineRow[],
  call: Pick<DocumentCall, "workspaceId" | "userId"> & { reason: string },
): Promise<DocumentRef> {
  assertTransition(documentMachine, document.status, "void");
  const { tx } = context;
  const { workspaceId, userId } = call;
  await tellSource(
    context,
    document,
    userId,
    lines.flatMap((line) => {
      const quantity = effectiveQuantity(line);
      return line.sourceLineId && compareDecimal(quantity, "0") > 0
        ? [
            {
              lineId: line.id,
              sourceLineId: line.sourceLineId,
              quantity,
              lots: lotsTakenBack(line.lots),
            },
          ]
        : [];
    }),
  );
  await reverseStock(context, {
    workspaceId,
    userId,
    postingDate: await workspaceToday(workspaceId, tx),
    source: { documentId: document.id },
    comment: call.reason,
    problems: await putAwayProblems(tx, document, lines),
  });
  await undoInspection(context, document, lines, userId);
  await cancelReceiptLots(context, document, userId);
  await settleReturnHolds(context, document, lines, userId, "void");
  const voided = await setDocument(tx, document, {
    status: "voided",
    voidedBy: userId,
    voidedAt: new Date(),
    voidReason: call.reason,
  });
  await writeHistory(tx, voided, userId, "voided", {
    reason: call.reason,
  });
  announce(context, DOCUMENT_VOIDED_EVENT, voided, lines, userId);
  return refOf(document);
}

/** The lots of a tracked line as they should have been. */
function correctedLots(
  line: LineRow,
  item: StockItem | undefined,
  quantity: string,
  asked: readonly { id: string; quantity: string }[] | undefined,
): LineLotRow[] {
  if (!item || !isTracked(item) || line.lots.length === 0) return [];
  const bad = (message: string) => new HTTPException(400, { message });
  const set = new Map(asked?.map((lot) => [lot.id, lot.quantity]));
  if (!asked) {
    if (compareDecimal(quantity, "0") === 0) {
      for (const lot of line.lots) set.set(lot.id, "0");
    } else if (line.lots.length === 1) {
      for (const lot of line.lots) set.set(lot.id, quantity);
    } else {
      throw bad("lots: say what each lot should have been");
    }
  }
  for (const id of set.keys()) {
    if (!line.lots.some((lot) => lot.id === id)) {
      throw bad("lots: not a lot of this line");
    }
  }
  const lots = line.lots.map((lot) => {
    const next = set.get(lot.id);
    return next === undefined
      ? lot
      : {
          ...lot,
          correctedQuantity: assertLotQuantity(item, next, { zero: true }),
        };
  });
  const total = sumOf(lots.map((lot) => ({ quantity: lotQuantity(lot) })));
  if (compareDecimal(total, quantity) !== 0) {
    throw bad(`lots: they add up to ${total}, not ${quantity}`);
  }
  return lots;
}

/** A lot taken off a line that waits for inspection waits no longer. */
async function holdCorrectedLots(
  context: PostingContext,
  document: DocumentRow,
  line: LineRow,
  lots: LineLotRow[],
  userId: string,
) {
  if (document.kind !== "receipt" || line.inspection !== "pending") return;
  await releaseHoldsOf(context, {
    workspaceId: document.workspaceId,
    userId,
    source: "inspection",
    sourceId: line.id,
    lotIds: idsOf(
      lots.filter((lot) => compareDecimal(lotQuantity(lot), "0") === 0),
    ),
  });
  await holdInspectedLots(context, document, [{ ...line, lots }], userId);
}

/**
 * Sets what one posted line should have said. The line's rows get their
 * exact opposites and, unless it is zero, the right quantity is written
 * again, all in one posting dated on the document's own day. Lines of a
 * source record only go down: the rest is received or shipped there. A
 * tracked line says it per lot, and the quantity is their sum.
 */
export function correctLine(
  call: DocumentCall & {
    lineId: string;
    quantity: string;
    lots?: readonly { id: string; quantity: string }[];
    note: string;
  },
): Promise<DocumentRef> {
  return onDocument(
    call,
    "inventory.line_correct",
    async (document, lines, context) => {
      const { tx } = context;
      const { userId, workspaceId } = call;
      assertTransition(documentMachine, document.status, "correct");
      if (document.kind === "transfer") {
        throw new HTTPException(400, {
          message: "A transfer is not corrected: take the move back instead",
        });
      }
      // One half of a pair (a drop shipment) would leave the other wrong.
      if (document.linkedDocumentId) {
        throw new HTTPException(400, {
          message:
            "This document was booked together with another one: void it instead, which voids both",
        });
      }
      const line = lineOf(lines, call.lineId);
      const items = await loadStockItems(
        tx,
        workspaceId,
        line.itemId ? [line.itemId] : [],
      );
      const item = line.itemId ? items.get(line.itemId) : undefined;
      if (
        !fitsQuantityColumn(call.quantity) ||
        compareDecimal(call.quantity, "0") < 0
      ) {
        throw new HTTPException(400, {
          message: "quantity: a number, zero or above",
        });
      }
      if (item) {
        assertQuantityFitsUnit(call.quantity, {
          code: item.unitCode,
          decimals: item.unitDecimals,
        });
      }
      const before = effectiveQuantity(line);
      const after = roundDecimal(call.quantity);
      const lots = correctedLots(line, item, after, call.lots);
      const sameLots = lots.every(
        (lot, index) =>
          compareDecimal(
            lotQuantity(lot),
            lotQuantity(line.lots[index] ?? lot),
          ) === 0,
      );
      const direction = compareDecimal(after, before);
      const problems = await putAwayProblems(tx, document, [line]);
      if (direction === 0 && sameLots) {
        problems.push(
          block("no_change", "The line has this quantity already."),
        );
      }
      if (direction > 0 && document.sourceType) {
        problems.push(
          block(
            "source_line_increase",
            "This line belongs to an order. Receive or ship the rest there.",
          ),
        );
      }
      if (
        direction > 0 &&
        (await approvalProblem(tx, { ...document, approvalRequestId: null }))
      ) {
        problems.push(
          block(
            "above_approved",
            "More than was approved. Make a new adjustment for the rest.",
          ),
        );
      }
      if (line.sourceLineId && direction < 0) {
        await tellSource(context, document, userId, [
          {
            lineId: line.id,
            sourceLineId: line.sourceLineId,
            quantity: addDecimal(before, `-${after}`),
            lots: lotsTakenBack(line.lots, lots),
          },
        ]);
      }
      const rows = (await liveRows(tx, document.id)).filter(
        (row) => row.documentLineId === line.id,
      );
      // A line taken back to zero has no rows left; one may come back while
      // the document itself still stands. A line that was only recorded (its
      // item was not kept in stock then) stays out of stock.
      const inStock =
        rows.length > 0 || (await everPosted(tx, document.id, line.id));
      const reasonKinds = await loadReasonKinds(tx, workspaceId, [line]);
      await postStock(context, {
        workspaceId,
        userId,
        postingDate:
          document.postingDate ?? (await workspaceToday(workspaceId, tx)),
        shortStock: "refuse",
        skipStorageRules: true,
        problems,
        entries: [
          ...rows.map((row) => ({
            itemId: row.itemId,
            siteId: row.siteId,
            binId: row.binId,
            lotId: row.lotId,
            quantity: multiplyDecimal(row.quantity, "-1"),
            entryType: row.entryType,
            documentId: row.documentId,
            documentLineId: row.documentLineId,
            reasonId: row.reasonId,
            comment: call.note,
            reversesId: row.id,
          })),
          ...(inStock && (item?.tracking ?? "none") !== "none"
            ? lineEntries(
                document,
                { ...line, correctedQuantity: after, lots },
                reasonKinds,
              ).map((entry) => ({ ...entry, comment: call.note }))
            : []),
        ],
      });
      await tx
        .update(inventoryDocumentLineTable)
        .set({ correctedQuantity: after, updatedAt: new Date() })
        .where(eq(inventoryDocumentLineTable.id, line.id));
      for (const lot of lots) {
        await tx
          .update(inventoryDocumentLineLotTable)
          .set({ correctedQuantity: lot.correctedQuantity })
          .where(eq(inventoryDocumentLineLotTable.id, lot.id));
      }
      await holdCorrectedLots(context, document, line, lots, userId);
      // A lot corrected to nothing was never on this document.
      const gone = new Set(
        idsOf(
          lots.filter((lot) => compareDecimal(lotQuantity(lot), "0") === 0),
        ),
      );
      await settleReturnHolds(
        context,
        document,
        [
          {
            ...line,
            lots: line.lots.filter((lot) => gone.has(lot.lotId ?? "")),
          },
        ],
        userId,
        "void",
      );
      await writeHistory(tx, document, userId, "line_corrected", {
        item: item ? stockItemLabel(item) : line.description,
        quantity: { from: before, to: after },
        note: call.note,
      });
      const touched = await setDocument(tx, document, {});
      announce(context, DOCUMENT_CORRECTED_EVENT, touched, [line], userId);
      return refOf(document);
    },
  );
}
