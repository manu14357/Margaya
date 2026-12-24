import { addDecimal, compareDecimal } from "@margaya/apps";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  inventoryLedgerTable,
  itemTable,
  projectTable,
  siteTable,
  taskItemTable,
  taskTable,
  userTable,
  workOrderTable,
  workspaceUserTable,
} from "../database/schema";
import {
  type Executor,
  loadBins,
  loadStockItems,
  stockItemLabel,
} from "../inventory/catalog";
import { reversedIds } from "../inventory/ledger";
import { STOCK_DOCUMENT_RECORD_TYPE } from "../inventory/types";
import { createDraftIn } from "../inventory-document/drafts";
import type { LineInput } from "../inventory-document/lines";
import {
  type DocumentRef,
  onDocument,
  refOf,
} from "../inventory-document/post";
import { documentMachine } from "../inventory-document/status";
import {
  changedAfterCommit,
  setDocument,
  writeHistory,
} from "../inventory-document/store";
import { pickLine } from "../inventory-document/transfer";
import { suggestLots } from "../lot/service";
import { withUnreadTasks } from "../project/visibility";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { assertTransition, withSafePosting } from "../utils/posting";
import { remaining, takeFromBins } from "../work-order-material/allocation";
import { stockByBin } from "../work-order-material/stock";

// A picking list is a transfer draft inside one site (purpose "picking"):
// it brings what a work order or a task needs to a bin. Posting a line moves
// it, so a line is "picked" once its stock moved. The picker marks a line
// found short or not found at all; finishing the transfer drops what was
// never moved. One person may be assigned to pick it.

export const PICKING_PURPOSE = "picking";
export const PICK_STATES = ["to_pick", "picked", "short", "no_stock"] as const;
export type PickState = (typeof PICK_STATES)[number];
export const LIST_STATES = ["to_pick", "picking", "done", "voided"] as const;
export type ListState = (typeof LIST_STATES)[number];

type Hidden = readonly string[];

export const PICKING_NOT_FOUND = "Picking list not found";

/** Which lines moved stock that still counts, per document. */
export async function movedLineIds(
  executor: Executor,
  documentIds: readonly string[],
): Promise<Set<string>> {
  if (documentIds.length === 0) return new Set();
  const rows = await executor
    .select({
      id: inventoryLedgerTable.id,
      lineId: inventoryLedgerTable.documentLineId,
    })
    .from(inventoryLedgerTable)
    .where(
      and(
        inArray(inventoryLedgerTable.documentId, [...documentIds]),
        isNull(inventoryLedgerTable.reversesId),
      ),
    );
  const reversed = await reversedIds(
    executor,
    rows.map((row) => row.id),
  );
  return new Set(
    rows.flatMap((row) =>
      row.lineId && !reversed.has(row.id) ? [row.lineId] : [],
    ),
  );
}

export function pickState(
  line: { id: string; pickStatus: "short" | "no_stock" | null },
  moved: ReadonlySet<string>,
): PickState {
  if (moved.has(line.id)) return "picked";
  return line.pickStatus ?? "to_pick";
}

export function listState(status: string): ListState {
  if (status === "posted") return "done";
  if (status === "voided") return "voided";
  if (status === "in_transit") return "picking";
  return "to_pick";
}

/** The task and work order a list answers; null when hidden or none. */
async function sourcesOf(taskIds: readonly string[], hidden: Hidden) {
  const found = new Map<
    string,
    {
      /** Null for a reader who can't read tasks. */
      task: { id: string; key: string; title: string } | null;
      workOrder: { id: string; number: string } | null;
    } | null
  >();
  if (taskIds.length === 0) return found;
  const rows = await db
    .select({
      id: taskTable.id,
      projectId: taskTable.projectId,
      number: taskTable.number,
      title: taskTable.title,
      slug: projectTable.slug,
      deletedAt: taskTable.deletedAt,
      orderId: workOrderTable.id,
      orderNumber: workOrderTable.number,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(workOrderTable, eq(workOrderTable.taskId, taskTable.id))
    .where(inArray(taskTable.id, [...new Set(taskIds)]));
  const unread = await withUnreadTasks(hidden);
  for (const row of rows) {
    found.set(
      row.id,
      hidden.includes(row.projectId)
        ? null
        : {
            task: unread.includes(row.projectId)
              ? null
              : {
                  id: row.id,
                  key: formatTaskKey(row.slug, row.number),
                  title: row.title,
                },
            workOrder:
              row.orderId && row.orderNumber
                ? { id: row.orderId, number: row.orderNumber }
                : null,
          },
    );
  }
  return found;
}

/** Whether a list's task sits in a project the reader may not see. */
async function hiddenTask(taskId: string | null, hidden: Hidden) {
  if (!taskId || hidden.length === 0) return false;
  const [task] = await db
    .select({ projectId: taskTable.projectId })
    .from(taskTable)
    .where(eq(taskTable.id, taskId))
    .limit(1);
  return task ? hidden.includes(task.projectId) : false;
}

/** The picking list itself, or 404 (also when its task is hidden). */
export async function findPickingList(
  workspaceId: string,
  documentId: string,
  hidden: Hidden,
) {
  const [document] = await db
    .select()
    .from(inventoryDocumentTable)
    .where(
      and(
        eq(inventoryDocumentTable.id, documentId),
        eq(inventoryDocumentTable.workspaceId, workspaceId),
        eq(inventoryDocumentTable.purpose, PICKING_PURPOSE),
      ),
    )
    .limit(1);
  if (!document || (await hiddenTask(document.taskId, hidden))) {
    throw new HTTPException(404, { message: PICKING_NOT_FOUND });
  }
  return document;
}

/** What the document page shows of a picking list: who, for what, how far. */
export async function pickingFacts(
  document: { taskId: string | null; assigneeId: string | null },
  lines: readonly { id: string; pickStatus: "short" | "no_stock" | null }[],
  moved: ReadonlySet<string>,
  hidden: Hidden,
) {
  const [assignee, sources] = await Promise.all([
    document.assigneeId
      ? db
          .select({ id: userTable.id, name: userTable.name })
          .from(userTable)
          .where(eq(userTable.id, document.assigneeId))
          .limit(1)
          .then((rows) => rows[0] ?? null)
      : null,
    sourcesOf(document.taskId ? [document.taskId] : [], hidden),
  ]);
  const counts = countStates(lines, moved);
  return {
    assignee,
    workOrder: document.taskId
      ? (sources.get(document.taskId)?.workOrder ?? null)
      : null,
    ...counts,
  };
}

function countStates(
  lines: readonly { id: string; pickStatus: "short" | "no_stock" | null }[],
  moved: ReadonlySet<string>,
) {
  const counts = { toPick: 0, picked: 0, short: 0, noStock: 0 };
  for (const line of lines) {
    const state = pickState(line, moved);
    if (state === "picked") counts.picked += 1;
    else if (state === "short") counts.short += 1;
    else if (state === "no_stock") counts.noStock += 1;
    else counts.toPick += 1;
  }
  return counts;
}

const DONE_DAYS = 14;
const MAX_LISTS = 200;

/**
 * The picking board: open lists, or those finished in the last 14 days.
 * Lists of tasks in hidden projects are left out.
 */
export async function listPickingLists(input: {
  workspaceId: string;
  hiddenProjectIds: Hidden;
  state: "open" | "done";
  assigneeId?: string;
  siteId?: string;
}) {
  const filters: (SQL | undefined)[] = [
    eq(inventoryDocumentTable.workspaceId, input.workspaceId),
    eq(inventoryDocumentTable.purpose, PICKING_PURPOSE),
    eq(inventoryDocumentTable.kind, "transfer"),
    input.state === "open"
      ? inArray(inventoryDocumentTable.status, ["draft", "in_transit"])
      : and(
          inArray(inventoryDocumentTable.status, ["posted", "voided"]),
          gte(
            inventoryDocumentTable.updatedAt,
            new Date(Date.now() - DONE_DAYS * 86_400_000),
          ),
        ),
    input.assigneeId
      ? eq(inventoryDocumentTable.assigneeId, input.assigneeId)
      : undefined,
    input.siteId ? eq(inventoryDocumentTable.siteId, input.siteId) : undefined,
  ];
  const heads = await db
    .select({
      id: inventoryDocumentTable.id,
      number: inventoryDocumentTable.number,
      status: inventoryDocumentTable.status,
      taskId: inventoryDocumentTable.taskId,
      createdAt: inventoryDocumentTable.createdAt,
      updatedAt: inventoryDocumentTable.updatedAt,
      site: { id: siteTable.id, code: siteTable.code, name: siteTable.name },
      assigneeId: inventoryDocumentTable.assigneeId,
      assigneeName: userTable.name,
    })
    .from(inventoryDocumentTable)
    .innerJoin(siteTable, eq(siteTable.id, inventoryDocumentTable.siteId))
    .leftJoin(userTable, eq(userTable.id, inventoryDocumentTable.assigneeId))
    .where(and(...filters))
    .orderBy(
      input.state === "open"
        ? asc(inventoryDocumentTable.createdAt)
        : desc(inventoryDocumentTable.updatedAt),
    )
    .limit(MAX_LISTS + 1);
  const sources = await sourcesOf(
    heads.flatMap((head) => head.taskId ?? []),
    input.hiddenProjectIds,
  );
  const shown = heads
    .slice(0, MAX_LISTS)
    .filter((head) => !head.taskId || sources.get(head.taskId) !== null);
  const ids = shown.map((head) => head.id);
  const [lines, moved] = await Promise.all([
    ids.length
      ? db
          .select({
            id: inventoryDocumentLineTable.id,
            documentId: inventoryDocumentLineTable.documentId,
            pickStatus: inventoryDocumentLineTable.pickStatus,
          })
          .from(inventoryDocumentLineTable)
          .where(inArray(inventoryDocumentLineTable.documentId, ids))
      : [],
    movedLineIds(db, ids),
  ]);
  return {
    lists: shown.map((head) => {
      const own = lines.filter((line) => line.documentId === head.id);
      const source = head.taskId ? sources.get(head.taskId) : null;
      return {
        id: head.id,
        number: head.number,
        status: head.status,
        state: listState(head.status),
        site: head.site,
        assignee:
          head.assigneeId && head.assigneeName
            ? { id: head.assigneeId, name: head.assigneeName }
            : null,
        task: source?.task ?? null,
        workOrder: source?.workOrder ?? null,
        lines: own.length,
        ...countStates(own, moved),
        createdAt: head.createdAt,
        updatedAt: head.updatedAt,
      };
    }),
    more: heads.length > MAX_LISTS,
  };
}

async function assertMember(workspaceId: string, userId: string) {
  const [row] = await db
    .select({ userId: workspaceUserTable.userId })
    .from(workspaceUserTable)
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        eq(workspaceUserTable.userId, userId),
      ),
    )
    .limit(1);
  if (!row) {
    throw new HTTPException(400, {
      message: "assigneeId: not a member of this workspace",
    });
  }
}

/** Gives the list to someone to pick, or to nobody. */
export async function assignPickingList(call: {
  workspaceId: string;
  userId: string;
  documentId: string;
  assigneeId: string | null;
  hiddenProjectIds: Hidden;
}): Promise<DocumentRef> {
  await findPickingList(
    call.workspaceId,
    call.documentId,
    call.hiddenProjectIds,
  );
  if (call.assigneeId) await assertMember(call.workspaceId, call.assigneeId);
  return onDocument(
    call,
    "inventory.picking_assign",
    async (document, _lines, context) => {
      if (document.status !== "draft" && document.status !== "in_transit") {
        throw new HTTPException(409, {
          message: "This picking list is finished.",
        });
      }
      if (document.assigneeId === call.assigneeId) return refOf(document);
      await setDocument(context.tx, document, {
        assigneeId: call.assigneeId,
      });
      await writeHistory(context.tx, document, call.userId, "assigned", {
        assigneeId: call.assigneeId,
      });
      changedAfterCommit(context, document.workspaceId);
      return refOf(document);
    },
  );
}

export type PickResult =
  | { result: "picked"; quantity?: undefined }
  | { result: "short"; quantity: string }
  | { result: "no_stock" | "to_pick"; quantity?: undefined };

/**
 * Records what the picker did with one line. Safe to send again: a line that
 * moved already stays picked, and marking a line twice changes nothing.
 * "picked" moves all of it; "short" moves `quantity` and marks the rest not
 * found; "no_stock" moves nothing; "to_pick" takes a mark away.
 */
export async function setPickingLine(call: {
  workspaceId: string;
  userId: string;
  documentId: string;
  lineId: string;
  pick: PickResult;
  fromBinId?: string | null;
  lots?: Parameters<typeof pickLine>[0]["lots"];
  idempotencyKey?: string | null;
  acknowledgedWarnings?: readonly string[];
  hiddenProjectIds: Hidden;
}): Promise<void> {
  const document = await findPickingList(
    call.workspaceId,
    call.documentId,
    call.hiddenProjectIds,
  );
  const moved = await movedLineIds(db, [document.id]);
  const { pick } = call;
  const shortOfAll =
    pick.result === "short" && compareDecimal(pick.quantity, "0") === 0;
  if (pick.result === "picked" || (pick.result === "short" && !shortOfAll)) {
    // Sent again after it moved: nothing more to do.
    if (moved.has(call.lineId)) return;
    await pickLine({
      workspaceId: call.workspaceId,
      userId: call.userId,
      documentId: call.documentId,
      lineId: call.lineId,
      idempotencyKey: call.idempotencyKey,
      acknowledgedWarnings: call.acknowledgedWarnings,
      ...(pick.result === "short"
        ? { quantity: pick.quantity, restMark: "short" as const }
        : {}),
      ...(call.fromBinId !== undefined ? { fromBinId: call.fromBinId } : {}),
      ...(call.lots ? { lots: call.lots } : {}),
    });
    return;
  }
  const mark = pick.result === "to_pick" ? null : "no_stock";
  await onDocument(
    call,
    "inventory.picking_mark",
    async (locked, lines, context) => {
      assertTransition(documentMachine, locked.status, "pick");
      const line = lines.find((entry) => entry.id === call.lineId);
      if (!line) throw new HTTPException(404, { message: "Line not found" });
      if (moved.has(line.id)) {
        throw new HTTPException(409, {
          message: "This line was picked. Take it back first.",
        });
      }
      if (line.pickStatus === mark) return refOf(locked);
      await context.tx
        .update(inventoryDocumentLineTable)
        .set({ pickStatus: mark, updatedAt: new Date() })
        .where(eq(inventoryDocumentLineTable.id, line.id));
      await setDocument(context.tx, locked, {});
      await writeHistory(
        context.tx,
        locked,
        call.userId,
        mark ? "line_not_found" : "line_to_pick",
        { lines: 1 },
      );
      changedAfterCommit(context, locked.workspaceId);
      return refOf(locked);
    },
  );
}

export type TaskPickingResult = {
  documentId: string;
  number: string;
  short: { item: string }[];
};

/**
 * A picking list for a task's items (not a work order: that has its own),
 * from wherever they are at the bin's site to the bin.
 */
export async function createTaskPickingList(call: {
  workspaceId: string;
  userId: string;
  taskId: string;
  toBinId: string;
  assigneeId?: string | null;
  idempotencyKey?: string | null;
}): Promise<TaskPickingResult> {
  if (call.assigneeId) await assertMember(call.workspaceId, call.assigneeId);
  const bin = (await loadBins(db, call.workspaceId, [call.toBinId])).get(
    call.toBinId,
  );
  if (!bin?.active) {
    throw new HTTPException(400, { message: "Stock location not found" });
  }
  const siteId = bin.siteId;
  const wanted = await db
    .select({
      itemId: taskItemTable.itemId,
      quantity: taskItemTable.quantity,
      unitId: taskItemTable.unitId,
      itemUnitId: itemTable.unitId,
    })
    .from(taskItemTable)
    .innerJoin(itemTable, eq(itemTable.id, taskItemTable.itemId))
    .where(
      and(
        eq(taskItemTable.taskId, call.taskId),
        eq(taskItemTable.workspaceId, call.workspaceId),
      ),
    );
  const { result } = await withSafePosting(
    {
      workspaceId: call.workspaceId,
      userId: call.userId,
      scope: "inventory.picking_create",
      recordType: STOCK_DOCUMENT_RECORD_TYPE,
      recordId: "new",
      idempotencyKey: call.idempotencyKey,
      lock: async () => ({}),
    },
    async (_row, context) => {
      const { tx } = context;
      const items = await loadStockItems(
        tx,
        call.workspaceId,
        wanted.map((row) => row.itemId),
      );
      const stock = await stockByBin(tx, {
        workspaceId: call.workspaceId,
        siteId,
        itemIds: [...items.keys()],
      });
      const lines: LineInput[] = [];
      const short: TaskPickingResult["short"] = [];
      for (const row of wanted) {
        const item = items.get(row.itemId);
        if (!item || item.tracking === "none") continue;
        // Quantities in another unit than the item's are not converted.
        if (
          !row.quantity ||
          compareDecimal(row.quantity, "0") <= 0 ||
          (row.unitId && row.unitId !== row.itemUnitId)
        ) {
          continue;
        }
        const bins = (stock.get(item.id) ?? []).filter(
          (entry) => entry.binId !== call.toBinId,
        );
        const base = { itemId: item.id, toBinId: call.toBinId };
        let found = "0";
        if (item.tracking === "batch" || item.tracking === "serial") {
          const lots = (
            await suggestLots(tx, {
              workspaceId: call.workspaceId,
              itemId: item.id,
              siteId,
              quantity: row.quantity,
            })
          ).filter((lot) => lot.binId !== call.toBinId);
          for (const { binId, ...lot } of lots) {
            lines.push({
              ...base,
              fromBinId: binId,
              quantity: lot.quantity,
              lots: [lot],
            });
            found = addDecimal(found, lot.quantity);
          }
        } else {
          const there = bins.reduce(
            (sum, entry) => addDecimal(sum, entry.onHand),
            "0",
          );
          const picking = remaining(
            row.quantity,
            remaining(row.quantity, there),
          );
          if (compareDecimal(picking, "0") > 0) {
            for (const part of takeFromBins(bins, picking, null)) {
              lines.push({
                ...base,
                fromBinId: part.binId,
                quantity: part.quantity,
              });
            }
            found = picking;
          }
        }
        if (compareDecimal(row.quantity, found) > 0) {
          short.push({ item: stockItemLabel(item) });
        }
      }
      if (lines.length === 0) {
        throw new HTTPException(422, {
          message: short.length
            ? "There is nothing in stock to pick for this task."
            : "This task has no stocked items with a quantity to pick.",
        });
      }
      const { document } = await createDraftIn(context, {
        workspaceId: call.workspaceId,
        userId: call.userId,
        kind: "transfer",
        siteId,
        purpose: PICKING_PURPOSE,
        taskId: call.taskId,
        lines,
      });
      if (call.assigneeId) {
        await tx
          .update(inventoryDocumentTable)
          .set({ assigneeId: call.assigneeId })
          .where(eq(inventoryDocumentTable.id, document.id));
      }
      return { documentId: document.id, number: document.number, short };
    },
  );
  return result;
}

/** Sets who picks a list made elsewhere (the work order's own route). */
export async function setAssignee(
  workspaceId: string,
  documentId: string,
  assigneeId: string,
) {
  await assertMember(workspaceId, assigneeId);
  await db
    .update(inventoryDocumentTable)
    .set({ assigneeId, updatedAt: sql`now()` })
    .where(
      and(
        eq(inventoryDocumentTable.id, documentId),
        eq(inventoryDocumentTable.workspaceId, workspaceId),
      ),
    );
}
