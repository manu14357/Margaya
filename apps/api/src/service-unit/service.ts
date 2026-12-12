import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  customerSiteTable,
  customerTable,
  inventoryDocumentTable,
  lotTable,
  recordAttachmentTable,
  type ServiceUnitBefore,
  serviceJobTable,
  serviceReturnLineTable,
  serviceUnitTable,
} from "../database/schema";
import {
  type Executor,
  loadStockItems,
  type StockItem,
  stockItemLabel,
} from "../inventory/catalog";
import { recordEvents } from "../record-event";
import {
  isServiceAppOn,
  publishServiceChange,
  publishServiceEvent,
  removeRecordData,
} from "../service/platform";
import { loadServiceSettings } from "../service/settings";
import {
  SERVICE_EVENTS,
  SERVICE_UNIT_RECORD_TYPE,
  type ServiceEvent,
} from "../service/types";
import type { PostingContext, Transaction } from "../utils/posting";

// Products at customers, as jobs, returns and shipments use them.

export type ServiceUnitRow = typeof serviceUnitTable.$inferSelect;

export const UNIT_NOT_FOUND = "Unit not found";

/** 404 for a unit of another workspace. */
export async function loadServiceUnit(
  executor: Executor,
  workspaceId: string,
  unitId: string,
): Promise<ServiceUnitRow> {
  const [row] = await executor
    .select()
    .from(serviceUnitTable)
    .where(
      and(
        eq(serviceUnitTable.workspaceId, workspaceId),
        eq(serviceUnitTable.id, unitId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: UNIT_NOT_FOUND });
  return row;
}

/** What is still in warranty on a day (YYYY-MM-DD, through its last day). */
export function warrantyOn(
  unit: Pick<ServiceUnitRow, "labourWarrantyEnds" | "partsWarrantyEnds">,
  day: string,
): { labour: boolean; parts: boolean } {
  return {
    labour: unit.labourWarrantyEnds !== null && unit.labourWarrantyEnds >= day,
    parts: unit.partsWarrantyEnds !== null && unit.partsWarrantyEnds >= day,
  };
}

/**
 * The day `months` after a day; the last day of a shorter month. Null for no
 * months: no warranty.
 */
export function warrantyEnd(day: string, months: number): string | null {
  if (months <= 0) return null;
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  first.setUTCDate(Math.min(date, last));
  return first.toISOString().slice(0, 10);
}

/** When a new unit's warranty ends, by the workspace's settings. */
export async function settingsWarranty(
  executor: Executor,
  workspaceId: string,
  day: string,
): Promise<Pick<ServiceUnitRow, "labourWarrantyEnds" | "partsWarrantyEnds">> {
  const settings = await loadServiceSettings(executor, workspaceId);
  return {
    labourWarrantyEnds: warrantyEnd(day, settings.labourWarrantyMonths),
    partsWarrantyEnds: warrantyEnd(day, settings.partsWarrantyMonths),
  };
}

const PER_QUERY = 500;

function chunks<T>(values: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let start = 0; start < values.length; start += PER_QUERY) {
    out.push(values.slice(start, start + PER_QUERY));
  }
  return out;
}

/** What a history calls it: its serial number, else its name. */
export const unitLabel = (
  unit: Pick<ServiceUnitRow, "serialNumber" | "name">,
): string => unit.serialNumber ?? unit.name;

async function customerNames(
  tx: Transaction,
  workspaceId: string,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({ id: customerTable.id, name: customerTable.name })
    .from(customerTable)
    .where(
      and(
        eq(customerTable.workspaceId, workspaceId),
        inArray(customerTable.id, [...new Set(ids)]),
      ),
    );
  return new Map(rows.map((row) => [row.id, row.name]));
}

async function documentNumber(tx: Transaction, documentId: string) {
  const [row] = await tx
    .select({ number: inventoryDocumentTable.number })
    .from(inventoryDocumentTable)
    .where(eq(inventoryDocumentTable.id, documentId))
    .limit(1);
  return row?.number ?? null;
}

/** Tells open screens; they refetch the module's lists, so one is enough. */
export const publishUnitHint = (workspaceId: string, recordId: string) =>
  publishServiceChange({
    workspaceId,
    recordType: SERVICE_UNIT_RECORD_TYPE,
    recordId,
  });

export function announceUnits(
  context: PostingContext,
  workspaceId: string,
  unitIds: readonly string[],
) {
  const [recordId] = unitIds;
  if (!recordId) return;
  context.afterCommit(() => publishUnitHint(workspaceId, recordId));
}

/** After the commit: the event for webhooks and rules, and the hint. */
export async function tellUnit(
  context: PostingContext,
  unit: ServiceUnitRow,
  event: (typeof SERVICE_EVENTS)["unitCreated" | "unitChanged"],
  userId: string | null,
  changes?: ServiceEvent["changes"],
) {
  publishUnitEvents(context, userId, await unitCustomer(context.tx, unit), [
    { unit, event, changes },
  ]);
  announceUnits(context, unit.workspaceId, [unit.id]);
}

async function unitCustomer(
  tx: Transaction,
  unit: Pick<ServiceUnitRow, "customerId">,
): Promise<ServiceEvent["customer"]> {
  const [customer] = await tx
    .select({
      id: customerTable.id,
      number: customerTable.number,
      name: customerTable.name,
    })
    .from(customerTable)
    .where(eq(customerTable.id, unit.customerId))
    .limit(1);
  return customer ?? null;
}

type UnitEvent = {
  unit: ServiceUnitRow;
  event: (typeof SERVICE_EVENTS)["unitCreated" | "unitChanged"];
  changes?: ServiceEvent["changes"];
};

function publishUnitEvents(
  context: PostingContext,
  userId: string | null,
  customer: ServiceEvent["customer"],
  events: readonly UnitEvent[],
) {
  context.afterCommit(async () => {
    for (const { unit, event, changes } of events) {
      await publishServiceEvent(event, {
        workspaceId: unit.workspaceId,
        userId,
        record: {
          type: SERVICE_UNIT_RECORD_TYPE,
          id: unit.id,
          number: unitLabel(unit),
          status: unit.status,
        },
        customer,
        ...(changes ? { changes } : {}),
      });
    }
  });
}

type ShippedLot = {
  lotId: string;
  number: string;
  itemId: string;
  orderLineId: string | null;
};

/** The serial numbers among the shipped lots; a batch is no unit. */
async function shippedSerials(
  tx: Transaction,
  workspaceId: string,
  lines: readonly {
    orderLineId: string | null;
    itemId: string;
    lotIds: readonly string[];
  }[],
): Promise<ShippedLot[]> {
  const orderLineOf = new Map<string, string | null>();
  for (const line of lines) {
    for (const lotId of line.lotIds) orderLineOf.set(lotId, line.orderLineId);
  }
  const found: ShippedLot[] = [];
  for (const ids of chunks([...orderLineOf.keys()].sort())) {
    const rows = await tx
      .select({
        lotId: lotTable.id,
        number: lotTable.number,
        itemId: lotTable.itemId,
      })
      .from(lotTable)
      .where(
        and(
          eq(lotTable.workspaceId, workspaceId),
          eq(lotTable.kind, "serial"),
          inArray(lotTable.id, ids),
        ),
      )
      .orderBy(asc(lotTable.id));
    for (const row of rows) {
      found.push({ ...row, orderLineId: orderLineOf.get(row.lotId) ?? null });
    }
  }
  return found;
}

const serialKey = (itemId: string, serial: string) =>
  `${itemId}\n${serial.toLowerCase()}`;

/** Locks the units that have these serial numbers already. */
async function unitsOfSerials(
  tx: Transaction,
  workspaceId: string,
  lots: readonly ShippedLot[],
): Promise<Map<string, ServiceUnitRow>> {
  const found = new Map<string, ServiceUnitRow>();
  for (const part of chunks(lots)) {
    const rows = await tx
      .select()
      .from(serviceUnitTable)
      .where(
        and(
          eq(serviceUnitTable.workspaceId, workspaceId),
          inArray(serviceUnitTable.itemId, [
            ...new Set(part.map((lot) => lot.itemId)),
          ]),
          inArray(
            sql`lower(${serviceUnitTable.serialNumber})`,
            part.map((lot) => lot.number.toLowerCase()),
          ),
        ),
      )
      .orderBy(asc(serviceUnitTable.id))
      .for("update");
    for (const row of rows) {
      found.set(serialKey(row.itemId ?? "", row.serialNumber ?? ""), row);
    }
  }
  return found;
}

const BEFORE_FIELDS = [
  "customerId",
  "customerSiteId",
  "lotId",
  "status",
  "shippedOn",
  "labourWarrantyEnds",
  "partsWarrantyEnds",
  "documentId",
  "orderLineId",
  "beforeShipment",
] as const satisfies readonly (keyof ServiceUnitBefore)[];

const beforeOf = (unit: ServiceUnitRow): ServiceUnitBefore =>
  Object.fromEntries(
    BEFORE_FIELDS.map((field) => [field, unit[field]]),
  ) as ServiceUnitBefore;

const unitName = (item: StockItem | undefined, serial: string) =>
  item?.name ?? (item ? stockItemLabel(item) : serial);

/**
 * After a shipment posted, in its transaction: every serial number becomes a
 * unit at the customer, or moves there. Does nothing while the Service app or
 * the setting is off. Taking the shipment back calls unshipUnits.
 */
export async function unitsFromShipment(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string | null;
    customerId: string;
    customerSiteId: string | null;
    shippedOn: string;
    documentId: string;
    lines: readonly {
      orderLineId: string | null;
      itemId: string;
      lotIds: readonly string[];
    }[];
  },
): Promise<void> {
  const { tx } = context;
  const { workspaceId, userId } = input;
  if (input.lines.every((line) => line.lotIds.length === 0)) return;
  if (!(await isServiceAppOn(workspaceId))) return;
  const settings = await loadServiceSettings(tx, workspaceId);
  if (!settings.createUnitsOnShipment) return;
  const lots = await shippedSerials(tx, workspaceId, input.lines);
  if (lots.length === 0) return;

  const items = await loadStockItems(
    tx,
    workspaceId,
    lots.map((lot) => lot.itemId),
  );
  const shipment = {
    customerId: input.customerId,
    customerSiteId: input.customerSiteId,
    shippedOn: input.shippedOn,
    ...(await settingsWarranty(tx, workspaceId, input.shippedOn)),
    documentId: input.documentId,
    status: "in_service" as const,
  };
  // New serials first; whatever is there already, typed in or shipped
  // before, moves to this customer.
  const created = new Set<string>();
  for (const part of chunks(lots)) {
    const rows = await tx
      .insert(serviceUnitTable)
      .values(
        part.map((lot) => ({
          ...shipment,
          workspaceId,
          itemId: lot.itemId,
          name: unitName(items.get(lot.itemId), lot.number),
          serialNumber: lot.number,
          lotId: lot.lotId,
          orderLineId: lot.orderLineId,
          source: "shipment" as const,
          createdBy: userId,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: serviceUnitTable.id });
    for (const row of rows) created.add(row.id);
  }
  const units = await unitsOfSerials(tx, workspaceId, lots);
  const customer = await unitCustomer(tx, input);
  const names = await customerNames(
    tx,
    workspaceId,
    [...units.values()].map((unit) => unit.customerId),
  );
  const number = await documentNumber(tx, input.documentId);
  const events: Parameters<typeof recordEvents>[1][number][] = [];
  const told: UnitEvent[] = [];
  for (const lot of lots) {
    const unit = units.get(serialKey(lot.itemId, lot.number));
    if (!unit) continue;
    const isNew = created.has(unit.id);
    if (!isNew) {
      // Posted twice for one document: it is where it should be.
      if (unit.documentId === input.documentId) continue;
      await tx
        .update(serviceUnitTable)
        .set({
          ...shipment,
          lotId: lot.lotId,
          orderLineId: lot.orderLineId,
          beforeShipment: beforeOf(unit),
          updatedAt: new Date(),
        })
        .where(eq(serviceUnitTable.id, unit.id));
    }
    const previous = isNew ? null : (names.get(unit.customerId) ?? null);
    told.push({
      unit: { ...unit, ...shipment },
      event: isNew ? SERVICE_EVENTS.unitCreated : SERVICE_EVENTS.unitChanged,
      ...(isNew
        ? {}
        : {
            changes: {
              customer: { old: previous, new: customer?.name ?? null },
            },
          }),
    });
    events.push({
      workspaceId,
      recordType: SERVICE_UNIT_RECORD_TYPE,
      recordId: unit.id,
      action: "shipped",
      actorId: userId,
      changes: {
        customer: { from: previous, to: customer?.name ?? null },
        shipment: number,
        shippedOn: input.shippedOn,
      },
    });
  }
  await recordEvents(tx, events);
  publishUnitEvents(context, userId, customer, told);
  announceUnits(
    context,
    workspaceId,
    events.map((event) => event.recordId),
  );
}

/** Units somebody worked with: a job, a return, files, an asset, an edit. */
async function touchedUnits(
  tx: Transaction,
  units: readonly ServiceUnitRow[],
): Promise<Set<string>> {
  const touched = new Set(
    units
      .filter((unit) => unit.updatedBy || unit.registerItemId || unit.notes)
      .map((unit) => unit.id),
  );
  for (const part of chunks(units.map((unit) => unit.id))) {
    const [jobs, returns, files] = [
      await tx
        .selectDistinct({ id: serviceJobTable.unitId })
        .from(serviceJobTable)
        .where(inArray(serviceJobTable.unitId, part)),
      await tx
        .selectDistinct({ id: serviceReturnLineTable.unitId })
        .from(serviceReturnLineTable)
        .where(inArray(serviceReturnLineTable.unitId, part)),
      await tx
        .selectDistinct({ id: recordAttachmentTable.recordId })
        .from(recordAttachmentTable)
        .where(
          and(
            eq(recordAttachmentTable.recordType, SERVICE_UNIT_RECORD_TYPE),
            inArray(recordAttachmentTable.recordId, part),
          ),
        ),
    ];
    for (const row of [...jobs, ...returns, ...files]) {
      if (row.id) touched.add(row.id);
    }
  }
  return touched;
}

/** What it was before, when the customer it had is still there. */
async function restorable(
  tx: Transaction,
  unit: ServiceUnitRow,
): Promise<ServiceUnitBefore | null> {
  const before = unit.beforeShipment;
  if (!before) return null;
  const [customer] = await tx
    .select({ id: customerTable.id })
    .from(customerTable)
    .where(
      and(
        eq(customerTable.id, before.customerId),
        eq(customerTable.workspaceId, unit.workspaceId),
      ),
    )
    .limit(1);
  if (!customer) return null;
  const [site] = before.customerSiteId
    ? await tx
        .select({ id: customerSiteTable.id })
        .from(customerSiteTable)
        .where(eq(customerSiteTable.id, before.customerSiteId))
        .limit(1)
    : [];
  return { ...before, customerSiteId: site?.id ?? null };
}

/**
 * Takes back what a shipment did to its units. One that was elsewhere before
 * goes back there with its old warranty; one the shipment made is removed
 * when nobody used it, else retired. `lotIds`: only these serial numbers, for
 * a corrected line; left out, the whole shipment.
 */
export async function unshipUnits(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string | null;
    documentId: string;
    lotIds?: readonly string[];
  },
): Promise<void> {
  const { tx } = context;
  const { workspaceId, userId, documentId, lotIds } = input;
  if (lotIds && lotIds.length === 0) return;
  // A unit shipped again since belongs to the later shipment.
  const units = await tx
    .select()
    .from(serviceUnitTable)
    .where(
      and(
        eq(serviceUnitTable.workspaceId, workspaceId),
        eq(serviceUnitTable.documentId, documentId),
        lotIds ? inArray(serviceUnitTable.lotId, [...lotIds]) : undefined,
      ),
    )
    .orderBy(asc(serviceUnitTable.id))
    .for("update");
  if (units.length === 0) return;
  const touched = await touchedUnits(tx, units);
  const number = await documentNumber(tx, documentId);
  const names = await customerNames(
    tx,
    workspaceId,
    units.flatMap((unit) => [
      unit.customerId,
      ...(unit.beforeShipment ? [unit.beforeShipment.customerId] : []),
    ]),
  );
  for (const unit of units) {
    const before = await restorable(tx, unit);
    if (!before && !unit.beforeShipment && !touched.has(unit.id)) {
      await tx.delete(serviceUnitTable).where(eq(serviceUnitTable.id, unit.id));
      await removeRecordData(tx, {
        workspaceId,
        recordType: SERVICE_UNIT_RECORD_TYPE,
        recordId: unit.id,
      });
      continue;
    }
    await tx
      .update(serviceUnitTable)
      .set({
        ...(before ?? {
          status: "retired" as const,
          documentId: null,
          orderLineId: null,
          beforeShipment: null,
        }),
        updatedAt: new Date(),
      })
      .where(eq(serviceUnitTable.id, unit.id));
    await recordEvents(tx, [
      {
        workspaceId,
        recordType: SERVICE_UNIT_RECORD_TYPE,
        recordId: unit.id,
        action: "shipment_reversed",
        actorId: userId,
        changes: {
          shipment: number,
          status: {
            from: unit.status,
            to: before?.status ?? "retired",
          },
          ...(before && before.customerId !== unit.customerId
            ? {
                customer: {
                  from: names.get(unit.customerId) ?? null,
                  to: names.get(before.customerId) ?? null,
                },
              }
            : {}),
        },
      },
    ]);
  }
  announceUnits(
    context,
    workspaceId,
    units.map((unit) => unit.id),
  );
}
