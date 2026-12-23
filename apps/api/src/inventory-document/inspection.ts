import {
  addDecimal,
  compareDecimal,
  fitsQuantityColumn,
  roundDecimal,
} from "@margaya/apps";
import { and, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inspectionChecklistTable,
  inspectionLotTable,
  inspectionRunTable,
  inventoryDocumentLineLotTable,
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  inventoryItemSettingsTable,
  inventorySiteSettingsTable,
  qualityIssueTable,
  taskTable,
} from "../database/schema";
import type { TaskCreateProbe } from "../inspection/follow-up";
import type { Caller as InspectionCaller } from "../inspection/queries";
import { createRun } from "../inspection/runs";
import {
  type Executor,
  loadBins,
  loadStockItems,
  stockItemLabel,
} from "../inventory/catalog";
import { STOCK_DOCUMENT_RECORD_TYPE } from "../inventory/types";
import { acceptLots, holdLots, rejectLots, releaseHoldsOf } from "../lot/holds";
import { assertProjectFeatureEnabled } from "../project/features";
import { failedItemsOf } from "../quality/inspection-link";
import { createIssue, createIssueFromInspection } from "../quality/issues";
import { assertQualityAppOn, isQualityAppOn } from "../quality/platform";
import { createTaskFromRecord } from "../record-link/service";
import deleteTask from "../task/controllers/delete-task";
import {
  assertTransition,
  type PostingContext,
  withSafePosting,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { lotQuantity, lotsOfPart } from "./line-lots";
import {
  type DocumentRow,
  effectiveQuantity,
  type LineRow,
  loadLines,
  prepareLines,
} from "./lines";
import {
  type DocumentCall,
  type DocumentRef,
  lineOf,
  onDocument,
  type PostCall,
  postLines,
  refOf,
} from "./post";
import { documentMachine } from "./status";
import {
  changedAfterCommit,
  findDocument,
  insertDocument,
  lockDocument,
  setDocument,
  writeHistory,
} from "./store";
import { DOCUMENT_NOT_FOUND } from "./types";

// Receipt lines that wait for inspection. They sit in the site's inspection
// location, on hand but not available, until somebody decides: a person, or,
// with the Quality app and a checklist on the item, the inspection itself.
// Passed stock is put away with a transfer; failed stock stays where it is
// until it is shipped back, scrapped or accepted after all.

const conflict = (message: string) => new HTTPException(409, { message });

/** The checklist a line must be inspected with, or null for a plain answer. */
export async function checklistOf(
  executor: Executor,
  document: Pick<DocumentRow, "workspaceId" | "siteId">,
  itemIds: readonly string[],
): Promise<Map<string, { checklistId: string; projectId: string }>> {
  if (itemIds.length === 0 || !document.siteId) return new Map();
  const rows = await executor
    .select({
      itemId: inventoryItemSettingsTable.itemId,
      checklistId: inspectionChecklistTable.id,
      projectId: inspectionChecklistTable.projectId,
    })
    .from(inventoryItemSettingsTable)
    .innerJoin(
      inspectionChecklistTable,
      eq(
        inspectionChecklistTable.id,
        inventoryItemSettingsTable.inspectionChecklistId,
      ),
    )
    .where(
      and(
        eq(inventoryItemSettingsTable.workspaceId, document.workspaceId),
        eq(inventoryItemSettingsTable.siteId, document.siteId),
        inArray(inventoryItemSettingsTable.itemId, [...itemIds]),
        sql`${inspectionChecklistTable.archivedAt} is null`,
      ),
    );
  return new Map(
    rows.map(({ itemId, ...checklist }) => [itemId, checklist] as const),
  );
}

/** What was put away of each receipt line, voided put-aways left out. */
export async function putAwayQuantities(
  executor: Executor,
  workspaceId: string,
  lineIds: readonly string[],
): Promise<Map<string, string>> {
  if (lineIds.length === 0) return new Map();
  const rows = await executor
    .select({
      lineId: inventoryDocumentLineTable.sourceLineId,
      quantity: sql<string>`sum(${inventoryDocumentLineTable.quantity})`,
    })
    .from(inventoryDocumentLineTable)
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryDocumentLineTable.documentId),
    )
    .where(
      and(
        eq(inventoryDocumentTable.workspaceId, workspaceId),
        eq(inventoryDocumentTable.purpose, "put_away"),
        sql`${inventoryDocumentTable.status} <> 'voided'`,
        inArray(inventoryDocumentLineTable.sourceLineId, [...lineIds]),
      ),
    )
    .groupBy(inventoryDocumentLineTable.sourceLineId);
  return new Map(
    rows.map((row) => [row.lineId ?? "", addDecimal(row.quantity, "0")]),
  );
}

/** As putAwayQuantities, per lot: `lineId|lotId` to what was put away. */
export async function putAwayLots(
  executor: Executor,
  workspaceId: string,
  lineIds: readonly string[],
): Promise<Map<string, string>> {
  if (lineIds.length === 0) return new Map();
  const rows = await executor
    .select({
      lineId: inventoryDocumentLineTable.sourceLineId,
      lotId: inventoryDocumentLineLotTable.lotId,
      quantity: sql<string>`sum(${inventoryDocumentLineLotTable.quantity})`,
    })
    .from(inventoryDocumentLineLotTable)
    .innerJoin(
      inventoryDocumentLineTable,
      eq(inventoryDocumentLineTable.id, inventoryDocumentLineLotTable.lineId),
    )
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryDocumentLineTable.documentId),
    )
    .where(
      and(
        eq(inventoryDocumentTable.workspaceId, workspaceId),
        eq(inventoryDocumentTable.purpose, "put_away"),
        sql`${inventoryDocumentTable.status} <> 'voided'`,
        inArray(inventoryDocumentLineTable.sourceLineId, [...lineIds]),
      ),
    )
    .groupBy(
      inventoryDocumentLineTable.sourceLineId,
      inventoryDocumentLineLotTable.lotId,
    );
  return new Map(
    rows.map((row) => [
      `${row.lineId}|${row.lotId}`,
      addDecimal(row.quantity, "0"),
    ]),
  );
}

/** The lots of a line that wait in the inspection location. */
export function lotsToPutAway(
  line: LineRow,
  putAway: ReadonlyMap<string, string>,
): { lotId: string; number: string; quantity: string }[] {
  return line.lots.flatMap((lot) => {
    const { lotId } = lot;
    if (!lotId) return [];
    const quantity = addDecimal(
      lotQuantity(lot),
      `-${putAway.get(`${line.id}|${lotId}`) ?? "0"}`,
    );
    return compareDecimal(quantity, "0") > 0
      ? [{ lotId, number: lot.lotNumber, quantity }]
      : [];
  });
}

/** What a passed line still has in the inspection location. */
export function leftToPutAway(
  line: Pick<LineRow, "id" | "inspection" | "quantity" | "correctedQuantity">,
  putAway: ReadonlyMap<string, string>,
): string {
  if (line.inspection !== "passed") return "0";
  const rest = addDecimal(
    effectiveQuantity(line),
    `-${putAway.get(line.id) ?? "0"}`,
  );
  return compareDecimal(rest, "0") > 0 ? rest : "0";
}

/** The open or decided inspection lot of a receipt line, if it has one. */
async function lotOfLine(executor: Executor, lineId: string) {
  const [lot] = await executor
    .select({ id: inspectionLotTable.id })
    .from(inspectionLotTable)
    .where(
      and(
        eq(inspectionLotTable.receiptLineId, lineId),
        sql`${inspectionLotTable.status} <> 'cancelled'`,
      ),
    )
    .limit(1);
  return lot ?? null;
}

function assertInspected(document: DocumentRow, line: LineRow) {
  if (document.kind !== "receipt" || document.status !== "posted") {
    throw conflict("Only a posted receipt is inspected");
  }
  if (!line.inspection) {
    throw conflict("This line is not inspected on arrival");
  }
}

/**
 * What the result does to the line's lots: waiting holds them, passed lets
 * them go, failed rejects them. A result that changes takes the earlier one
 * back.
 */
async function setLots(
  context: PostingContext,
  document: DocumentRow,
  line: LineRow,
  result: "pending" | "passed" | "failed",
  userId: string | null,
  note?: string | null,
) {
  const lotIds = line.lots.flatMap((lot) =>
    lot.lotId && compareDecimal(lotQuantity(lot), "0") > 0 ? lot.lotId : [],
  );
  if (lotIds.length === 0) return;
  const who = { workspaceId: document.workspaceId, userId };
  const what = result === "pending" ? "open again" : result;
  const reason = `${document.number}, inspection ${what}${note ? `: ${note}` : ""}`;
  const hold = { source: "inspection", sourceId: line.id } as const;
  if (result === "failed") {
    await rejectLots(context, { ...who, lotIds, reason });
  } else if (line.inspection === "failed") {
    await acceptLots(context, { ...who, lotIds, reason });
  }
  if (result === "pending") {
    await holdLots(context, { ...who, ...hold, lotIds, reason });
  } else {
    await releaseHoldsOf(context, { ...who, ...hold, note: reason });
  }
}

async function setResult(
  context: PostingContext,
  document: DocumentRow,
  line: LineRow,
  result: "pending" | "passed" | "failed",
  userId: string | null,
  values: Partial<typeof inventoryDocumentLineTable.$inferInsert> = {},
  note?: string | null,
) {
  const { tx } = context;
  await tx
    .update(inventoryDocumentLineTable)
    .set({ ...values, inspection: result, updatedAt: new Date() })
    .where(eq(inventoryDocumentLineTable.id, line.id));
  await setLots(context, document, line, result, userId, note);
  const item = line.itemId
    ? (await loadStockItems(tx, document.workspaceId, [line.itemId])).get(
        line.itemId,
      )
    : undefined;
  await writeHistory(tx, document, userId, `inspection_${result}`, {
    item: item ? stockItemLabel(item) : null,
    ...(note ? { note } : {}),
  });
  await setDocument(tx, document, {});
  changedAfterCommit(context, document.workspaceId);
}

/**
 * A person says whether a line passed. Refused where an inspection decides,
 * and once stock of the line was put away.
 */
export function decideInspection(
  call: DocumentCall & {
    lineId: string;
    result: "passed" | "failed";
    note?: string | null;
  },
): Promise<DocumentRef> {
  return onDocument(
    call,
    "inventory.line_inspect",
    async (document, lines, context) => {
      const line = lineOf(lines, call.lineId);
      assertInspected(document, line);
      if (line.inspectionRunId) {
        throw conflict("The inspection of this line decides");
      }
      if (await lotOfLine(context.tx, line.id)) {
        throw conflict("The inspection lot of this line decides");
      }
      if (line.inspection === call.result) return refOf(document);
      const checklists = await checklistOf(
        context.tx,
        document,
        line.itemId ? [line.itemId] : [],
      );
      if (checklists.size > 0 && (await isQualityAppOn(call.workspaceId))) {
        throw conflict("This item has a checklist. Start the inspection.");
      }
      const done = await putAwayQuantities(context.tx, call.workspaceId, [
        line.id,
      ]);
      if (done.has(line.id)) {
        throw conflict("Stock of this line was put away already");
      }
      await setResult(
        context,
        document,
        line,
        call.result,
        call.userId,
        {},
        call.note?.trim() || null,
      );
      return refOf(document);
    },
  );
}

/**
 * Opens a task with the item's checklist for one waiting line, in the
 * checklist's project. Completing it passes or fails the line.
 */
export async function startInspection(
  call: Omit<DocumentCall, "idempotencyKey"> & {
    lineId: string;
    probe: TaskCreateProbe;
    caller: InspectionCaller;
  },
): Promise<DocumentRef> {
  const { workspaceId, documentId, userId } = call;
  await assertQualityAppOn(workspaceId);
  const document = await findDocument(db, workspaceId, documentId);
  if (!document) throw new HTTPException(404, { message: DOCUMENT_NOT_FOUND });
  const line = lineOf(await loadLines(db, documentId), call.lineId);
  const assertFree = (row: DocumentRow, entry: LineRow) => {
    assertInspected(row, entry);
    if (entry.inspectionRunId) {
      throw conflict("An inspection of this line was started already");
    }
    if (entry.inspection !== "pending") {
      throw conflict("This line has a result already");
    }
  };
  assertFree(document, line);
  if (await lotOfLine(db, line.id)) {
    throw conflict("The inspection lot of this line decides");
  }
  const checklist = (
    await checklistOf(db, document, line.itemId ? [line.itemId] : [])
  ).get(line.itemId ?? "");
  if (!checklist) {
    throw conflict(
      "This item has no checklist for this site. Set one in its stock settings, or enter the result yourself.",
    );
  }
  const answer = await call.probe(checklist.projectId);
  if (answer !== "ok") {
    throw new HTTPException(403, {
      message: "Missing task:create permission in the checklist's project",
    });
  }
  await assertProjectFeatureEnabled(checklist.projectId, "inspections");
  const item = (
    await loadStockItems(db, workspaceId, line.itemId ? [line.itemId] : [])
  ).get(line.itemId ?? "");
  const label = item
    ? `${stockItemLabel(item)} · ${effectiveQuantity(line)} ${item.unitCode}`
    : (line.description ?? "");
  const task = await createTaskFromRecord({
    workspaceId,
    recordType: STOCK_DOCUMENT_RECORD_TYPE,
    recordId: documentId,
    projectId: checklist.projectId,
    userId,
    title: `${document.number} · ${label}`.slice(0, 200),
  });
  try {
    const run = await createRun({
      taskId: task.id,
      checklistId: checklist.checklistId,
      caller: call.caller,
    });
    return await onDocument(
      { workspaceId, documentId, userId },
      "inventory.inspection_start",
      async (locked, lines, context) => {
        const row = lineOf(lines, call.lineId);
        assertFree(locked, row);
        await context.tx
          .update(inventoryDocumentLineTable)
          .set({ inspectionRunId: run.id, updatedAt: new Date() })
          .where(eq(inventoryDocumentLineTable.id, row.id));
        await writeHistory(context.tx, locked, userId, "inspection_started", {
          item: item ? stockItemLabel(item) : null,
        });
        changedAfterCommit(context, workspaceId);
        return refOf(locked);
      },
    );
  } catch (error) {
    // Somebody else started it first, or the run was refused.
    await deleteTask(task.id, userId).catch(() => undefined);
    throw error;
  }
}

/** A linked inspection was completed or corrected: its outcome decides. */
export async function onInspectionDone(data: {
  runId?: string;
  userId?: string;
}) {
  if (!data.runId) return;
  const [found] = await db
    .select({
      lineId: inventoryDocumentLineTable.id,
      documentId: inventoryDocumentLineTable.documentId,
      workspaceId: inventoryDocumentLineTable.workspaceId,
    })
    .from(inventoryDocumentLineTable)
    .where(eq(inventoryDocumentLineTable.inspectionRunId, data.runId))
    .limit(1);
  if (!found) return;
  const runId = data.runId;
  await withSafePosting(
    {
      workspaceId: found.workspaceId,
      userId: data.userId ?? null,
      scope: "inventory.inspection_done",
      recordType: STOCK_DOCUMENT_RECORD_TYPE,
      recordId: found.documentId,
      lock: lockDocument(found.workspaceId, found.documentId),
    },
    async (document, context) => {
      const [run] = await context.tx
        .select({ outcome: inspectionRunTable.outcome })
        .from(inspectionRunTable)
        .where(eq(inspectionRunTable.id, runId))
        .limit(1);
      const line = (await loadLines(context.tx, document.id, true)).find(
        (row) => row.id === found.lineId,
      );
      const result =
        run?.outcome === "pass"
          ? "passed"
          : run?.outcome === "fail"
            ? "failed"
            : null;
      if (!line || !result || line.inspection === result) return null;
      await setResult(context, document, line, result, data.userId ?? null);
      return null;
    },
  );
}

/** Opens the NCR of a failed line, or returns the one it has. */
export async function openLineIssue(
  call: Omit<DocumentCall, "idempotencyKey"> & {
    lineId: string;
    projectId?: string;
    hiddenProjectIds: readonly string[];
    probe: TaskCreateProbe;
  },
): Promise<{ issueId: string }> {
  const { workspaceId, documentId, userId } = call;
  await assertQualityAppOn(workspaceId);
  const document = await findDocument(db, workspaceId, documentId);
  if (!document) throw new HTTPException(404, { message: DOCUMENT_NOT_FOUND });
  const line = lineOf(await loadLines(db, documentId), call.lineId);
  assertInspected(document, line);
  if (line.inspection !== "failed") {
    throw conflict("Only a line that failed its inspection opens an NCR");
  }
  if (line.qualityIssueId) {
    const [issue] = await db
      .select({ projectId: taskTable.projectId })
      .from(qualityIssueTable)
      .innerJoin(taskTable, eq(taskTable.id, qualityIssueTable.taskId))
      .where(eq(qualityIssueTable.id, line.qualityIssueId))
      .limit(1);
    // It may sit in a project the caller can't see: say only that it exists.
    if (issue && call.hiddenProjectIds.includes(issue.projectId)) {
      throw conflict("This line already has an NCR");
    }
    return { issueId: line.qualityIssueId };
  }
  const item = (
    await loadStockItems(db, workspaceId, line.itemId ? [line.itemId] : [])
  ).get(line.itemId ?? "");
  const label = item ? stockItemLabel(item) : (line.description ?? "");
  const caller = { userId, hidden: call.hiddenProjectIds };
  let issueId: string;
  if (line.inspectionRunId) {
    const { issue } = await createIssueFromInspection({
      workspaceId,
      caller,
      probe: call.probe,
      runId: line.inspectionRunId,
      projectId: call.projectId,
      failedItems: (run) => failedItemsOf(run.id),
    });
    issueId = issue.id;
  } else {
    if (!call.projectId) {
      throw new HTTPException(400, {
        message: "projectId: choose a project for the NCR",
      });
    }
    const quantity = effectiveQuantity(line);
    const issue = await createIssue({
      workspaceId,
      caller,
      probe: call.probe,
      body: {
        projectId: call.projectId,
        title: `${document.number} · ${label}`.slice(0, 200),
        source: document.purpose === "supplier" ? "supplier" : "internal",
        quantity: Number(quantity),
        lines: [
          {
            itemId: line.itemId,
            description: item ? `${label} ${item.name}`.slice(0, 200) : label,
            quantity: Number(quantity),
            note: document.number,
          },
        ],
      },
    });
    issueId = issue.id;
  }
  await onDocument(
    { workspaceId, documentId, userId },
    "inventory.line_issue",
    async (locked, _lines, context) => {
      await context.tx
        .update(inventoryDocumentLineTable)
        .set({ qualityIssueId: issueId, updatedAt: new Date() })
        .where(eq(inventoryDocumentLineTable.id, line.id));
      await writeHistory(context.tx, locked, userId, "issue_opened", {
        item: label,
      });
      changedAfterCommit(context, workspaceId);
      return null;
    },
  );
  return { issueId };
}

/** The site's reject location, while it can hold stock back. */
async function rejectBin(
  executor: Executor,
  workspaceId: string,
  siteId: string,
) {
  const [site] = await executor
    .select({ binId: inventorySiteSettingsTable.rejectBinId })
    .from(inventorySiteSettingsTable)
    .where(
      and(
        eq(inventorySiteSettingsTable.workspaceId, workspaceId),
        eq(inventorySiteSettingsTable.siteId, siteId),
      ),
    )
    .limit(1);
  if (!site?.binId) return null;
  const bin = (await loadBins(executor, workspaceId, [site.binId])).get(
    site.binId,
  );
  return bin && bin.siteId === siteId && bin.active && !bin.nettable
    ? bin
    : null;
}

/**
 * Moves what a failed line still has in the inspection location to the
 * site's reject location, with a posted put-away transfer tied to the line
 * (so a void of the receipt waits for it, as for passed stock). Nothing
 * moves while the site has no reject location. Returns the transfer.
 * `most` caps it: the rejected part of a partly accepted lot.
 */
async function moveToRejectBin(
  context: PostingContext,
  receipt: DocumentRow,
  line: LineRow,
  call: Pick<PostCall, "userId" | "acknowledgedWarnings">,
  most?: string | null,
): Promise<DocumentRow | null> {
  const { tx } = context;
  const { workspaceId } = receipt;
  if (!receipt.siteId || !line.itemId) return null;
  const bin = await rejectBin(tx, workspaceId, receipt.siteId);
  if (!bin || bin.id === line.toBinId) return null;
  const done = await putAwayQuantities(tx, workspaceId, [line.id]);
  const waiting = addDecimal(
    effectiveQuantity(line),
    `-${done.get(line.id) ?? "0"}`,
  );
  const left = most && compareDecimal(most, waiting) < 0 ? most : waiting;
  if (compareDecimal(left, "0") <= 0) return null;
  const doneLots = await putAwayLots(tx, workspaceId, [line.id]);
  const items = await loadStockItems(tx, workspaceId, [line.itemId]);
  const rows = await prepareLines(
    tx,
    { workspaceId, kind: "transfer", siteId: receipt.siteId, toSiteId: null },
    [
      {
        itemId: line.itemId,
        quantity: left,
        fromBinId: line.toBinId,
        toBinId: bin.id,
        sourceLineId: line.id,
        lots: lotsOfPart({
          item: items.get(line.itemId),
          quantity: left,
          left: lotsToPutAway(line, doneLots),
        }),
      },
    ],
  );
  const { document, lines } = await insertDocument(
    tx,
    {
      workspaceId,
      userId: call.userId,
      kind: "transfer",
      siteId: receipt.siteId,
      purpose: "put_away",
      reference: receipt.number,
    },
    rows,
  );
  const posted = await postLines(context, {
    document,
    lines,
    userId: call.userId,
    postingDate: await workspaceToday(workspaceId, tx),
    writeStock: true,
    acknowledgedWarnings: call.acknowledgedWarnings,
    next: "posted",
    history: "posted",
  });
  await writeHistory(tx, receipt, call.userId, "put_away", {
    transfer: document.number,
    lines: lines.length,
  });
  return posted;
}

/**
 * An inspection lot of a receipt line was decided (and approved, where a
 * review is asked): the line passes or fails as for any inspection, and
 * failed stock goes to the site's reject location. `apply` writes the lot
 * in the same transaction, after the receipt is locked.
 */
export function settleLotLine(
  call: DocumentCall & {
    lineId: string;
    result: "passed" | "failed";
    /** A partly accepted lot passes the line and rejects this much. */
    rejectQuantity?: string | null;
    note?: string | null;
    acknowledgedWarnings?: readonly string[];
    apply: (context: PostingContext) => Promise<void>;
  },
): Promise<{ rejectTransfer: { id: string; number: string } | null }> {
  return onDocument(
    call,
    "inventory.lot_decision",
    async (document, lines, context) => {
      const line = lineOf(lines, call.lineId);
      assertInspected(document, line);
      await call.apply(context);
      if (line.inspection !== call.result) {
        const done = await putAwayQuantities(context.tx, call.workspaceId, [
          line.id,
        ]);
        if (done.has(line.id)) {
          throw conflict("Stock of this line was put away already");
        }
        await setResult(
          context,
          document,
          line,
          call.result,
          call.userId,
          {},
          call.note?.trim() || null,
        );
      }
      const part = call.result === "passed" ? call.rejectQuantity : null;
      if (call.result !== "failed" && !part) return { rejectTransfer: null };
      const transfer = await moveToRejectBin(
        context,
        document,
        { ...line, inspection: call.result },
        call,
        part,
      );
      changedAfterCommit(context, call.workspaceId);
      return {
        rejectTransfer: transfer
          ? { id: transfer.id, number: transfer.number }
          : null,
      };
    },
  );
}

export type PutAwayLine = {
  lineId: string;
  quantity: string;
  toBinId: string | null;
  /** Batch and serial items; left out when all that is left goes. */
  lots?: readonly { lotId: string; quantity: string }[];
};

/**
 * Moves passed stock of a receipt out of the inspection location: one
 * posted transfer, tied to the receipt's lines, so the same stock is never
 * put away twice.
 */
export function putAway(
  call: PostCall & { lines: readonly PutAwayLine[] },
): Promise<DocumentRef> {
  return onDocument(
    call,
    "inventory.put_away",
    async (receipt, receiptLines, context) => {
      const { tx } = context;
      const { workspaceId, userId } = call;
      assertTransition(documentMachine, receipt.status, "put_away");
      if (receipt.kind !== "receipt" || !receipt.siteId) {
        throw new HTTPException(400, {
          message: "Only a receipt is put away",
        });
      }
      if (
        new Set(call.lines.map((entry) => entry.lineId)).size <
        call.lines.length
      ) {
        throw new HTTPException(400, { message: "lines: name each line once" });
      }
      const done = await putAwayQuantities(
        tx,
        workspaceId,
        call.lines.map((entry) => entry.lineId),
      );
      const doneLots = await putAwayLots(
        tx,
        workspaceId,
        call.lines.map((entry) => entry.lineId),
      );
      const items = await loadStockItems(
        tx,
        workspaceId,
        receiptLines.flatMap((line) => line.itemId ?? []),
      );
      const inputs = call.lines.map((entry) => {
        const line = lineOf(receiptLines, entry.lineId);
        if (line.inspection !== "passed" || !line.itemId) {
          throw conflict("Only a line that passed its inspection is put away");
        }
        const left = leftToPutAway(line, done);
        if (
          !fitsQuantityColumn(entry.quantity) ||
          compareDecimal(entry.quantity, "0") <= 0 ||
          compareDecimal(roundDecimal(entry.quantity), left) > 0
        ) {
          throw new HTTPException(400, {
            message: `quantity: above zero, ${left} at most`,
          });
        }
        return {
          itemId: line.itemId,
          quantity: entry.quantity,
          fromBinId: line.toBinId,
          toBinId: entry.toBinId,
          sourceLineId: line.id,
          lots: lotsOfPart({
            item: items.get(line.itemId),
            quantity: roundDecimal(entry.quantity),
            left: lotsToPutAway(line, doneLots),
            named: entry.lots,
          }),
        };
      });
      const rows = await prepareLines(
        tx,
        {
          workspaceId,
          kind: "transfer",
          siteId: receipt.siteId,
          toSiteId: null,
        },
        inputs,
      );
      const { document, lines } = await insertDocument(
        tx,
        {
          workspaceId,
          userId,
          kind: "transfer",
          siteId: receipt.siteId,
          purpose: "put_away",
          reference: receipt.number,
        },
        rows,
      );
      await postLines(context, {
        document,
        lines,
        userId,
        postingDate:
          call.postingDate ?? (await workspaceToday(workspaceId, tx)),
        writeStock: true,
        acknowledgedWarnings: call.acknowledgedWarnings,
        next: "posted",
        history: "posted",
      });
      await writeHistory(tx, receipt, userId, "put_away", {
        transfer: document.number,
        lines: lines.length,
      });
      await setDocument(tx, receipt, {});
      return refOf(document);
    },
  );
}
