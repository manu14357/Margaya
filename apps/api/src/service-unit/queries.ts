import { and, desc, eq, inArray, isNull, or, type SQL, sql } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  customerSiteTable,
  customerTable,
  inventoryDocumentTable,
  inventoryLedgerTable,
  itemTable,
  lotTable,
  projectTable,
  registerItemTable,
  type ServiceUnitStatus,
  serviceJobTable,
  serviceReturnLineTable,
  serviceReturnTable,
  serviceUnitTable,
  taskTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { decodeCursor, encodeCursor } from "../inventory-stock/cursor";
import { itemTextMatch } from "../inventory-stock/options";
import { addDays } from "../lot/rules";
import {
  notHiddenProject,
  requestHiddenProjectIds,
} from "../project/visibility";
import { escapeLikePattern } from "../search/like-pattern";
import { workspacePermissionChecker } from "../utils/require-workspace-permission";
import { workspaceToday } from "../utils/timezone";
import type { WarrantyFilter } from "./schema";
import { UNIT_NOT_FOUND, warrantyOn } from "./service";
import { WARRANTY_SOON_DAYS } from "./types";

// Reading units: the list, one unit and the short form other screens show.

/** Who reads, and what else they may see beside a unit. */
export type UnitReader = {
  workspaceId: string;
  hiddenProjectIds: readonly string[];
  can: (permission: Record<string, string[]>) => boolean;
};

export async function unitReader(c: Context): Promise<UnitReader> {
  const [hiddenProjectIds, can] = await Promise.all([
    requestHiddenProjectIds(c),
    workspacePermissionChecker(c),
  ]);
  return {
    workspaceId: c.get("workspaceId") as string,
    hiddenProjectIds,
    can,
  };
}

const selectUnits = (executor: Executor) =>
  executor
    .select({
      unit: serviceUnitTable,
      createdKey: sql<string>`${serviceUnitTable.createdAt}::text`,
      itemNumber: itemTable.number,
      itemRevision: itemTable.revision,
      itemName: itemTable.name,
      customerNumber: customerTable.number,
      customerName: customerTable.name,
      siteName: customerSiteTable.name,
    })
    .from(serviceUnitTable)
    .innerJoin(customerTable, eq(customerTable.id, serviceUnitTable.customerId))
    .leftJoin(itemTable, eq(itemTable.id, serviceUnitTable.itemId))
    .leftJoin(
      customerSiteTable,
      eq(customerSiteTable.id, serviceUnitTable.customerSiteId),
    )
    .$dynamic();
type SelectedUnit = Awaited<ReturnType<typeof selectUnits>>[number];

const summaryOf = (row: SelectedUnit, today: string) => {
  const { unit } = row;
  return {
    id: unit.id,
    name: unit.name,
    serialNumber: unit.serialNumber,
    status: unit.status,
    source: unit.source,
    item: unit.itemId
      ? {
          id: unit.itemId,
          number: row.itemNumber ?? "",
          revision: row.itemRevision ?? "",
          name: row.itemName ?? "",
        }
      : null,
    customer: {
      id: unit.customerId,
      number: row.customerNumber,
      name: row.customerName,
    },
    site: unit.customerSiteId
      ? { id: unit.customerSiteId, name: row.siteName ?? "" }
      : null,
    shippedOn: unit.shippedOn,
    labourWarrantyEnds: unit.labourWarrantyEnds,
    partsWarrantyEnds: unit.partsWarrantyEnds,
    warranty: warrantyOn(unit, today),
    createdAt: unit.createdAt,
  };
};
export type UnitSummary = ReturnType<typeof summaryOf>;

/** Short forms by id; ids of other workspaces are left out. */
export async function loadUnitSummaries(
  executor: Executor,
  workspaceId: string,
  unitIds: readonly string[],
): Promise<Map<string, UnitSummary>> {
  if (unitIds.length === 0) return new Map();
  const today = await workspaceToday(workspaceId, executor);
  const rows = await selectUnits(executor).where(
    and(
      eq(serviceUnitTable.workspaceId, workspaceId),
      inArray(serviceUnitTable.id, [...new Set(unitIds)]),
    ),
  );
  return new Map(rows.map((row) => [row.unit.id, summaryOf(row, today)]));
}

export type UnitFilters = {
  q?: string;
  customerId?: string;
  itemId?: string;
  status?: ServiceUnitStatus | "current";
  warranty?: WarrantyFilter;
};

function textMatch(text: string | undefined): SQL | undefined {
  const q = text?.trim();
  if (!q) return undefined;
  const pattern = `%${escapeLikePattern(q)}%`;
  return or(
    sql`${serviceUnitTable.serialNumber} ilike ${pattern}`,
    sql`${serviceUnitTable.name} ilike ${pattern}`,
    sql`${customerTable.name} ilike ${pattern}`,
    itemTextMatch(q),
  );
}

/** The later of both warranties; never, for a unit without any. */
const coveredUntil = sql`greatest(${serviceUnitTable.labourWarrantyEnds}, ${serviceUnitTable.partsWarrantyEnds})`;

function warrantyMatch(filter: WarrantyFilter | undefined, today: string) {
  switch (filter) {
    case undefined:
      return undefined;
    case "covered":
      return sql`${coveredUntil} >= ${today}::date`;
    case "ending":
      return sql`${coveredUntil} between ${today}::date and ${addDays(today, WARRANTY_SOON_DAYS)}::date`;
    case "expired":
      return sql`(${coveredUntil} is null or ${coveredUntil} < ${today}::date)`;
  }
}

const conditionsOf = (
  workspaceId: string,
  filters: UnitFilters,
  today: string,
) => [
  eq(serviceUnitTable.workspaceId, workspaceId),
  filters.customerId
    ? eq(serviceUnitTable.customerId, filters.customerId)
    : undefined,
  filters.itemId ? eq(serviceUnitTable.itemId, filters.itemId) : undefined,
  filters.status === "current"
    ? sql`${serviceUnitTable.status} <> 'retired'`
    : filters.status
      ? eq(serviceUnitTable.status, filters.status)
      : undefined,
  warrantyMatch(filters.warranty, today),
  textMatch(filters.q),
];

const NEWEST_FIRST = [
  desc(serviceUnitTable.createdAt),
  desc(serviceUnitTable.id),
];

export async function listUnits(
  workspaceId: string,
  input: UnitFilters & { cursor?: string; limit: number },
) {
  const today = await workspaceToday(workspaceId);
  const after = input.cursor ? decodeCursor(input.cursor, 2) : null;
  const rows = await selectUnits(db)
    .where(
      and(
        ...conditionsOf(workspaceId, input, today),
        after
          ? sql`(${serviceUnitTable.createdAt}, ${serviceUnitTable.id}) < (${after[0]}::timestamptz, ${after[1]})`
          : undefined,
      ),
    )
    .orderBy(...NEWEST_FIRST)
    .limit(input.limit + 1);
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  return {
    units: page.map((row) => summaryOf(row, today)),
    nextCursor:
      rows.length > input.limit && last
        ? encodeCursor([last.createdKey, last.unit.id])
        : null,
  };
}

export async function hasUnits(workspaceId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: serviceUnitTable.id })
    .from(serviceUnitTable)
    .where(eq(serviceUnitTable.workspaceId, workspaceId))
    .limit(1);
  return row !== undefined;
}

/** The filtered list with its notes, for the CSV export. */
export async function unitsToExport(
  workspaceId: string,
  filters: UnitFilters,
  limit: number,
) {
  const today = await workspaceToday(workspaceId);
  const rows = await selectUnits(db)
    .where(and(...conditionsOf(workspaceId, filters, today)))
    .orderBy(...NEWEST_FIRST)
    .limit(limit);
  return rows.map((row) => ({
    ...summaryOf(row, today),
    notes: row.unit.notes,
  }));
}

const MAX_LISTED = 100;

async function unitJobs(reader: UnitReader, unitId: string) {
  if (!reader.can({ service_job: ["read"] })) return [];
  return db
    .select({
      id: serviceJobTable.id,
      number: serviceJobTable.number,
      title: taskTable.title,
      status: serviceJobTable.status,
      coverage: serviceJobTable.coverage,
      createdAt: serviceJobTable.createdAt,
      completedAt: serviceJobTable.completedAt,
    })
    .from(serviceJobTable)
    .innerJoin(taskTable, eq(taskTable.id, serviceJobTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(serviceJobTable.unitId, unitId),
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
        notHiddenProject(taskTable.projectId, reader.hiddenProjectIds),
      ),
    )
    .orderBy(desc(serviceJobTable.createdAt), desc(serviceJobTable.id))
    .limit(MAX_LISTED);
}

async function unitReturns(reader: UnitReader, unitId: string) {
  if (!reader.can({ service_return: ["read"] })) return [];
  return db
    .select({
      id: serviceReturnTable.id,
      number: serviceReturnTable.number,
      status: serviceReturnTable.status,
      reason: serviceReturnLineTable.reason,
      disposition: serviceReturnLineTable.disposition,
      createdAt: serviceReturnTable.createdAt,
    })
    .from(serviceReturnLineTable)
    .innerJoin(
      serviceReturnTable,
      eq(serviceReturnTable.id, serviceReturnLineTable.returnId),
    )
    .where(eq(serviceReturnLineTable.unitId, unitId))
    .orderBy(desc(serviceReturnTable.createdAt), desc(serviceReturnTable.id))
    .limit(MAX_LISTED);
}

/** The serial number leaving for a customer, and coming back. */
async function unitShipments(reader: UnitReader, lotId: string | null) {
  if (!lotId || !reader.can({ stock: ["read"] })) return [];
  const documents = db
    .selectDistinct({ id: inventoryLedgerTable.documentId })
    .from(inventoryLedgerTable)
    .where(
      and(
        eq(inventoryLedgerTable.workspaceId, reader.workspaceId),
        eq(inventoryLedgerTable.lotId, lotId),
      ),
    );
  const rows = await db
    .select({
      id: inventoryDocumentTable.id,
      number: inventoryDocumentTable.number,
      kind: inventoryDocumentTable.kind,
      status: inventoryDocumentTable.status,
      postingDate: inventoryDocumentTable.postingDate,
      partnerName: inventoryDocumentTable.partnerName,
    })
    .from(inventoryDocumentTable)
    .where(
      and(
        inArray(inventoryDocumentTable.id, documents),
        or(
          eq(inventoryDocumentTable.kind, "shipment"),
          and(
            eq(inventoryDocumentTable.kind, "receipt"),
            eq(inventoryDocumentTable.sourceType, "service_return"),
          ),
        ),
      ),
    )
    .orderBy(desc(inventoryDocumentTable.createdAt))
    .limit(MAX_LISTED);
  return rows.map(({ kind, status, ...row }) => ({
    ...row,
    kind: kind === "receipt" ? ("receipt" as const) : ("shipment" as const),
    voided: status === "voided",
  }));
}

/** Whether a job or a return names the unit: such a unit can't be deleted. */
export async function unitInUse(
  executor: Executor,
  unitId: string,
): Promise<boolean> {
  const [job] = await executor
    .select({ id: serviceJobTable.id })
    .from(serviceJobTable)
    .where(eq(serviceJobTable.unitId, unitId))
    .limit(1);
  if (job) return true;
  const [line] = await executor
    .select({ id: serviceReturnLineTable.id })
    .from(serviceReturnLineTable)
    .where(eq(serviceReturnLineTable.unitId, unitId))
    .limit(1);
  return line !== undefined;
}

export async function unitDetail(reader: UnitReader, unitId: string) {
  const { workspaceId, can } = reader;
  const [row] = await selectUnits(db)
    .where(
      and(
        eq(serviceUnitTable.workspaceId, workspaceId),
        eq(serviceUnitTable.id, unitId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: UNIT_NOT_FOUND });
  const { unit } = row;
  const [today, jobs, returns, shipments, inUse] = await Promise.all([
    workspaceToday(workspaceId),
    unitJobs(reader, unitId),
    unitReturns(reader, unitId),
    unitShipments(reader, unit.lotId),
    unitInUse(db, unitId),
  ]);
  const [lot] =
    unit.lotId && can({ lot: ["read"] })
      ? await db
          .select({ id: lotTable.id, number: lotTable.number })
          .from(lotTable)
          .where(eq(lotTable.id, unit.lotId))
          .limit(1)
      : [];
  const [asset] =
    unit.registerItemId && can({ asset: ["read"] })
      ? await db
          .select({
            id: registerItemTable.id,
            code: registerItemTable.code,
            name: registerItemTable.name,
          })
          .from(registerItemTable)
          .where(eq(registerItemTable.id, unit.registerItemId))
          .limit(1)
      : [];
  const update = can({ service_unit: ["update"] });
  const retired = unit.status === "retired";
  const actions = {
    update,
    move: update && !retired,
    retire: update && !retired,
    reinstate: update && unit.status !== "in_service",
    delete: can({ service_unit: ["delete"] }) && !inUse,
  };
  return {
    ...summaryOf(row, today),
    notes: unit.notes,
    meterHours: unit.meterHours,
    meterReadOn: unit.meterReadOn,
    lot: lot ?? null,
    asset: asset ?? null,
    jobs,
    returns,
    shipments,
    allowedActions: (Object.keys(actions) as (keyof typeof actions)[]).filter(
      (action) => actions[action],
    ),
  };
}
