import { and, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { assertCustomerParts, loadCustomer } from "../customer/service";
import db from "../database";
import {
  customerSiteTable,
  itemTable,
  lotTable,
  type ServiceUnitSource,
  type ServiceUnitStatus,
  serviceUnitTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { diffFields, recordEvent } from "../record-event";
import { removeRecordData } from "../service/platform";
import { SERVICE_EVENTS, SERVICE_UNIT_RECORD_TYPE } from "../service/types";
import {
  type PostingContext,
  type Transaction,
  withSafePosting,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { unitInUse } from "./queries";
import {
  announceUnits,
  type ServiceUnitRow,
  settingsWarranty,
  tellUnit,
  UNIT_NOT_FOUND,
} from "./service";

// What people do with a unit: register it, change it, pass it to another
// customer, retire it. Shipments and returns use service.ts.

const bad = (message: string) => new HTTPException(400, { message });
const text = (value: string | null | undefined) => value?.trim() || null;

export type UnitFields = {
  itemId?: string | null;
  serialNumber?: string | null;
  customerSiteId?: string | null;
  shippedOn?: string | null;
  labourWarrantyEnds?: string | null;
  partsWarrantyEnds?: string | null;
  notes?: string | null;
};

type Who = { workspaceId: string; userId: string };

export async function lockUnit(
  tx: Transaction,
  workspaceId: string,
  unitId: string,
): Promise<ServiceUnitRow | undefined> {
  const [row] = await tx
    .select()
    .from(serviceUnitTable)
    .where(
      and(
        eq(serviceUnitTable.workspaceId, workspaceId),
        eq(serviceUnitTable.id, unitId),
      ),
    )
    .for("update");
  return row;
}

/** One posting on a unit, locked. */
export async function onUnit<Result>(
  call: Who & { unitId: string },
  scope: string,
  run: (unit: ServiceUnitRow, context: PostingContext) => Promise<Result>,
): Promise<Result> {
  const { result } = await withSafePosting(
    {
      ...call,
      scope: `service.unit_${scope}`,
      recordType: SERVICE_UNIT_RECORD_TYPE,
      recordId: call.unitId,
      lock: (tx) => lockUnit(tx, call.workspaceId, call.unitId),
      notFoundMessage: UNIT_NOT_FOUND,
    },
    run,
  );
  return result;
}

async function loadUnitItem(
  executor: Executor,
  workspaceId: string,
  itemId: string,
) {
  const [item] = await executor
    .select({ id: itemTable.id, name: itemTable.name })
    .from(itemTable)
    .where(
      and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!item) throw bad("itemId: item not found");
  return item;
}

/** The serial number in stock history, when the item has one like it. */
async function lotOf(
  executor: Executor,
  itemId: string | null,
  serialNumber: string | null,
): Promise<string | null> {
  if (!itemId || !serialNumber) return null;
  const [lot] = await executor
    .select({ id: lotTable.id })
    .from(lotTable)
    .where(
      and(
        eq(lotTable.itemId, itemId),
        eq(lotTable.kind, "serial"),
        sql`lower(${lotTable.number}) = lower(${serialNumber})`,
      ),
    )
    .limit(1);
  return lot?.id ?? null;
}

export function assertWarrantyDays(
  unit: Pick<
    ServiceUnitRow,
    "shippedOn" | "labourWarrantyEnds" | "partsWarrantyEnds"
  >,
) {
  const { shippedOn } = unit;
  if (!shippedOn) return;
  for (const field of ["labourWarrantyEnds", "partsWarrantyEnds"] as const) {
    const ends = unit[field];
    if (ends && ends < shippedOn) {
      throw bad(`${field}: a warranty can't end before the day it was shipped`);
    }
  }
}

const serialTaken = (serialNumber: string | null) =>
  new HTTPException(409, {
    message: `There is a unit of this item with the serial number ${serialNumber ?? ""} already`,
  });

/** Turns the unique index's answer into a sentence. */
export async function refuseTakenSerial<T>(
  serialNumber: string | null,
  write: () => Promise<T>,
): Promise<T> {
  try {
    return await write();
  } catch (error) {
    const raised = error as { code?: string; cause?: { code?: string } };
    if ((raised.cause?.code ?? raised.code) === "23505") {
      throw serialTaken(serialNumber);
    }
    throw error;
  }
}

/** Writes one new unit, in the caller's transaction. */
export async function insertUnit(
  context: PostingContext,
  input: Who & {
    customerId: string;
    name?: string | null;
    source: ServiceUnitSource;
    fields: UnitFields;
  },
): Promise<ServiceUnitRow> {
  const { tx } = context;
  const { workspaceId, userId, fields } = input;
  const customer = await loadCustomer(tx, workspaceId, input.customerId);
  await assertCustomerParts(tx, customer, { shipToId: fields.customerSiteId });
  const item = fields.itemId
    ? await loadUnitItem(tx, workspaceId, fields.itemId)
    : null;
  const serialNumber = text(fields.serialNumber);
  const name = text(input.name) ?? item?.name ?? serialNumber;
  if (!name) throw bad("name: say what this unit is");
  const usual = fields.shippedOn
    ? await settingsWarranty(tx, workspaceId, fields.shippedOn)
    : { labourWarrantyEnds: null, partsWarrantyEnds: null };
  const values = {
    workspaceId,
    customerId: customer.id,
    customerSiteId: fields.customerSiteId ?? null,
    itemId: item?.id ?? null,
    name,
    serialNumber,
    lotId: await lotOf(tx, item?.id ?? null, serialNumber),
    source: input.source,
    shippedOn: fields.shippedOn ?? null,
    labourWarrantyEnds:
      fields.labourWarrantyEnds === undefined
        ? usual.labourWarrantyEnds
        : fields.labourWarrantyEnds,
    partsWarrantyEnds:
      fields.partsWarrantyEnds === undefined
        ? usual.partsWarrantyEnds
        : fields.partsWarrantyEnds,
    notes: text(fields.notes),
    createdBy: userId,
  };
  assertWarrantyDays(values);
  const [unit] = await refuseTakenSerial(serialNumber, () =>
    tx.insert(serviceUnitTable).values(values).returning(),
  );
  if (!unit) throw new Error("The unit was not written");
  await recordEvent(tx, {
    workspaceId,
    recordType: SERVICE_UNIT_RECORD_TYPE,
    recordId: unit.id,
    action: "created",
    actorId: userId,
    changes: {
      name,
      ...(serialNumber ? { serialNumber } : {}),
      customer: customer.name,
      ...(input.source === "import" ? { imported: true } : {}),
    },
  });
  return unit;
}

export async function createUnit(
  call: Who & { customerId: string; name?: string | null } & UnitFields,
): Promise<string> {
  const { workspaceId, userId, customerId, name, ...fields } = call;
  const { result } = await withSafePosting(
    {
      workspaceId,
      userId,
      scope: "service.unit_create",
      recordType: SERVICE_UNIT_RECORD_TYPE,
      recordId: "new",
      lock: async () => ({}),
    },
    async (_row, context) => {
      const unit = await insertUnit(context, {
        workspaceId,
        userId,
        customerId,
        name,
        source: "manual",
        fields,
      });
      await tellUnit(context, unit, SERVICE_EVENTS.unitCreated, userId);
      return unit.id;
    },
  );
  return result;
}

const siteName = async (tx: Transaction, siteId: string | null) => {
  if (!siteId) return null;
  const [site] = await tx
    .select({ name: customerSiteTable.name })
    .from(customerSiteTable)
    .where(eq(customerSiteTable.id, siteId))
    .limit(1);
  return site?.name ?? null;
};

const EDITED_FIELDS = [
  "name",
  "serialNumber",
  "shippedOn",
  "labourWarrantyEnds",
  "partsWarrantyEnds",
  "notes",
] as const;

/** Changes what was sent; the customer changes with moveUnit only. */
export function updateUnit(
  call: Who & { unitId: string },
  patch: UnitFields & { name?: string },
): Promise<void> {
  return onUnit(call, "update", async (unit, context) => {
    const { tx } = context;
    const { workspaceId, userId } = call;
    const keep = <K extends keyof UnitFields>(field: K) =>
      patch[field] === undefined
        ? unit[field]
        : (patch[field] as ServiceUnitRow[K]);
    if (patch.customerSiteId) {
      await assertCustomerParts(
        tx,
        await loadCustomer(tx, workspaceId, unit.customerId),
        { shipToId: patch.customerSiteId },
      );
    }
    const item =
      patch.itemId && patch.itemId !== unit.itemId
        ? await loadUnitItem(tx, workspaceId, patch.itemId)
        : null;
    const itemId = keep("itemId");
    const serialNumber = text(keep("serialNumber"));
    const next = {
      name: text(patch.name) ?? unit.name,
      itemId,
      serialNumber,
      customerSiteId: keep("customerSiteId"),
      shippedOn: keep("shippedOn"),
      labourWarrantyEnds: keep("labourWarrantyEnds"),
      partsWarrantyEnds: keep("partsWarrantyEnds"),
      notes: text(keep("notes")),
      lotId:
        itemId === unit.itemId && serialNumber === unit.serialNumber
          ? unit.lotId
          : await lotOf(tx, itemId, serialNumber),
    };
    assertWarrantyDays(next);
    const changes = {
      ...diffFields(unit, next, EDITED_FIELDS),
      ...(itemId === unit.itemId
        ? {}
        : {
            item: {
              from: unit.itemId
                ? (await loadUnitItem(tx, workspaceId, unit.itemId)).name
                : null,
              to: item?.name ?? null,
            },
          }),
      ...(next.customerSiteId === unit.customerSiteId
        ? {}
        : {
            site: {
              from: await siteName(tx, unit.customerSiteId),
              to: await siteName(tx, next.customerSiteId),
            },
          }),
    };
    if (Object.keys(changes).length === 0) return;
    await refuseTakenSerial(serialNumber, () =>
      tx
        .update(serviceUnitTable)
        .set({ ...next, updatedBy: userId, updatedAt: new Date() })
        .where(eq(serviceUnitTable.id, unit.id)),
    );
    await recordEvent(tx, {
      workspaceId,
      recordType: SERVICE_UNIT_RECORD_TYPE,
      recordId: unit.id,
      action: "updated",
      actorId: userId,
      changes,
    });
    announceUnits(context, workspaceId, [unit.id]);
  });
}

/** Gives a unit to another customer, with its history. */
export function moveUnit(
  call: Who & { unitId: string },
  input: {
    customerId: string;
    customerSiteId?: string | null;
    movedOn?: string;
    restartWarranty?: boolean;
    note?: string | null;
  },
): Promise<void> {
  return onUnit(call, "move", async (unit, context) => {
    const { tx } = context;
    const { workspaceId, userId } = call;
    if (unit.status === "retired") {
      throw new HTTPException(409, {
        message: "This unit is retired. Put it back in service first.",
      });
    }
    if (unit.customerId === input.customerId) {
      throw bad("customerId: the unit is at this customer already");
    }
    const customer = await loadCustomer(tx, workspaceId, input.customerId);
    await assertCustomerParts(tx, customer, { shipToId: input.customerSiteId });
    const before = await loadCustomer(tx, workspaceId, unit.customerId);
    const movedOn = input.movedOn ?? (await workspaceToday(workspaceId, tx));
    const [next] = await tx
      .update(serviceUnitTable)
      .set({
        customerId: customer.id,
        customerSiteId: input.customerSiteId ?? null,
        status: "in_service",
        ...(input.restartWarranty
          ? {
              shippedOn: movedOn,
              ...(await settingsWarranty(tx, workspaceId, movedOn)),
            }
          : {}),
        // Where it was before its last shipment doesn't matter any more.
        beforeShipment: null,
        updatedBy: userId,
        updatedAt: new Date(),
      })
      .where(eq(serviceUnitTable.id, unit.id))
      .returning();
    if (!next) return;
    const note = text(input.note);
    await recordEvent(tx, {
      workspaceId,
      recordType: SERVICE_UNIT_RECORD_TYPE,
      recordId: unit.id,
      action: "moved",
      actorId: userId,
      changes: {
        customer: { from: before.name, to: customer.name },
        movedOn,
        ...(input.restartWarranty ? { warrantyRestarted: true } : {}),
        ...(note ? { note } : {}),
      },
    });
    await tellUnit(context, next, SERVICE_EVENTS.unitChanged, userId, {
      customer: { old: before.name, new: customer.name },
    });
  });
}

/**
 * Says where a unit is now, inside the caller's posting: at the depot for a
 * repair, back in service, returned for good. Does nothing when it says so
 * already. Returns and jobs call it with the unit still unlocked.
 */
export async function setUnitStatus(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string | null;
    unitId: string;
    status: ServiceUnitStatus;
    /** Why, in the unit's history: a reason, or a job's number. */
    reason?: string | null;
  },
): Promise<void> {
  const { tx } = context;
  const { workspaceId, userId, status } = input;
  const unit = await lockUnit(tx, workspaceId, input.unitId);
  if (!unit || unit.status === status) return;
  const [next] = await tx
    .update(serviceUnitTable)
    .set({ status, updatedAt: new Date() })
    .where(eq(serviceUnitTable.id, unit.id))
    .returning();
  if (!next) return;
  const reason = text(input.reason);
  await recordEvent(tx, {
    workspaceId,
    recordType: SERVICE_UNIT_RECORD_TYPE,
    recordId: unit.id,
    action: "status_changed",
    actorId: userId,
    changes: {
      status: { from: unit.status, to: status },
      ...(reason ? { reason } : {}),
    },
  });
  await tellUnit(context, next, SERVICE_EVENTS.unitChanged, userId, {
    status: { old: unit.status, new: status },
  });
}

export function changeUnitStatus(
  call: Who & { unitId: string },
  input: { status: ServiceUnitStatus; reason?: string | null },
): Promise<void> {
  if (input.status === "retired" && !text(input.reason)) {
    throw bad("reason: say why this unit is retired");
  }
  return onUnit(call, "status", (_unit, context) =>
    setUnitStatus(context, { ...call, ...input }),
  );
}

/** Deletes a unit nobody worked on; the others are retired. */
export function deleteUnit(call: Who & { unitId: string }): Promise<void> {
  return onUnit(call, "delete", async (unit, context) => {
    const { tx } = context;
    if (await unitInUse(tx, unit.id)) {
      throw new HTTPException(409, {
        message: "This unit has service jobs or returns. Retire it instead.",
      });
    }
    await tx.delete(serviceUnitTable).where(eq(serviceUnitTable.id, unit.id));
    await removeRecordData(tx, {
      workspaceId: call.workspaceId,
      recordType: SERVICE_UNIT_RECORD_TYPE,
      recordId: unit.id,
    });
    await recordEvent(tx, {
      workspaceId: call.workspaceId,
      recordType: SERVICE_UNIT_RECORD_TYPE,
      recordId: unit.id,
      action: "deleted",
      actorId: call.userId,
      changes: { name: unit.name, serialNumber: unit.serialNumber },
    });
    announceUnits(context, call.workspaceId, [unit.id]);
  });
}

/** The unit behind an asset, such as one a problem was reported for. */
export async function unitOfAsset(
  workspaceId: string,
  registerItemId: string,
  executor: Executor = db,
): Promise<ServiceUnitRow | null> {
  const [unit] = await executor
    .select()
    .from(serviceUnitTable)
    .where(
      and(
        eq(serviceUnitTable.workspaceId, workspaceId),
        eq(serviceUnitTable.registerItemId, registerItemId),
      ),
    )
    .limit(1);
  return unit ?? null;
}
