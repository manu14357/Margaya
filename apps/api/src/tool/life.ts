import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  taskTable,
  toolCheckoutTable,
  toolLifeEntryTable,
  toolTable,
  userTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { MAINTENANCE_APP_KEY } from "../maintenance/types";
import { notifySystem } from "../notification/system";
import { memberIdsWith } from "../utils/member-ids-with";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { lifeDueAt, lifeState } from "./rules";
import type { ToolRow } from "./service";
import {
  MAX_LIFE_ENTRIES,
  MAX_TOOL_LIFE,
  TOOL_EVENTS,
  TOOL_LIFE_DUE_NOTICE,
  TOOL_NOT_FOUND,
} from "./types";

// Tool life: how many uses (cycles, pieces) a tool has had since it was new
// or last reground, against an optional limit. Uses are counted by hand, and
// from the pieces an operation reports when the tool is out to its work
// order and named on the operation. At 90 % of the limit the people who
// manage tools (and the member who has it) get one notice; at the limit it
// can't be handed out until it is reset, or allowed past with a reason.

type Caller = { workspaceId: string; userId: string };
type Executor = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** The life part of a tool's answer. */
export function lifeOf(tool: ToolRow) {
  const overridden = tool.lifeOverrideAt !== null;
  return {
    limit: tool.lifeLimit,
    used: tool.lifeUsed,
    remaining:
      tool.lifeLimit === null
        ? null
        : Math.max(0, tool.lifeLimit - tool.lifeUsed),
    dueAt: tool.lifeLimit === null ? null : lifeDueAt(tool.lifeLimit),
    state: lifeState({
      limit: tool.lifeLimit,
      used: tool.lifeUsed,
      overridden,
    }),
    override: overridden
      ? { reason: tool.lifeOverrideReason ?? "", at: tool.lifeOverrideAt }
      : null,
  };
}

/** The tool's life log, newest first, with who wrote each entry. */
export async function lifeLog(toolId: string, hidden: readonly string[]) {
  const rows = await db
    .select({
      entry: toolLifeEntryTable,
      by: userTable.name,
      orderNumber: workOrderTable.number,
      orderProjectId: taskTable.projectId,
    })
    .from(toolLifeEntryTable)
    .leftJoin(userTable, eq(userTable.id, toolLifeEntryTable.createdBy))
    .leftJoin(
      workOrderTable,
      eq(workOrderTable.id, toolLifeEntryTable.workOrderId),
    )
    .leftJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .where(eq(toolLifeEntryTable.toolId, toolId))
    .orderBy(desc(toolLifeEntryTable.createdAt), desc(toolLifeEntryTable.id))
    .limit(MAX_LIFE_ENTRIES);
  return rows.map(({ entry, by, orderNumber, orderProjectId }) => {
    // A work order in a project the caller can't see stays unnamed.
    const visible =
      entry.workOrderId &&
      orderNumber &&
      !(orderProjectId && hidden.includes(orderProjectId));
    return {
      id: entry.id,
      kind: entry.kind,
      quantity: entry.quantity,
      usedAfter: entry.usedAfter,
      workOrder: visible
        ? { id: entry.workOrderId as string, number: orderNumber }
        : null,
      note: entry.note,
      by: entry.createdBy && by ? { id: entry.createdBy, name: by } : null,
      createdAt: entry.createdAt,
    };
  });
}

async function lockTool(tx: Executor, id: string) {
  const [row] = await tx
    .select()
    .from(toolTable)
    .where(eq(toolTable.id, id))
    .for("update");
  if (!row) throw new HTTPException(404, { message: TOOL_NOT_FOUND });
  return row;
}

/** Adds uses under the tool's lock; the count never drops below zero. */
async function addUses(
  tx: Executor,
  tool: ToolRow,
  input: {
    quantity: number;
    userId: string | null;
    note?: string | null;
    workOrderId?: string | null;
    operationId?: string | null;
  },
) {
  const used = Math.min(
    MAX_TOOL_LIFE,
    Math.max(0, tool.lifeUsed + input.quantity),
  );
  const [row] = await tx
    .update(toolTable)
    .set({ lifeUsed: used })
    .where(eq(toolTable.id, tool.id))
    .returning();
  await tx.insert(toolLifeEntryTable).values({
    workspaceId: tool.workspaceId,
    toolId: tool.id,
    kind: "use",
    quantity: input.quantity,
    usedAfter: used,
    workOrderId: input.workOrderId ?? null,
    operationId: input.operationId ?? null,
    note: input.note ?? null,
    createdBy: input.userId,
  });
  return row as ToolRow;
}

/**
 * Uses counted by hand (a negative number corrects a miscount). Bringing a
 * tool back under its limit lets it go out again, as a reset does, so that
 * correction takes the right to manage tools.
 */
export async function recordToolUses(
  caller: Caller,
  tool: ToolRow,
  input: { quantity: number; note?: string | null },
  mayManage: boolean,
) {
  if (!Number.isInteger(input.quantity) || input.quantity === 0) {
    throw new HTTPException(400, { message: "Count at least one use" });
  }
  const updated = await db.transaction(async (tx) => {
    const locked = await lockTool(tx, tool.id);
    const counted = await addUses(tx, locked, {
      quantity: input.quantity,
      userId: caller.userId,
      note: input.note,
    });
    if (
      !mayManage &&
      lifeOf(locked).state === "spent" &&
      lifeOf(counted).state !== "spent"
    ) {
      throw new HTTPException(403, {
        message:
          "This tool has reached its life limit. Only someone who manages tools can count it back below the limit.",
      });
    }
    return counted;
  });
  await afterCount(caller.workspaceId, updated, caller.userId);
  return updated;
}

/** Reground or replaced: the count starts again, the override ends. */
export async function resetToolLife(
  caller: Caller,
  tool: ToolRow,
  input: { note?: string | null },
) {
  const { before, updated } = await db.transaction(async (tx) => {
    const locked = await lockTool(tx, tool.id);
    const [row] = await tx
      .update(toolTable)
      .set({
        lifeUsed: 0,
        lifeNoticedAt: null,
        lifeOverrideReason: null,
        lifeOverrideBy: null,
        lifeOverrideAt: null,
      })
      .where(eq(toolTable.id, tool.id))
      .returning();
    await tx.insert(toolLifeEntryTable).values({
      workspaceId: tool.workspaceId,
      toolId: tool.id,
      kind: "reset",
      quantity: locked.lifeUsed,
      usedAfter: 0,
      note: input.note ?? null,
      createdBy: caller.userId,
    });
    return { before: locked.lifeUsed, updated: row as ToolRow };
  });
  await publishEvent(TOOL_EVENTS.lifeReset, {
    workspaceId: caller.workspaceId,
    toolId: tool.id,
    number: tool.number,
    usedBefore: before,
    userId: caller.userId,
  });
  return updated;
}

/** Allows a tool at its limit to go out again until it is reset. */
export async function overrideToolLife(
  caller: Caller,
  tool: ToolRow,
  input: { reason: string },
) {
  const reason = input.reason.trim();
  if (!reason) throw new HTTPException(400, { message: "Say why" });
  const updated = await db.transaction(async (tx) => {
    const locked = await lockTool(tx, tool.id);
    if (
      lifeState({
        limit: locked.lifeLimit,
        used: locked.lifeUsed,
        overridden: locked.lifeOverrideAt !== null,
      }) !== "spent"
    ) {
      throw new HTTPException(409, {
        message: "Only a tool at its life limit is allowed past it",
      });
    }
    const now = new Date();
    const [row] = await tx
      .update(toolTable)
      .set({
        lifeOverrideReason: reason,
        lifeOverrideBy: caller.userId,
        lifeOverrideAt: now,
      })
      .where(eq(toolTable.id, tool.id))
      .returning();
    await tx.insert(toolLifeEntryTable).values({
      workspaceId: tool.workspaceId,
      toolId: tool.id,
      kind: "override",
      quantity: 0,
      usedAfter: locked.lifeUsed,
      note: reason,
      createdBy: caller.userId,
    });
    return row as ToolRow;
  });
  await publishEvent(TOOL_EVENTS.lifeOverridden, {
    workspaceId: caller.workspaceId,
    toolId: tool.id,
    number: tool.number,
    used: updated.lifeUsed,
    limit: updated.lifeLimit,
    userId: caller.userId,
  });
  return updated;
}

/**
 * Counts an operation's reported pieces on the tools named on it that are
 * out to its work order: one use per piece, good, scrap or rework alike; a
 * correction (negative) counts back.
 */
export async function countOperationUses(event: {
  workspaceId: string;
  workOrderId: string;
  operationId: string;
  quantity: string;
  userId: string | null;
}) {
  const pieces = Math.round(Number(event.quantity));
  if (!Number.isFinite(pieces) || pieces === 0) return 0;
  if (!(await isWorkspaceAppEnabled(event.workspaceId, MAINTENANCE_APP_KEY))) {
    return 0;
  }
  const [operation] = await db
    .select({ tools: workOrderOperationTable.tools })
    .from(workOrderOperationTable)
    .where(
      and(
        eq(workOrderOperationTable.id, event.operationId),
        eq(workOrderOperationTable.workOrderId, event.workOrderId),
        eq(workOrderOperationTable.workspaceId, event.workspaceId),
      ),
    )
    .limit(1);
  const itemIds = [
    ...new Set((operation?.tools ?? []).map((tool) => tool.itemId)),
  ];
  if (itemIds.length === 0) return 0;
  const out = await db
    .select({ id: toolTable.id })
    .from(toolCheckoutTable)
    .innerJoin(toolTable, eq(toolTable.id, toolCheckoutTable.toolId))
    .where(
      and(
        eq(toolCheckoutTable.workspaceId, event.workspaceId),
        eq(toolCheckoutTable.workOrderId, event.workOrderId),
        isNull(toolCheckoutTable.returnedAt),
        inArray(toolTable.itemId, itemIds),
      ),
    );
  for (const { id } of out) {
    const updated = await db.transaction(async (tx) =>
      addUses(tx, await lockTool(tx, id), {
        quantity: pieces,
        userId: event.userId,
        workOrderId: event.workOrderId,
        operationId: event.operationId,
      }),
    );
    await afterCount(event.workspaceId, updated, event.userId);
  }
  return out.length;
}

/** After a count: tell open screens, and send the due notice once. */
async function afterCount(
  workspaceId: string,
  tool: ToolRow,
  userId: string | null,
) {
  await publishEvent(TOOL_EVENTS.lifeCounted, {
    workspaceId,
    toolId: tool.id,
    number: tool.number,
    used: tool.lifeUsed,
    userId,
  });
  if (tool.lifeLimit === null || tool.lifeUsed < lifeDueAt(tool.lifeLimit)) {
    return;
  }
  // One notice per life: claimed by a conditional update, so two counts at
  // once never both send it.
  const [claimed] = await db
    .update(toolTable)
    .set({ lifeNoticedAt: new Date() })
    .where(and(eq(toolTable.id, tool.id), isNull(toolTable.lifeNoticedAt)))
    .returning({ id: toolTable.id });
  if (!claimed) return;
  const managers = await memberIdsWith(workspaceId, { tool: ["update"] });
  const readers = await memberIdsWith(workspaceId, { tool: ["read"] });
  const [open] = await db
    .select({ userId: toolCheckoutTable.userId })
    .from(toolCheckoutTable)
    .where(
      and(
        eq(toolCheckoutTable.toolId, tool.id),
        isNull(toolCheckoutTable.returnedAt),
      ),
    )
    .limit(1);
  const recipients = new Set(managers);
  if (open?.userId && readers.includes(open.userId)) {
    recipients.add(open.userId);
  }
  const spent = tool.lifeUsed >= tool.lifeLimit;
  for (const recipient of recipients) {
    await notifySystem({
      userId: recipient,
      type: TOOL_LIFE_DUE_NOTICE,
      // English fallbacks for email and digests; the web renders the type.
      title: `Tool life due: ${tool.number} ${tool.name}`,
      content: spent
        ? `It reached its limit of ${tool.lifeLimit} uses. Regrind or replace it.`
        : `It has ${tool.lifeLimit - tool.lifeUsed} of ${tool.lifeLimit} uses left. Plan to regrind or replace it.`,
      eventData: {
        workspaceId,
        toolId: tool.id,
        toolNumber: tool.number,
        toolName: tool.name,
        used: tool.lifeUsed,
        limit: tool.lifeLimit,
      },
      resourceId: workspaceId,
      resourceType: "workspace",
      actorId: null,
    });
  }
}
