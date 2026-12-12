import { and, asc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  itemMethodOperationTable,
  machineSourceTable,
  maintenanceOrderTable,
  maintenanceOrderWorkCenterTable,
  maintenancePlanTable,
  processTable,
  processWorkCenterTable,
  registerItemTable,
  workCenterTable,
  workOrderOperationTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { downWorkCenterIds } from "./down-state";
import { recordEvent, removeRecordData } from "./platform";
import {
  assertAsset,
  assertProcesses,
  assertSite,
  bad,
  cleanDepartment,
  cleanName,
  cleanText,
  isForeignKeyViolation,
  isUniqueViolation,
} from "./refs";
import { MAX_WORK_CENTERS_PER_WORKSPACE, type TimeUnit } from "./types";

// Work centers: where work happens. One may wrap a register asset (the
// machine's identity stays in the register). No rate columns: rates are
// cost_rate rows owned by the Costing app.

export type WorkCenterRow = typeof workCenterTable.$inferSelect;

export const WORK_CENTER_NOT_FOUND =
  "Work center not found, or not in a workspace you can reach";

const WORK_CENTER_IN_USE =
  "Records still use this work center; deactivate it instead";
const NAME_TAKEN = "Another work center at this site already uses that name";
const ASSET_TAKEN = "Another work center already wraps that asset";

export async function loadWorkCenter(id: string) {
  const [row] = await db
    .select()
    .from(workCenterTable)
    .where(eq(workCenterTable.id, id))
    .limit(1);
  return row ?? null;
}

type Shaped = Awaited<ReturnType<typeof shapeWorkCenters>>[number];

/** Rows with their asset, processes and derived down flag. */
export async function shapeWorkCenters(rows: readonly WorkCenterRow[]) {
  if (rows.length === 0) return [];
  const workspaceId = rows[0]?.workspaceId as string;
  const ids = rows.map((row) => row.id);
  const assetIds = rows
    .map((row) => row.registerItemId)
    .filter((id): id is string => Boolean(id));
  const [assets, processes, down] = await Promise.all([
    assetIds.length === 0
      ? []
      : db
          .select({
            id: registerItemTable.id,
            name: registerItemTable.name,
            code: registerItemTable.code,
          })
          .from(registerItemTable)
          .where(inArray(registerItemTable.id, assetIds)),
    db
      .select({
        workCenterId: processWorkCenterTable.workCenterId,
        id: processTable.id,
        name: processTable.name,
      })
      .from(processWorkCenterTable)
      .innerJoin(
        processTable,
        eq(processTable.id, processWorkCenterTable.processId),
      )
      .where(inArray(processWorkCenterTable.workCenterId, ids))
      .orderBy(asc(processTable.name)),
    downWorkCenterIds(workspaceId, ids),
  ]);
  const assetById = new Map(assets.map((asset) => [asset.id, asset]));
  return rows.map((row) => ({
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    description: row.description,
    siteId: row.siteId,
    asset: row.registerItemId
      ? (assetById.get(row.registerItemId) ?? null)
      : null,
    department: row.department,
    defaultTimeUnit: row.defaultTimeUnit,
    alwaysOn: row.alwaysOn,
    active: row.active,
    down: down.has(row.id),
    downSince: down.has(row.id) ? row.downSince : null,
    processes: processes
      .filter((process) => process.workCenterId === row.id)
      .map(({ id, name }) => ({ id, name })),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}

export async function shapeWorkCenter(row: WorkCenterRow): Promise<Shaped> {
  const [shaped] = await shapeWorkCenters([row]);
  return shaped as Shaped;
}

export async function listWorkCenters(
  workspaceId: string,
  query: { q?: string; active?: "true" | "false" | "all"; siteId?: string },
) {
  const active = query.active ?? "true";
  const q = query.q?.trim();
  const rows = await db
    .select()
    .from(workCenterTable)
    .where(
      and(
        eq(workCenterTable.workspaceId, workspaceId),
        active === "all"
          ? undefined
          : eq(workCenterTable.active, active === "true"),
        query.siteId ? eq(workCenterTable.siteId, query.siteId) : undefined,
        q
          ? or(
              ilike(workCenterTable.name, `%${escapeLike(q)}%`),
              ilike(workCenterTable.department, `%${escapeLike(q)}%`),
            )
          : undefined,
      ),
    )
    .orderBy(asc(workCenterTable.name))
    .limit(MAX_WORK_CENTERS_PER_WORKSPACE);
  return { items: await shapeWorkCenters(rows) };
}

export function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export type WorkCenterInput = {
  name?: string;
  description?: string | null;
  siteId?: string | null;
  assetId?: string | null;
  department?: string | null;
  defaultTimeUnit?: TimeUnit;
  alwaysOn?: boolean;
  processIds?: string[];
};

async function cleanInput(workspaceId: string, input: WorkCenterInput) {
  if (input.siteId) await assertSite(workspaceId, input.siteId);
  if (input.assetId) await assertAsset(workspaceId, input.assetId);
  const processIds = input.processIds
    ? await assertProcesses(workspaceId, input.processIds)
    : undefined;
  return {
    ...(input.name !== undefined ? { name: cleanName(input.name) } : {}),
    ...(input.description !== undefined
      ? { description: cleanText(input.description) }
      : {}),
    ...(input.siteId !== undefined ? { siteId: input.siteId } : {}),
    ...(input.assetId !== undefined ? { registerItemId: input.assetId } : {}),
    ...(input.department !== undefined
      ? { department: cleanDepartment(input.department) }
      : {}),
    ...(input.defaultTimeUnit !== undefined
      ? { defaultTimeUnit: input.defaultTimeUnit }
      : {}),
    ...(input.alwaysOn !== undefined ? { alwaysOn: input.alwaysOn } : {}),
    processIds,
  };
}

function conflictOf(error: unknown): never {
  if (isUniqueViolation(error)) {
    const text = String(
      (error as { constraint?: string; cause?: { constraint?: string } })
        ?.constraint ??
        (error as { cause?: { constraint?: string } })?.cause?.constraint ??
        "",
    );
    throw new HTTPException(409, {
      message: text.toLowerCase().includes("registeritem")
        ? ASSET_TAKEN
        : NAME_TAKEN,
    });
  }
  throw error;
}

async function setProcesses(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  workCenterId: string,
  processIds: readonly string[],
) {
  await tx
    .delete(processWorkCenterTable)
    .where(eq(processWorkCenterTable.workCenterId, workCenterId));
  if (processIds.length > 0) {
    await tx
      .insert(processWorkCenterTable)
      .values(processIds.map((processId) => ({ processId, workCenterId })));
  }
}

async function countWorkCenters(workspaceId: string) {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(workCenterTable)
    .where(eq(workCenterTable.workspaceId, workspaceId));
  return row?.count ?? 0;
}

export async function createWorkCenter(
  workspaceId: string,
  userId: string,
  input: WorkCenterInput & { name: string },
) {
  if ((await countWorkCenters(workspaceId)) >= MAX_WORK_CENTERS_PER_WORKSPACE) {
    bad(
      `A workspace holds at most ${MAX_WORK_CENTERS_PER_WORKSPACE} work centers`,
    );
  }
  const { processIds, ...fields } = await cleanInput(workspaceId, input);
  const row = await db
    .transaction(async (tx) => {
      const [created] = await tx
        .insert(workCenterTable)
        .values({
          ...fields,
          name: fields.name as string,
          workspaceId,
          createdBy: userId,
        })
        .returning();
      if (!created) throw new Error("work center insert returned nothing");
      if (processIds) await setProcesses(tx, created.id, processIds);
      await recordEvent(tx, {
        workspaceId,
        recordType: "work_center",
        recordId: created.id,
        action: "created",
        actorId: userId,
        changes: { name: created.name },
      });
      return created;
    })
    .catch(conflictOf);
  await publishEvent("maintenance.work_center_created", {
    workspaceId,
    workCenterId: row.id,
    userId,
  });
  return shapeWorkCenter(row);
}

export async function updateWorkCenter(
  current: WorkCenterRow,
  userId: string,
  input: WorkCenterInput & { active?: boolean },
) {
  const { processIds, ...fields } = await cleanInput(
    current.workspaceId,
    input,
  );
  const set = {
    ...fields,
    ...(input.active !== undefined ? { active: input.active } : {}),
  };
  const row = await db
    .transaction(async (tx) => {
      const [updated] =
        Object.keys(set).length > 0
          ? await tx
              .update(workCenterTable)
              .set(set)
              .where(eq(workCenterTable.id, current.id))
              .returning()
          : [current];
      if (!updated)
        throw new HTTPException(404, { message: WORK_CENTER_NOT_FOUND });
      if (processIds) await setProcesses(tx, current.id, processIds);
      await recordEvent(tx, {
        workspaceId: current.workspaceId,
        recordType: "work_center",
        recordId: current.id,
        action:
          input.active === undefined
            ? "updated"
            : input.active
              ? "activated"
              : "deactivated",
        actorId: userId,
        changes: changedFields(current, set, processIds),
      });
      return updated;
    })
    .catch(conflictOf);
  await publishEvent("maintenance.work_center_updated", {
    workspaceId: current.workspaceId,
    workCenterId: current.id,
    userId,
  });
  return shapeWorkCenter(row);
}

function changedFields(
  before: Record<string, unknown>,
  set: Record<string, unknown>,
  processIds?: readonly string[],
) {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const [key, value] of Object.entries(set)) {
    if (before[key] !== value) changes[key] = { from: before[key], to: value };
  }
  if (processIds) changes.processIds = { from: null, to: processIds };
  return changes;
}

export type WorkCenterReference = {
  key:
    | "orders"
    | "plans"
    | "processes"
    | "routings"
    | "work_orders"
    | "machines";
  count: number;
};

/** What uses a work center; a work center in use is deactivated, not deleted. */
async function referencesOf(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  id: string,
): Promise<WorkCenterReference[]> {
  const count = sql<number>`count(*)::int`;
  const [
    [own],
    [extra],
    [plans],
    [processes],
    [routings],
    [workOrders],
    [machines],
  ] = await Promise.all([
    tx
      .select({ count })
      .from(maintenanceOrderTable)
      .where(eq(maintenanceOrderTable.workCenterId, id)),
    tx
      .select({ count })
      .from(maintenanceOrderWorkCenterTable)
      .where(eq(maintenanceOrderWorkCenterTable.workCenterId, id)),
    tx
      .select({ count })
      .from(maintenancePlanTable)
      .where(eq(maintenancePlanTable.workCenterId, id)),
    tx
      .select({ count })
      .from(processWorkCenterTable)
      .where(eq(processWorkCenterTable.workCenterId, id)),
    // Routings (item methods) with an operation on it; the foreign key
    // restricts, so these must be counted before the delete.
    tx
      .select({
        count: sql<number>`count(distinct ${itemMethodOperationTable.methodId})::int`,
      })
      .from(itemMethodOperationTable)
      .where(eq(itemMethodOperationTable.workCenterId, id)),
    // Work orders with an operation on it, finished ones too: their record
    // names where the work was done.
    tx
      .select({
        count: sql<number>`count(distinct ${workOrderOperationTable.workOrderId})::int`,
      })
      .from(workOrderOperationTable)
      .where(eq(workOrderOperationTable.workCenterId, id)),
    // A machine that sends signals, with its key and its history.
    tx
      .select({ count })
      .from(machineSourceTable)
      .where(eq(machineSourceTable.workCenterId, id)),
  ]);
  return referenceList({
    orders: (own?.count ?? 0) + (extra?.count ?? 0),
    plans: plans?.count ?? 0,
    processes: processes?.count ?? 0,
    routings: routings?.count ?? 0,
    work_orders: workOrders?.count ?? 0,
    machines: machines?.count ?? 0,
  });
}

/** Pure: the non-zero references, in a stable order. */
export function referenceList(
  counts: Record<WorkCenterReference["key"], number>,
): WorkCenterReference[] {
  return (
    [
      "orders",
      "plans",
      "processes",
      "routings",
      "work_orders",
      "machines",
    ] as const
  )
    .map((key) => ({ key, count: Number(counts[key] ?? 0) }))
    .filter((reference) => reference.count > 0);
}

/**
 * Safe delete: locks the row, then deletes it only when nothing references
 * it. The row lock conflicts with the key-share lock every referencing insert
 * takes, so no reference can land between the count and the delete. When it
 * is in use, nothing changes and the references come back (deactivate it).
 */
export async function deleteWorkCenter(row: WorkCenterRow, userId: string) {
  const result = await db
    .transaction(async (tx) => {
      const [locked] = await tx
        .select({ id: workCenterTable.id })
        .from(workCenterTable)
        .where(eq(workCenterTable.id, row.id))
        .for("update");
      if (!locked)
        throw new HTTPException(404, { message: WORK_CENTER_NOT_FOUND });
      const references = await referencesOf(tx, row.id);
      if (references.length > 0) return { deleted: false, references };
      await tx.delete(workCenterTable).where(eq(workCenterTable.id, row.id));
      // Its links, history, favourites and recent visits go with it; only the
      // "deleted" entry below stays.
      await removeRecordData(tx, {
        workspaceId: row.workspaceId,
        recordType: "work_center",
        recordId: row.id,
      });
      await recordEvent(tx, {
        workspaceId: row.workspaceId,
        recordType: "work_center",
        recordId: row.id,
        action: "deleted",
        actorId: userId,
        changes: { name: row.name },
      });
      return { deleted: true, references };
    })
    .catch((error: unknown) => {
      // Something not counted above still restricts the delete.
      if (isForeignKeyViolation(error)) {
        throw new HTTPException(409, { message: WORK_CENTER_IN_USE });
      }
      throw error;
    });
  if (result.deleted) {
    await publishEvent("maintenance.work_center_deleted", {
      workspaceId: row.workspaceId,
      workCenterId: row.id,
      userId,
    });
  }
  return result;
}

export async function setWorkCenterActive(
  row: WorkCenterRow,
  userId: string,
  active: boolean,
) {
  if (row.active === active) return shapeWorkCenter(row);
  return updateWorkCenter(row, userId, { active });
}
