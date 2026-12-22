import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  contractorTable,
  gaugeTable,
  itemTable,
  registerItemTable,
  siteTable,
  taskTable,
  toolCheckoutTable,
  toolTable,
  userTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { assertSite, bad, isUniqueViolation } from "../maintenance/refs";
import { takeNextNumber } from "../numbering/service";
import { notHiddenProject } from "../project/visibility";
import { gaugeStatus } from "../quality/rules";
import { gaugeClock } from "../quality/settings";
import type { GaugeStatus } from "../quality/types";
import { escapeLikePattern } from "../search/like-pattern";
import { filterAssignableUsers } from "../utils/assert-assignable-user";
import { lifeLog, lifeOf } from "./life";
import { checkOutRefusal, lifeDueAt, lifeState, toolState } from "./rules";
import {
  MAX_HISTORY,
  MAX_TOOLS_LISTED,
  TOOL_EVENTS,
  TOOL_NOT_FOUND,
  TOOL_SEQUENCE,
  type ToolHolderKind,
  type ToolState,
  type ToolStatus,
} from "./types";

// The tool crib's reads and writes. Every route, API key and MCP call goes
// through these functions. A tool is handed out under a row lock on the
// tool, and the partial unique index on open hand-outs backs it up, so two
// people can never both take it.

type Caller = { workspaceId: string; userId: string };

export type ToolRow = typeof toolTable.$inferSelect;

/** The route resolver's load: the tool and its workspace. */
export async function loadTool(id: string): Promise<ToolRow | null> {
  const [row] = await db
    .select()
    .from(toolTable)
    .where(eq(toolTable.id, id))
    .limit(1);
  return row ?? null;
}

// --- shaping ---------------------------------------------------------------

type CheckoutRow = typeof toolCheckoutTable.$inferSelect;

/** Hand-outs with their people and holders put into names. */
async function shapeCheckouts(
  rows: readonly CheckoutRow[],
  hidden: readonly string[],
  now: Date,
) {
  const userIds = [
    ...new Set(
      rows.flatMap((row) =>
        [row.userId, row.checkedOutBy, row.returnedBy].filter(
          (id): id is string => Boolean(id),
        ),
      ),
    ),
  ];
  const contractorIds = [
    ...new Set(
      rows.flatMap((row) => (row.contractorId ? [row.contractorId] : [])),
    ),
  ];
  const orderIds = [
    ...new Set(
      rows.flatMap((row) => (row.workOrderId ? [row.workOrderId] : [])),
    ),
  ];
  const [users, contractors, orders] = await Promise.all([
    userIds.length
      ? db
          .select({ id: userTable.id, name: userTable.name })
          .from(userTable)
          .where(inArray(userTable.id, userIds))
      : [],
    contractorIds.length
      ? db
          .select({ id: contractorTable.id, name: contractorTable.name })
          .from(contractorTable)
          .where(inArray(contractorTable.id, contractorIds))
      : [],
    orderIds.length
      ? db
          .select({
            id: workOrderTable.id,
            number: workOrderTable.number,
            projectId: taskTable.projectId,
          })
          .from(workOrderTable)
          .leftJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
          .where(inArray(workOrderTable.id, orderIds))
      : [],
  ]);
  const userName = new Map(users.map((row) => [row.id, row.name]));
  const contractorName = new Map(contractors.map((row) => [row.id, row.name]));
  const order = new Map(orders.map((row) => [row.id, row]));
  const person = (id: string | null) =>
    id ? { id, name: userName.get(id) ?? "" } : null;

  return rows.map((row) => {
    let holder: {
      kind: ToolHolderKind;
      id: string | null;
      name: string | null;
    };
    if (row.workOrderId) {
      const found = row.workOrderId ? order.get(row.workOrderId) : undefined;
      const visible =
        found && !(found.projectId && hidden.includes(found.projectId));
      holder = {
        kind: "work_order",
        id: visible ? found.id : null,
        name: visible ? found.number : null,
      };
    } else if (row.contractorId) {
      holder = {
        kind: "contractor",
        id: row.contractorId,
        name: contractorName.get(row.contractorId) ?? null,
      };
    } else {
      holder = {
        kind: "member",
        id: row.userId,
        name: row.userId ? (userName.get(row.userId) ?? null) : null,
      };
    }
    return {
      id: row.id,
      holder,
      checkedOutAt: row.checkedOutAt,
      checkedOutBy: person(row.checkedOutBy),
      dueBackAt: row.dueBackAt,
      note: row.note,
      returnedAt: row.returnedAt,
      returnedBy: person(row.returnedBy),
      returnNote: row.returnNote,
      overdue: toolState(row, now) === "overdue",
    };
  });
}

const toolColumns = {
  tool: toolTable,
  itemNumber: itemTable.number,
  itemName: itemTable.name,
  gaugeNumber: gaugeTable.number,
  gaugeName: registerItemTable.name,
  gaugeRegisterStatus: registerItemTable.status,
  gaugeLastResult: gaugeTable.lastResult,
  gaugeLastCalibratedAt: gaugeTable.lastCalibratedAt,
  gaugeNextDue: gaugeTable.nextCalibrationDue,
  siteName: siteTable.name,
};

function selectTools(where: SQL | undefined) {
  return db
    .select(toolColumns)
    .from(toolTable)
    .leftJoin(itemTable, eq(itemTable.id, toolTable.itemId))
    .leftJoin(gaugeTable, eq(gaugeTable.registerItemId, toolTable.gaugeId))
    .leftJoin(
      registerItemTable,
      eq(registerItemTable.id, gaugeTable.registerItemId),
    )
    .leftJoin(siteTable, eq(siteTable.id, toolTable.siteId))
    .where(where);
}

type SelectedTool = Awaited<ReturnType<typeof selectTools>>[number];

function gaugeOf(
  row: SelectedTool,
  clock: Awaited<ReturnType<typeof gaugeClock>>,
  now: Date,
) {
  if (!row.tool.gaugeId || !row.gaugeNumber) return null;
  const status: GaugeStatus = gaugeStatus(
    {
      lastResult: row.gaugeLastResult,
      lastCalibratedAt: row.gaugeLastCalibratedAt,
      nextCalibrationDue: row.gaugeNextDue,
    },
    now,
    clock,
  );
  return {
    id: row.tool.gaugeId,
    number: row.gaugeNumber,
    name: row.gaugeName ?? "",
    status,
    nextCalibrationDue: row.gaugeNextDue,
    retired: row.gaugeRegisterStatus === "retired",
  };
}

async function shapeTools(
  workspaceId: string,
  rows: readonly SelectedTool[],
  hidden: readonly string[],
  now: Date,
) {
  if (rows.length === 0) return [];
  const clock = await gaugeClock(workspaceId);
  const open = await db
    .select()
    .from(toolCheckoutTable)
    .where(
      and(
        inArray(
          toolCheckoutTable.toolId,
          rows.map((row) => row.tool.id),
        ),
        isNull(toolCheckoutTable.returnedAt),
      ),
    );
  const shaped = await shapeCheckouts(open, hidden, now);
  const byTool = new Map(open.map((row, index) => [row.toolId, shaped[index]]));
  return rows.map((row) => {
    const checkout = byTool.get(row.tool.id) ?? null;
    const raw = open.find((item) => item.toolId === row.tool.id) ?? null;
    const gauge = gaugeOf(row, clock, now);
    return {
      id: row.tool.id,
      workspaceId: row.tool.workspaceId,
      number: row.tool.number,
      name: row.tool.name,
      serialNumber: row.tool.serialNumber,
      item:
        row.tool.itemId && row.itemNumber
          ? {
              id: row.tool.itemId,
              number: row.itemNumber,
              name: row.itemName ?? "",
            }
          : null,
      gauge: gauge
        ? {
            id: gauge.id,
            number: gauge.number,
            name: gauge.name,
            status: gauge.status,
            nextCalibrationDue: gauge.nextCalibrationDue,
          }
        : null,
      site:
        row.tool.siteId && row.siteName
          ? { id: row.tool.siteId, name: row.siteName }
          : null,
      location: row.tool.location,
      status: row.tool.status,
      notes: row.tool.notes,
      state: toolState(raw, now),
      checkout,
      life: lifeOf(row.tool),
      createdAt: row.tool.createdAt,
      updatedAt: row.tool.updatedAt,
    };
  });
}

// --- reads -----------------------------------------------------------------

const openCheckoutSql = (extra?: SQL) =>
  sql`exists (select 1 from ${toolCheckoutTable}
    where ${toolCheckoutTable.toolId} = ${toolTable.id}
      and ${toolCheckoutTable.returnedAt} is null
      ${extra ? sql`and ${extra}` : sql``})`;

export async function listTools(
  workspaceId: string,
  query: {
    q?: string;
    status?: ToolStatus | "all";
    state?: ToolState;
    holderUserId?: string;
  },
  hidden: readonly string[],
  now = new Date(),
) {
  const status = query.status ?? "active";
  const pattern = query.q ? `%${escapeLikePattern(query.q)}%` : null;
  const at = sql.param(now, toolCheckoutTable.dueBackAt);
  let stateSql: SQL | undefined;
  if (query.state === "in") stateSql = sql`not ${openCheckoutSql()}`;
  if (query.state === "out") stateSql = openCheckoutSql();
  if (query.state === "overdue") {
    stateSql = openCheckoutSql(
      sql`${toolCheckoutTable.dueBackAt} is not null and ${toolCheckoutTable.dueBackAt} < ${at}`,
    );
  }
  const where = and(
    eq(toolTable.workspaceId, workspaceId),
    status === "all" ? undefined : eq(toolTable.status, status),
    pattern
      ? or(
          ilike(toolTable.name, pattern),
          ilike(toolTable.number, pattern),
          ilike(toolTable.serialNumber, pattern),
        )
      : undefined,
    stateSql,
    query.holderUserId
      ? openCheckoutSql(
          sql`${toolCheckoutTable.userId} = ${query.holderUserId}`,
        )
      : undefined,
  );
  const rows = await selectTools(where)
    .orderBy(asc(sql`lower(${toolTable.name})`), asc(toolTable.number))
    .limit(MAX_TOOLS_LISTED + 1);
  const items = await shapeTools(
    workspaceId,
    rows.slice(0, MAX_TOOLS_LISTED),
    hidden,
    now,
  );
  return { items, truncated: rows.length > MAX_TOOLS_LISTED };
}

/** "Who has it": every tool out now, the longest overdue first. */
export async function listToolsOut(
  workspaceId: string,
  hidden: readonly string[],
  now = new Date(),
) {
  const { items, truncated } = await listTools(
    workspaceId,
    { status: "all", state: "out" },
    hidden,
    now,
  );
  const due = (item: (typeof items)[number]) =>
    item.checkout?.dueBackAt?.getTime() ?? Number.POSITIVE_INFINITY;
  return {
    items: [...items].sort((a, b) => due(a) - due(b)),
    truncated,
  };
}

export async function toolDetail(
  tool: ToolRow,
  hidden: readonly string[],
  now = new Date(),
) {
  const [row] = await selectTools(eq(toolTable.id, tool.id)).limit(1);
  if (!row) throw new HTTPException(404, { message: TOOL_NOT_FOUND });
  const [shaped] = await shapeTools(tool.workspaceId, [row], hidden, now);
  const history = await db
    .select()
    .from(toolCheckoutTable)
    .where(eq(toolCheckoutTable.toolId, tool.id))
    .orderBy(desc(toolCheckoutTable.checkedOutAt))
    .limit(MAX_HISTORY);
  return {
    ...(shaped as NonNullable<typeof shaped>),
    history: await shapeCheckouts(history, hidden, now),
    lifeLog: await lifeLog(tool.id, hidden),
  };
}

// --- writes ----------------------------------------------------------------

type ToolInput = {
  name?: string;
  serialNumber?: string | null;
  itemId?: string | null;
  gaugeId?: string | null;
  siteId?: string | null;
  location?: string | null;
  notes?: string | null;
  status?: ToolStatus;
  lifeLimit?: number | null;
};

async function checkRefs(workspaceId: string, input: ToolInput) {
  if (input.itemId) {
    const [item] = await db
      .select({ kind: itemTable.kind })
      .from(itemTable)
      .where(
        and(
          eq(itemTable.id, input.itemId),
          eq(itemTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!item) bad("Item not found in this workspace");
    if (item.kind !== "tool") bad("Pick an item of kind tool");
  }
  if (input.gaugeId) {
    const [gauge] = await db
      .select({ id: gaugeTable.registerItemId })
      .from(gaugeTable)
      .where(
        and(
          eq(gaugeTable.registerItemId, input.gaugeId),
          eq(gaugeTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!gauge) bad("Gauge not found in this workspace");
  }
  if (input.siteId) await assertSite(workspaceId, input.siteId);
}

const duplicateSerial = () =>
  new HTTPException(409, {
    message: "Another tool already has this serial number",
  });

export async function createTool(
  caller: Caller,
  input: ToolInput & { name: string },
) {
  await checkRefs(caller.workspaceId, input);
  let created: ToolRow;
  try {
    created = await db.transaction(async (tx) => {
      const number = await takeNextNumber(tx, {
        workspaceId: caller.workspaceId,
        sequenceKey: TOOL_SEQUENCE,
      });
      const [row] = await tx
        .insert(toolTable)
        .values({
          workspaceId: caller.workspaceId,
          number,
          name: input.name,
          serialNumber: input.serialNumber ?? null,
          itemId: input.itemId ?? null,
          gaugeId: input.gaugeId ?? null,
          siteId: input.siteId ?? null,
          location: input.location ?? null,
          notes: input.notes ?? null,
          lifeLimit: input.lifeLimit ?? null,
          createdBy: caller.userId,
        })
        .returning();
      return row as ToolRow;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicateSerial();
    throw error;
  }
  await publishEvent(TOOL_EVENTS.created, {
    workspaceId: caller.workspaceId,
    toolId: created.id,
    number: created.number,
    userId: caller.userId,
  });
  return created;
}

const EDITABLE = [
  "name",
  "serialNumber",
  "itemId",
  "gaugeId",
  "siteId",
  "location",
  "notes",
  "lifeLimit",
] as const;

export async function updateTool(
  caller: Caller,
  tool: ToolRow,
  input: ToolInput,
) {
  await checkRefs(caller.workspaceId, input);
  const changed = EDITABLE.filter(
    (field) =>
      input[field] !== undefined && (input[field] ?? null) !== tool[field],
  );
  const statusChanged =
    input.status !== undefined && input.status !== tool.status;
  if (changed.length === 0 && !statusChanged) return tool;
  let updated: ToolRow;
  try {
    updated = await db.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(toolTable)
        .where(eq(toolTable.id, tool.id))
        .for("update");
      if (!locked) throw new HTTPException(404, { message: TOOL_NOT_FOUND });
      // A tool that is out comes back first: lost or retired can't be out.
      if (statusChanged && input.status !== "active") {
        const [open] = await tx
          .select({ id: toolCheckoutTable.id })
          .from(toolCheckoutTable)
          .where(
            and(
              eq(toolCheckoutTable.toolId, tool.id),
              isNull(toolCheckoutTable.returnedAt),
            ),
          )
          .limit(1);
        if (open) {
          throw new HTTPException(409, {
            message:
              "This tool is out. Check it in before you change its status.",
          });
        }
      }
      const patch: Partial<ToolRow> = {};
      for (const field of changed) {
        (patch as Record<string, unknown>)[field] = input[field] ?? null;
      }
      if (statusChanged) patch.status = input.status;
      // A new limit the count is below again: a fresh due notice later.
      if (changed.includes("lifeLimit")) {
        const limit = input.lifeLimit ?? null;
        if (limit === null || locked.lifeUsed < lifeDueAt(limit)) {
          patch.lifeNoticedAt = null;
        }
        if (limit === null || locked.lifeUsed < limit) {
          patch.lifeOverrideReason = null;
          patch.lifeOverrideBy = null;
          patch.lifeOverrideAt = null;
        }
      }
      const [row] = await tx
        .update(toolTable)
        .set(patch)
        .where(eq(toolTable.id, tool.id))
        .returning();
      return row as ToolRow;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicateSerial();
    throw error;
  }
  const base = {
    workspaceId: caller.workspaceId,
    toolId: tool.id,
    number: tool.number,
    userId: caller.userId,
  };
  if (changed.length > 0) {
    await publishEvent(TOOL_EVENTS.updated, { ...base, changed });
  }
  if (statusChanged) {
    await publishEvent(TOOL_EVENTS.statusChanged, {
      ...base,
      from: tool.status,
      to: updated.status,
    });
  }
  return updated;
}

/** Only a tool that never went out is deleted; others are retired. */
export async function deleteTool(caller: Caller, tool: ToolRow) {
  await db.transaction(async (tx) => {
    await tx
      .select({ id: toolTable.id })
      .from(toolTable)
      .where(eq(toolTable.id, tool.id))
      .for("update");
    const [used] = await tx
      .select({ id: toolCheckoutTable.id })
      .from(toolCheckoutTable)
      .where(eq(toolCheckoutTable.toolId, tool.id))
      .limit(1);
    if (used) {
      throw new HTTPException(409, {
        message:
          "This tool has been handed out before, so its history stays. Retire it instead.",
      });
    }
    await tx.delete(toolTable).where(eq(toolTable.id, tool.id));
  });
  await publishEvent(TOOL_EVENTS.deleted, {
    workspaceId: caller.workspaceId,
    toolId: tool.id,
    number: tool.number,
    userId: caller.userId,
  });
  return { id: tool.id };
}

type CheckOutInput = {
  holderKind: ToolHolderKind;
  userId?: string;
  contractorId?: string;
  workOrderId?: string;
  dueBackAt?: string | null;
  note?: string | null;
};

async function holderOf(
  workspaceId: string,
  input: CheckOutInput,
  hidden: readonly string[],
) {
  if (input.holderKind === "member") {
    const id = input.userId as string;
    const members = await filterAssignableUsers([id], workspaceId);
    if (!members.has(id)) bad("That person is not a member of this workspace");
    return { userId: id, contractorId: null, workOrderId: null };
  }
  if (input.holderKind === "contractor") {
    const id = input.contractorId as string;
    const [row] = await db
      .select({ active: contractorTable.active })
      .from(contractorTable)
      .where(
        and(
          eq(contractorTable.id, id),
          eq(contractorTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!row) bad("Contractor not found in this workspace");
    if (!row.active) bad("That contractor is inactive");
    return { userId: null, contractorId: id, workOrderId: null };
  }
  const id = input.workOrderId as string;
  // An order in a project the caller can't see answers like no order at all,
  // also when it is closed.
  const [order] = await db
    .select({ status: workOrderTable.status })
    .from(workOrderTable)
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .where(
      and(
        eq(workOrderTable.id, id),
        eq(workOrderTable.workspaceId, workspaceId),
        notHiddenProject(taskTable.projectId, hidden),
      ),
    )
    .limit(1);
  if (!order) bad("Work order not found in this workspace");
  if (order.status === "closed" || order.status === "cancelled") {
    bad("That work order is closed");
  }
  return { userId: null, contractorId: null, workOrderId: id };
}

export async function checkOutTool(
  caller: Caller,
  tool: ToolRow,
  input: CheckOutInput,
  hidden: readonly string[],
  now = new Date(),
) {
  const holder = await holderOf(caller.workspaceId, input, hidden);
  const dueBackAt = input.dueBackAt ? new Date(input.dueBackAt) : null;
  if (dueBackAt && dueBackAt.getTime() <= now.getTime()) {
    bad("Pick a due-back time in the future");
  }
  const clock = await gaugeClock(caller.workspaceId);
  let checkoutId: string;
  try {
    checkoutId = await db.transaction(async (tx) => {
      const [locked] = await tx
        .select({
          status: toolTable.status,
          gaugeId: toolTable.gaugeId,
          lifeLimit: toolTable.lifeLimit,
          lifeUsed: toolTable.lifeUsed,
          lifeOverrideAt: toolTable.lifeOverrideAt,
        })
        .from(toolTable)
        .where(eq(toolTable.id, tool.id))
        .for("update");
      if (!locked) throw new HTTPException(404, { message: TOOL_NOT_FOUND });
      const [open] = await tx
        .select({ id: toolCheckoutTable.id })
        .from(toolCheckoutTable)
        .where(
          and(
            eq(toolCheckoutTable.toolId, tool.id),
            isNull(toolCheckoutTable.returnedAt),
          ),
        )
        .limit(1);
      let gauge: { status: GaugeStatus; retired: boolean } | null = null;
      if (locked.gaugeId) {
        const [row] = await tx
          .select({
            lastResult: gaugeTable.lastResult,
            lastCalibratedAt: gaugeTable.lastCalibratedAt,
            nextCalibrationDue: gaugeTable.nextCalibrationDue,
            registerStatus: registerItemTable.status,
          })
          .from(gaugeTable)
          .innerJoin(
            registerItemTable,
            eq(registerItemTable.id, gaugeTable.registerItemId),
          )
          .where(eq(gaugeTable.registerItemId, locked.gaugeId))
          .limit(1);
        if (row) {
          gauge = {
            status: gaugeStatus(row, now, clock),
            retired: row.registerStatus === "retired",
          };
        }
      }
      const refusal = checkOutRefusal({
        status: locked.status,
        out: Boolean(open),
        gauge,
        life: lifeState({
          limit: locked.lifeLimit,
          used: locked.lifeUsed,
          overridden: locked.lifeOverrideAt !== null,
        }),
      });
      if (refusal) {
        throw new HTTPException(refusal.code === "tool_out" ? 409 : 422, {
          message: refusal.message,
        });
      }
      const [row] = await tx
        .insert(toolCheckoutTable)
        .values({
          workspaceId: caller.workspaceId,
          toolId: tool.id,
          ...holder,
          checkedOutAt: now,
          checkedOutBy: caller.userId,
          dueBackAt,
          note: input.note ?? null,
        })
        .returning({ id: toolCheckoutTable.id });
      return (row as { id: string }).id;
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HTTPException(409, {
        message: "This tool is already out. Check it in first.",
      });
    }
    throw error;
  }
  await publishEvent(TOOL_EVENTS.checkedOut, {
    workspaceId: caller.workspaceId,
    toolId: tool.id,
    checkoutId,
    number: tool.number,
    holderKind: input.holderKind,
    userId: caller.userId,
  });
  return checkoutId;
}

export async function checkInTool(
  caller: Caller,
  tool: ToolRow,
  input: { note?: string | null },
  now = new Date(),
) {
  const checkoutId = await db.transaction(async (tx) => {
    await tx
      .select({ id: toolTable.id })
      .from(toolTable)
      .where(eq(toolTable.id, tool.id))
      .for("update");
    const [open] = await tx
      .update(toolCheckoutTable)
      .set({
        returnedAt: now,
        returnedBy: caller.userId,
        returnNote: input.note ?? null,
      })
      .where(
        and(
          eq(toolCheckoutTable.toolId, tool.id),
          isNull(toolCheckoutTable.returnedAt),
        ),
      )
      .returning({ id: toolCheckoutTable.id });
    if (!open) {
      throw new HTTPException(409, { message: "This tool is not out" });
    }
    return open.id;
  });
  await publishEvent(TOOL_EVENTS.checkedIn, {
    workspaceId: caller.workspaceId,
    toolId: tool.id,
    checkoutId,
    number: tool.number,
    userId: caller.userId,
  });
  return checkoutId;
}
