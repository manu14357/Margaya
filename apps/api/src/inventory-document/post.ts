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
  inventoryDocumentLineTable,
  inventoryDocumentTable,
} from "../database/schema";
import {
  type Executor,
  loadBins,
  loadStockItems,
  loadStockSettings,
  stockItemLabel,
} from "../inventory/catalog";
import { postStock, reverseStock } from "../inventory/ledger";
import { STOCK_DOCUMENT_RECORD_TYPE } from "../inventory/types";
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
  assertBinAt,
  type DocumentRow,
  effectiveQuantity,
  isSiteTransfer,
  type LineRow,
  loadLines,
  type NewLineRow,
  usualBins,
} from "./lines";
import type { PostSourceDocumentInput } from "./post-source";
import {
  documentProblems,
  holdProblems,
  inspectedOnArrival,
  loadReasonKinds,
} from "./rules";
import { documentSource } from "./sources";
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
      (line) => items.get(line.itemId ?? "")?.tracking !== "none",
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
    problems,
    whileLocked: () =>
      input.writeStock ? holdProblems(tx, document, lines) : [],
    acknowledgedWarnings: input.acknowledgedWarnings,
  });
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

/** `postSourceDocument` of post-source.ts. */
export async function createAndPostForSource(
  context: PostingContext,
  input: PostSourceDocumentInput,
): Promise<DocumentRef> {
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
  const items = await loadStockItems(
    tx,
    workspaceId,
    input.lines.flatMap((line) => line.itemId ?? []),
  );
  const bins = await loadBins(
    tx,
    workspaceId,
    input.lines.flatMap((line) => line.binId ?? []),
  );
  const usual = await usualBins(
    tx,
    workspaceId,
    input.postStock
      ? input.lines.flatMap((line) =>
          line.itemId && !line.binId
            ? [
                {
                  itemId: line.itemId,
                  siteId,
                  use: kind === "receipt" ? ("in" as const) : ("out" as const),
                },
              ]
            : [],
        )
      : [],
  );
  const rows = input.lines.map((line, position): NewLineRow => {
    const item = line.itemId ? items.get(line.itemId) : null;
    if (line.itemId && !item) {
      throw new HTTPException(400, { message: "Item not found" });
    }
    assertBinAt(bins, line.binId, siteId);
    // A location only means something for stock this posting moves.
    const stocked = input.postStock && item && item.tracking !== "none";
    const binId = stocked
      ? (line.binId ??
        (kind === "receipt"
          ? usual.incoming(item.id, siteId)
          : usual.outgoing(item.id, siteId)))
      : null;
    return {
      itemId: line.itemId,
      description: line.description?.trim() || null,
      quantity: roundDecimal(line.quantity),
      fromBinId: kind === "shipment" ? binId : null,
      toBinId: kind === "receipt" ? binId : null,
      sourceLineId: line.sourceLineId,
      note: line.note?.trim() || null,
      position,
    };
  });
  const { document, lines } = await insertDocument(
    tx,
    {
      workspaceId,
      userId,
      kind,
      siteId,
      source: input.source,
      purpose: kind === "receipt" ? "supplier" : "supplier_return",
      reference: input.reference,
      partnerName: input.partnerName,
      carrier: input.carrier,
      trackingNumber: input.trackingNumber,
      notes: input.notes,
    },
    rows,
  );
  await postLines(context, {
    document,
    lines,
    userId,
    postingDate: input.postingDate,
    writeStock: input.postStock,
    skipUnstocked: true,
    problems: [
      ...(input.problems ?? []),
      ...(await overShipmentProblems(tx, input)),
    ],
    acknowledgedWarnings: input.acknowledgedWarnings,
    next: "posted",
    history: "posted",
  });
  return refOf(document);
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

async function tellSource(
  context: PostingContext,
  document: DocumentRow,
  userId: string,
  lines: { sourceLineId: string; quantity: string }[],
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
  call: DocumentCall & { reason: string },
): Promise<DocumentRef> {
  return onDocument(
    call,
    "inventory.document_void",
    async (document, lines, context) => {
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
            ? [{ sourceLineId: line.sourceLineId, quantity }]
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
    },
  );
}

/**
 * Sets what one posted line should have said. The line's rows get their
 * exact opposites and, unless it is zero, the right quantity is written
 * again, all in one posting dated on the document's own day. Lines of a
 * source record only go down: the rest is received or shipped there.
 */
export function correctLine(
  call: DocumentCall & { lineId: string; quantity: string; note: string },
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
      const direction = compareDecimal(after, before);
      const problems = await putAwayProblems(tx, document, [line]);
      if (direction === 0) {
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
            sourceLineId: line.sourceLineId,
            quantity: addDecimal(before, `-${after}`),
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
            quantity: multiplyDecimal(row.quantity, "-1"),
            entryType: row.entryType,
            documentId: row.documentId,
            documentLineId: row.documentLineId,
            reasonId: row.reasonId,
            comment: call.note,
            reversesId: row.id,
          })),
          ...(inStock && (item?.tracking ?? "none") !== "none"
            ? lineEntries(document, line, reasonKinds, after).map((entry) => ({
                ...entry,
                comment: call.note,
              }))
            : []),
        ],
      });
      await tx
        .update(inventoryDocumentLineTable)
        .set({ correctedQuantity: after, updatedAt: new Date() })
        .where(eq(inventoryDocumentLineTable.id, line.id));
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
