import { and, asc, eq, inArray, type SQLWrapper, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  guardRuleTable,
  inventoryLocationTable,
  inventoryStorageTypeTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { INVENTORY_CHANGED_EVENT } from "../inventory/types";
import { uniqueViolation } from "../quality/issues";
import { MAX_STORAGE_TYPE } from "./types";

// The workspace's list of storage types. Locations and storage rules name
// types from it, so one spelling is used everywhere and a rename reaches
// every location and rule at once. A location or rule written through the
// API with a type that isn't listed yet adds it, so older clients keep
// working; the screens choose from the list.

export const MAX_WORKSPACE_STORAGE_TYPES = 200;

type Caller = { workspaceId: string; userId: string };

/** Rules compare the text, so one spelling per type: lower case. */
export function storageTypeName(raw: string) {
  const name = raw.replace(/\s+/g, " ").trim().toLowerCase();
  if (!name) throw new HTTPException(400, { message: "Name the type" });
  if (name.length > MAX_STORAGE_TYPE) {
    throw new HTTPException(400, {
      message: `Storage types can be at most ${MAX_STORAGE_TYPE} characters`,
    });
  }
  return name;
}

/** Adds the types a location or rule names that aren't listed yet. */
export async function listStorageTypeNames(
  executor: Executor,
  workspaceId: string,
  names: readonly string[],
) {
  if (names.length === 0) return;
  await executor
    .insert(inventoryStorageTypeTable)
    .values(names.map((name) => ({ workspaceId, name })))
    .onConflictDoNothing();
}

export async function listStorageTypes(workspaceId: string) {
  const type = inventoryStorageTypeTable;
  const rows = await db
    .select({
      id: type.id,
      name: type.name,
      // Spelled out: in a one-table select the outer columns come unqualified,
      // and guard_rule has a "name" of its own.
      locations: sql<number>`(
        select count(*)::int from ${inventoryLocationTable} l
        where l.workspace_id = "inventory_storage_type"."workspace_id"
          and "inventory_storage_type"."name" = any(l.storage_types)
      )`,
      rules: sql<number>`(
        select count(*)::int from ${guardRuleTable} g
        where g.workspace_id = "inventory_storage_type"."workspace_id"
          and "inventory_storage_type"."name" = any(g.storage_types)
      )`,
    })
    .from(type)
    .where(eq(type.workspaceId, workspaceId))
    .orderBy(asc(type.name));
  return { storageTypes: rows };
}

const TAKEN = "A storage type with this name exists already";

async function nameIsFree<T>(write: Promise<T>): Promise<T> {
  try {
    return await write;
  } catch (error) {
    if (
      uniqueViolation(error)?.constraint ===
      "inventory_storage_type_workspace_name_unique"
    ) {
      throw new HTTPException(409, { message: TAKEN });
    }
    throw error;
  }
}

const changed = (call: Caller) =>
  publishEvent(INVENTORY_CHANGED_EVENT, { workspaceId: call.workspaceId });

export async function createStorageType(call: Caller, raw: string) {
  const name = storageTypeName(raw);
  const [known] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(inventoryStorageTypeTable)
    .where(eq(inventoryStorageTypeTable.workspaceId, call.workspaceId));
  if ((known?.count ?? 0) >= MAX_WORKSPACE_STORAGE_TYPES) {
    throw new HTTPException(409, {
      message: `A workspace has at most ${MAX_WORKSPACE_STORAGE_TYPES} storage types`,
    });
  }
  await nameIsFree(
    db
      .insert(inventoryStorageTypeTable)
      .values({ workspaceId: call.workspaceId, name }),
  );
  await changed(call);
  return listStorageTypes(call.workspaceId);
}

const typeIs = (workspaceId: string, typeId: string) =>
  and(
    eq(inventoryStorageTypeTable.id, typeId),
    eq(inventoryStorageTypeTable.workspaceId, workspaceId),
  );

/** Renames the type on every location and rule that names it, too. */
export async function renameStorageType(
  call: Caller,
  typeId: string,
  raw: string,
) {
  const name = storageTypeName(raw);
  await nameIsFree(
    db.transaction(async (tx) => {
      const [row] = await tx
        .select({ name: inventoryStorageTypeTable.name })
        .from(inventoryStorageTypeTable)
        .where(typeIs(call.workspaceId, typeId))
        .for("update");
      if (!row) throw new HTTPException(404, { message: "Type not found" });
      if (row.name === name) return;
      await tx
        .update(inventoryStorageTypeTable)
        .set({ name, updatedAt: new Date() })
        .where(eq(inventoryStorageTypeTable.id, typeId));
      // The new name is free on the list, so no location carries it twice
      // unless it held an unlisted copy; distinct covers that case.
      const renamed = (column: SQLWrapper) =>
        sql`array(select distinct unnest(array_replace(${column}, ${row.name}, ${name})))`;
      await tx
        .update(inventoryLocationTable)
        .set({ storageTypes: renamed(inventoryLocationTable.storageTypes) })
        .where(
          and(
            eq(inventoryLocationTable.workspaceId, call.workspaceId),
            sql`${row.name} = any(${inventoryLocationTable.storageTypes})`,
          ),
        );
      await tx
        .update(guardRuleTable)
        .set({ storageTypes: renamed(guardRuleTable.storageTypes) })
        .where(
          and(
            eq(guardRuleTable.workspaceId, call.workspaceId),
            sql`${row.name} = any(${guardRuleTable.storageTypes})`,
          ),
        );
    }),
  );
  await changed(call);
  return listStorageTypes(call.workspaceId);
}

/** Only a type no location or rule names. */
export async function deleteStorageType(call: Caller, typeId: string) {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ name: inventoryStorageTypeTable.name })
      .from(inventoryStorageTypeTable)
      .where(typeIs(call.workspaceId, typeId))
      .for("update");
    if (!row) throw new HTTPException(404, { message: "Type not found" });
    const [location] = await tx
      .select({ id: inventoryLocationTable.registerItemId })
      .from(inventoryLocationTable)
      .where(
        and(
          eq(inventoryLocationTable.workspaceId, call.workspaceId),
          sql`${row.name} = any(${inventoryLocationTable.storageTypes})`,
        ),
      )
      .limit(1);
    const [rule] = await tx
      .select({ id: guardRuleTable.id })
      .from(guardRuleTable)
      .where(
        and(
          eq(guardRuleTable.workspaceId, call.workspaceId),
          sql`${row.name} = any(${guardRuleTable.storageTypes})`,
        ),
      )
      .limit(1);
    if (location || rule) {
      throw new HTTPException(409, {
        message:
          "Locations or storage rules use this type. Take it off them first.",
      });
    }
    await tx
      .delete(inventoryStorageTypeTable)
      .where(inArray(inventoryStorageTypeTable.id, [typeId]));
  });
  await changed(call);
  return listStorageTypes(call.workspaceId);
}
