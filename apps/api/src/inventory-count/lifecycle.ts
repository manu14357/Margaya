import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  requestRecordApproval,
  requiredApprovalsFor,
} from "../approval-policy/service";
import db from "../database";
import {
  inventoryCountLineTable,
  inventoryCountTable,
  recordTaskLinkTable,
  taskApprovalRequestTable,
  taskTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { type Executor, loadStockSettings } from "../inventory/catalog";
import { isInventoryAppOn, recordEvent } from "../inventory/platform";
import {
  COUNT_APPROVAL_TYPE,
  INVENTORY_CHANGED_EVENT,
  STOCK_COUNT_RECORD_TYPE,
} from "../inventory/types";
import { jsonError } from "../item-method/errors";
import { createTaskFromRecord } from "../record-link/service";
import cancelApproval from "../task-approval/controllers/cancel-approval";
import {
  acknowledgementChanges,
  assertPreflight,
  assertTransition,
  type PostingProblem,
  type Transaction,
} from "../utils/posting";
import { lockCount } from "./counts";
import { checkPosting, runPosting } from "./post";
import { type CountRow, loadCount } from "./queries";
import { lockSiteForCounts, overlappingCounts, readSnapshot } from "./scope";
import {
  APPROVAL_PROJECT_REQUIRED_CODE,
  COUNT_CANCELLED_EVENT,
  type CountEvent,
  countMachine,
  MAX_COUNT_LINES,
} from "./types";

// The life of a count: freeze, confirm, reopen, approval, post, cancel.
// Every move runs under the count's row lock, so two people pressing at once
// never both win.

const announce = (workspaceId: string) =>
  publishEvent(INVENTORY_CHANGED_EVENT, { workspaceId });

async function history(
  tx: Transaction,
  count: Pick<CountRow, "id" | "workspaceId">,
  action: string,
  actorId: string | null,
  changes: Record<string, unknown> = {},
) {
  await recordEvent(tx, {
    workspaceId: count.workspaceId,
    recordType: STOCK_COUNT_RECORD_TYPE,
    recordId: count.id,
    action,
    actorId,
    changes,
  });
}

type CountRef = { workspaceId: string; countId: string; userId: string };

const ROWS = 1_000;

/** Freezes what the books hold in the scope and opens the count. */
export async function startCount(input: CountRef) {
  await db.transaction(async (tx) => {
    const count = await lockCount(tx, input.workspaceId, input.countId);
    const status = assertTransition(countMachine, count.status, "start");
    await lockSiteForCounts(tx, count.siteId);
    const rows = await readSnapshot(
      tx,
      count.workspaceId,
      count.siteId,
      count.scope,
      MAX_COUNT_LINES + 1,
    );
    const problems: PostingProblem[] = [];
    if (rows.length > MAX_COUNT_LINES) {
      problems.push({
        code: "count_too_large",
        severity: "block",
        message: `A count covers at most ${MAX_COUNT_LINES} places and lots. Choose fewer bins or items and count the rest separately.`,
        values: { max: MAX_COUNT_LINES },
      });
    } else {
      const other = await overlappingCounts(tx, {
        siteId: count.siteId,
        countId: count.id,
        places: rows,
      });
      if (other.numbers.length > 0) {
        problems.push({
          code: "count_overlap",
          severity: "block",
          message: `${other.places} of these places are on another open count (${other.numbers.join(", ")}). Post or cancel it first.`,
          values: {
            places: other.places,
            counts: other.numbers.join(", "),
          },
        });
      }
    }
    assertPreflight(problems);
    for (let at = 0; at < rows.length; at += ROWS) {
      await tx.insert(inventoryCountLineTable).values(
        rows.slice(at, at + ROWS).map((row) => ({
          workspaceId: count.workspaceId,
          countId: count.id,
          itemId: row.itemId,
          binId: row.binId,
          binKey: row.binKey,
          lotId: row.lotId,
          lotKey: row.lotId ?? "",
          systemQuantity: row.onHand,
        })),
      );
    }
    await tx
      .update(inventoryCountTable)
      // The database's clock, as on the ledger rows it is compared with.
      .set({ status, snapshotAt: sql`now()` })
      .where(eq(inventoryCountTable.id, count.id));
    await history(tx, count, "started", input.userId, { lines: rows.length });
  });
  await announce(input.workspaceId);
}

/** Results are in: locks them for review. Places without one are a warning. */
export async function confirmCount(
  input: CountRef & { acknowledgedWarnings?: readonly string[] },
) {
  await db.transaction(async (tx) => {
    const count = await lockCount(tx, input.workspaceId, input.countId);
    const status = assertTransition(countMachine, count.status, "confirm");
    const [totals] = await tx
      .select({
        lines: sql<number>`count(*)::int`,
        counted: sql<number>`count(${inventoryCountLineTable.countedQuantity})::int`,
      })
      .from(inventoryCountLineTable)
      .where(eq(inventoryCountLineTable.countId, count.id));
    const lines = totals?.lines ?? 0;
    const counted = totals?.counted ?? 0;
    const problems: PostingProblem[] = [];
    if (counted === 0) {
      problems.push({
        code: "nothing_counted",
        severity: "block",
        message: "Nothing is counted yet.",
      });
    } else if (counted < lines) {
      problems.push({
        code: "uncounted_lines",
        severity: "warn",
        message: `${lines - counted} places have no result. Their stock stays as it is.`,
        values: { count: lines - counted },
      });
    }
    const { acknowledged } = assertPreflight(
      problems,
      input.acknowledgedWarnings,
    );
    await tx
      .update(inventoryCountTable)
      .set({ status, confirmedBy: input.userId, confirmedAt: new Date() })
      .where(eq(inventoryCountTable.id, count.id));
    await history(tx, count, "confirmed", input.userId, {
      lines,
      counted,
      ...(acknowledged.length > 0 ? acknowledgementChanges(acknowledged) : {}),
    });
  });
  await announce(input.workspaceId);
}

/** Ends the count's pending approval request, if it has one. */
async function withdrawApproval(requestId: string | null, userId: string) {
  if (!requestId) return;
  const [request] = await db
    .select({
      taskId: taskApprovalRequestTable.taskId,
      status: taskApprovalRequestTable.status,
    })
    .from(taskApprovalRequestTable)
    .where(eq(taskApprovalRequestTable.id, requestId))
    .limit(1);
  if (request?.status !== "pending") return;
  try {
    await cancelApproval({
      taskId: request.taskId,
      requestId,
      userId,
      // The count's own move was allowed; its approval ends with it.
      canManage: async () => true,
    });
  } catch (error) {
    console.warn(
      "Stock count: the approval request was not withdrawn",
      error instanceof Error ? error.message : error,
    );
  }
}

/** Back to counting; the lines named lose their result and are counted again. */
export async function reopenCount(
  input: CountRef & { recountLineIds?: readonly string[] },
) {
  const requestId = await db.transaction(async (tx) => {
    const count = await lockCount(tx, input.workspaceId, input.countId);
    const status = assertTransition(countMachine, count.status, "reopen");
    const recount = [...new Set(input.recountLineIds ?? [])];
    let cleared = 0;
    for (let at = 0; at < recount.length; at += ROWS) {
      const rows = await tx
        .update(inventoryCountLineTable)
        .set({
          countedQuantity: null,
          expectedQuantity: null,
          countedBy: null,
          countedAt: null,
        })
        .where(
          and(
            eq(inventoryCountLineTable.countId, count.id),
            inArray(inventoryCountLineTable.id, recount.slice(at, at + ROWS)),
          ),
        )
        .returning({ id: inventoryCountLineTable.id });
      cleared += rows.length;
    }
    await tx
      .update(inventoryCountTable)
      .set({
        status,
        confirmedBy: null,
        confirmedAt: null,
        approvalRequestId: null,
      })
      .where(eq(inventoryCountTable.id, count.id));
    await history(tx, count, "reopened", input.userId, { recount: cleared });
    return count.approvalRequestId;
  });
  await withdrawApproval(requestId, input.userId);
  await announce(input.workspaceId);
}

export async function cancelCount(input: CountRef) {
  const count = await db.transaction(async (tx) => {
    const row = await lockCount(tx, input.workspaceId, input.countId);
    const status = assertTransition(countMachine, row.status, "cancel");
    await tx
      .update(inventoryCountTable)
      .set({ status })
      .where(eq(inventoryCountTable.id, row.id));
    await history(tx, row, "cancelled", input.userId);
    return row;
  });
  await withdrawApproval(count.approvalRequestId, input.userId);
  const event: CountEvent = {
    workspaceId: count.workspaceId,
    countId: count.id,
    number: count.number,
    siteId: count.siteId,
    userId: input.userId,
  };
  await publishEvent(COUNT_CANCELLED_EVENT, event);
  await announce(input.workspaceId);
}

async function isApproved(executor: Executor, count: CountRow) {
  if (!count.approvalRequestId) return false;
  const [request] = await executor
    .select({ status: taskApprovalRequestTable.status })
    .from(taskApprovalRequestTable)
    .where(eq(taskApprovalRequestTable.id, count.approvalRequestId))
    .limit(1);
  return request?.status === "approved";
}

const APPROVAL_CHANGED =
  "An approval policy for stock counts was added just now. Post again to ask for approval.";

/** The task an earlier approval of this count ran on, to ask there again. */
async function approvalTask(count: CountRow, projectId: string) {
  const [task] = await db
    .select({ id: taskTable.id })
    .from(recordTaskLinkTable)
    .innerJoin(taskTable, eq(taskTable.id, recordTaskLinkTable.taskId))
    .where(
      and(
        eq(recordTaskLinkTable.workspaceId, count.workspaceId),
        eq(recordTaskLinkTable.recordType, STOCK_COUNT_RECORD_TYPE),
        eq(recordTaskLinkTable.recordId, count.id),
        eq(recordTaskLinkTable.role, "created_from"),
        eq(taskTable.projectId, projectId),
        isNull(taskTable.deletedAt),
      ),
    )
    .orderBy(desc(taskTable.createdAt))
    .limit(1);
  return task?.id ?? null;
}

async function askApproval(count: CountRow, userId: string) {
  const { approvalProjectId } = await loadStockSettings(db, count.workspaceId);
  if (!approvalProjectId) {
    throw jsonError(422, {
      code: APPROVAL_PROJECT_REQUIRED_CODE,
      message:
        "An approval policy covers stock counts, but no project is set for its approvals. Choose one in the Inventory settings.",
    });
  }
  const title = `Approve stock count ${count.number}`;
  const taskId =
    (await approvalTask(count, approvalProjectId)) ??
    (
      await createTaskFromRecord({
        workspaceId: count.workspaceId,
        recordType: STOCK_COUNT_RECORD_TYPE,
        recordId: count.id,
        projectId: approvalProjectId,
        userId,
        title,
      })
    ).id;
  const approval = await requestRecordApproval({
    workspaceId: count.workspaceId,
    recordType: COUNT_APPROVAL_TYPE,
    recordId: count.id,
    taskId,
    requestedBy: userId,
    reason: title,
  });
  if (!approval.required) return;
  try {
    await db.transaction(async (tx) => {
      const row = await lockCount(tx, count.workspaceId, count.id);
      if (row.status !== "confirmed") {
        assertTransition(countMachine, row.status, "post");
      }
      await tx
        .update(inventoryCountTable)
        .set({ status: "in_approval", approvalRequestId: approval.requestId })
        .where(eq(inventoryCountTable.id, row.id));
      await history(tx, row, "approval_requested", userId);
    });
  } catch (error) {
    // The count moved on meanwhile: its request goes with it.
    await withdrawApproval(approval.requestId, userId);
    throw error;
  }
}

/**
 * Posts a confirmed count, or asks for the approval a policy wants first. A
 * count without differences changes no stock, so it needs no approval.
 */
export async function postCount(
  input: CountRef & {
    postingDate?: string;
    acknowledgedWarnings?: readonly string[];
    idempotencyKey?: string;
  },
) {
  const needsApproval = async (executor: Executor, count: CountRow) =>
    (await requiredApprovalsFor(executor, {
      workspaceId: count.workspaceId,
      recordType: COUNT_APPROVAL_TYPE,
    })) !== null && !(await isApproved(executor, count));

  const count = await loadCount(db, input.workspaceId, input.countId);
  if (count.status === "confirmed" && (await needsApproval(db, count))) {
    const { changes, problems } = await checkPosting(db, count);
    if (changes > 0) {
      // Nobody is asked to approve what can't be posted.
      assertPreflight(problems, input.acknowledgedWarnings);
      await askApproval(count, input.userId);
      await announce(input.workspaceId);
      return;
    }
  }
  await runPosting(input, async ({ tx }, locked) => {
    if (!(await needsApproval(tx, locked))) return;
    const { changes } = await checkPosting(tx, locked);
    if (changes > 0)
      throw new HTTPException(409, { message: APPROVAL_CHANGED });
  });
}

/**
 * The approval request of a count ended. Approved: the count is posted in
 * the name of whoever asked. When it can't be (stock moved, a bin was turned
 * off), it waits, approved, for someone to post it by hand. Any other answer
 * puts it back for review.
 */
export async function onApprovalResolved(data: {
  requestId?: string;
  userId?: string;
  outcome?: string;
}) {
  const { requestId } = data;
  if (!requestId || !data.outcome || data.outcome === "pending") return;
  const [found] = await db
    .select({
      id: inventoryCountTable.id,
      workspaceId: inventoryCountTable.workspaceId,
      requestedBy: taskApprovalRequestTable.requestedBy,
    })
    .from(inventoryCountTable)
    .innerJoin(
      taskApprovalRequestTable,
      eq(taskApprovalRequestTable.id, inventoryCountTable.approvalRequestId),
    )
    .where(eq(inventoryCountTable.approvalRequestId, requestId))
    .limit(1);
  if (!found) return;
  const approved = data.outcome === "approved";
  const moved = await db.transaction(async (tx) => {
    const count = await lockCount(tx, found.workspaceId, found.id);
    if (count.status !== "in_approval") return false;
    if (count.approvalRequestId !== requestId) return false;
    await tx
      .update(inventoryCountTable)
      .set({
        status: "confirmed",
        approvalRequestId: approved ? requestId : null,
      })
      .where(eq(inventoryCountTable.id, count.id));
    await history(
      tx,
      count,
      approved ? "approved" : "approval_declined",
      data.userId ?? null,
      { outcome: data.outcome },
    );
    return true;
  });
  if (!moved) return;
  if (approved && (await isInventoryAppOn(found.workspaceId))) {
    try {
      await runPosting(
        {
          workspaceId: found.workspaceId,
          countId: found.id,
          userId: found.requestedBy,
        },
        async () => {},
      );
    } catch (error) {
      if (!(error instanceof HTTPException) || error.status >= 500) throw error;
      console.warn(
        "Stock count: approved, but not posted on its own:",
        error.message,
      );
    }
  }
  await announce(found.workspaceId);
}
