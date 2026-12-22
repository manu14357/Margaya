import { addDecimal } from "@margaya/apps";
import {
  and,
  asc,
  eq,
  ilike,
  inArray,
  isNull,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  createItem as createRegisterItem,
  deleteItem as deleteRegisterItem,
  loadItem as loadRegisterItem,
  pathOf,
  updateItem as updateRegisterItem,
} from "../asset-register/service";
import db from "../database";
import {
  inventoryBalanceTable,
  inventoryLocationTable,
  itemTable,
  lotTable,
  registerItemTable,
  siteTable,
  unitTable,
  workCenterTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { recordEvent, removeRecordData } from "../inventory/platform";
import {
  INVENTORY_CHANGED_EVENT,
  STOCK_CHANGED_EVENT,
  type StockChangedEvent,
} from "../inventory/types";
import { diffFields } from "../record-event";
import type { Transaction } from "../utils/posting";
import { binUse, binUseError } from "./bin-use";
import { decodeCursor, encodeCursor, escapeLike } from "./cursor";
import { listStorageTypeNames } from "./storage-types";
import {
  BIN_RECORD_TYPE,
  type BinView,
  DEFAULT_PAGE,
  MAX_BINS,
  MAX_STORAGE_TYPE,
  MAX_STORAGE_TYPES,
} from "./types";

// Bins: a register location with what stock needs beside it. The register
// keeps codes, names and the tree; this file keeps the site, whether the
// stock counts as available, storage types and the work center.
//
// - Places inside each other share one site.
// - A place kept out of available stock keeps everything inside it out too,
//   so quarantine can't leak through a shelf in it.
// - A bin with stock or history is never deleted, only turned off.

export const BIN_NOT_FOUND = "Stock location not found";

export type BinRow = typeof inventoryLocationTable.$inferSelect;

/** The codes above a bin, top first: "WH / AISLE-1". Null at the top. */
export const binPathSql = sql<string | null>`(
  with recursive up(parent_id, code, depth) as (
    select r.parent_id, r.code, 1 from register_item r
    where r.id = "register_item"."parent_id"
    union all
    select r.parent_id, r.code, up.depth + 1
    from register_item r join up on r.id = up.parent_id
    where up.depth < 16
  )
  select string_agg(code, ' / ' order by depth desc) from up
)`;

/** The bin and every place below it. */
export function subtreeIds(binId: string): SQL {
  return sql`(
    with recursive below(id, depth) as (
      select ${binId}::text, 0
      union all
      select r.id, below.depth + 1
      from register_item r join below on r.parent_id = below.id
      where below.depth < 16
    )
    select id from below
  )`;
}

export async function loadBinRow(
  workspaceId: string,
  id: string,
): Promise<BinRow> {
  const [row] = await db
    .select()
    .from(inventoryLocationTable)
    .where(
      and(
        eq(inventoryLocationTable.registerItemId, id),
        eq(inventoryLocationTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: BIN_NOT_FOUND });
  return row;
}

function bad(message: string): never {
  throw new HTTPException(400, { message });
}

export function cleanStorageTypes(raw: readonly string[]): string[] {
  const types = new Set<string>();
  for (const entry of raw) {
    // Rules compare the text, so one spelling per type: lower case.
    const type = entry.replace(/\s+/g, " ").trim().toLowerCase();
    if (!type) continue;
    if (type.length > MAX_STORAGE_TYPE) {
      bad(`Storage types can be at most ${MAX_STORAGE_TYPE} characters`);
    }
    types.add(type);
  }
  if (types.size > MAX_STORAGE_TYPES) {
    bad(`A location has at most ${MAX_STORAGE_TYPES} storage types`);
  }
  return [...types];
}

export async function assertLiveSite(workspaceId: string, siteId: string) {
  const [site] = await db
    .select({ archivedAt: siteTable.archivedAt })
    .from(siteTable)
    .where(
      and(eq(siteTable.id, siteId), eq(siteTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!site) bad("Site not found");
  if (site.archivedAt) bad("This site is archived");
}

async function assertOwnWorkCenter(workspaceId: string, id: string | null) {
  if (!id) return;
  const [row] = await db
    .select({ id: workCenterTable.id })
    .from(workCenterTable)
    .where(
      and(
        eq(workCenterTable.id, id),
        eq(workCenterTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) bad("Work center not found");
}

/** The place a bin sits in, when that place is a bin too. */
async function parentBin(workspaceId: string, parentId: string | null) {
  if (!parentId) return null;
  const [row] = await db
    .select({
      siteId: inventoryLocationTable.siteId,
      nettable: inventoryLocationTable.nettable,
    })
    .from(inventoryLocationTable)
    .where(
      and(
        eq(inventoryLocationTable.registerItemId, parentId),
        eq(inventoryLocationTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function assertRoomForBins(workspaceId: string, adding: number) {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(inventoryLocationTable)
    .where(eq(inventoryLocationTable.workspaceId, workspaceId));
  if ((row?.count ?? 0) + adding > MAX_BINS) {
    bad(`A workspace can hold at most ${MAX_BINS} stock locations`);
  }
}

// --- list -------------------------------------------------------------------

export async function listBins(input: {
  workspaceId: string;
  q?: string;
  siteId?: string;
  parentId?: string;
  view?: BinView;
  cursor?: string;
  limit?: number;
}) {
  const limit = input.limit ?? DEFAULT_PAGE;
  const view = input.view ?? "active";
  const conditions: (SQL | undefined)[] = [
    eq(inventoryLocationTable.workspaceId, input.workspaceId),
    input.siteId ? eq(inventoryLocationTable.siteId, input.siteId) : undefined,
    input.parentId ? eq(registerItemTable.parentId, input.parentId) : undefined,
    view === "all"
      ? undefined
      : eq(inventoryLocationTable.active, view === "active"),
  ];
  const q = input.q?.trim();
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    conditions.push(
      or(
        ilike(registerItemTable.code, pattern),
        ilike(registerItemTable.name, pattern),
        sql`${q.toLowerCase()} = any(${inventoryLocationTable.storageTypes})`,
      ),
    );
  }
  if (input.cursor) {
    const [code] = decodeCursor(input.cursor, 1);
    conditions.push(sql`lower(${registerItemTable.code}) > ${code}`);
  }
  const rows = await db
    .select({
      id: registerItemTable.id,
      code: registerItemTable.code,
      name: registerItemTable.name,
      // Unique per workspace: the register's own index.
      sortKey: sql<string>`lower(${registerItemTable.code})`,
      path: binPathSql,
      siteId: siteTable.id,
      siteCode: siteTable.code,
      siteName: siteTable.name,
      nettable: inventoryLocationTable.nettable,
      storageTypes: inventoryLocationTable.storageTypes,
      workCenterId: workCenterTable.id,
      workCenterName: workCenterTable.name,
      active: inventoryLocationTable.active,
      lastCountedAt: inventoryLocationTable.lastCountedAt,
    })
    .from(inventoryLocationTable)
    .innerJoin(
      registerItemTable,
      eq(registerItemTable.id, inventoryLocationTable.registerItemId),
    )
    .innerJoin(siteTable, eq(siteTable.id, inventoryLocationTable.siteId))
    .leftJoin(
      workCenterTable,
      eq(workCenterTable.id, inventoryLocationTable.workCenterId),
    )
    .where(and(...conditions))
    .orderBy(asc(sql`lower(${registerItemTable.code})`))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const held = new Map<string, number>();
  if (page.length > 0) {
    const counts = await db
      .select({
        binId: inventoryBalanceTable.binId,
        items: sql<number>`count(distinct ${inventoryBalanceTable.itemId})::int`,
      })
      .from(inventoryBalanceTable)
      .where(
        and(
          inArray(
            inventoryBalanceTable.binId,
            page.map((row) => row.id),
          ),
          ne(inventoryBalanceTable.onHand, "0"),
        ),
      )
      .groupBy(inventoryBalanceTable.binId);
    for (const row of counts) if (row.binId) held.set(row.binId, row.items);
  }
  const last = page.at(-1);
  return {
    locations: page.map(
      ({
        sortKey: _sortKey,
        siteId,
        siteCode,
        siteName,
        workCenterId,
        workCenterName,
        ...row
      }) => ({
        ...row,
        site: { id: siteId, code: siteCode, name: siteName },
        workCenter: workCenterId
          ? { id: workCenterId, name: workCenterName ?? "" }
          : null,
        itemCount: held.get(row.id) ?? 0,
      }),
    ),
    nextCursor:
      rows.length > limit && last ? encodeCursor([last.sortKey]) : null,
  };
}

// --- detail -----------------------------------------------------------------

export async function binDetail(workspaceId: string, binId: string) {
  const [row] = await db
    .select({
      id: registerItemTable.id,
      code: registerItemTable.code,
      name: registerItemTable.name,
      notes: registerItemTable.notes,
      parentId: registerItemTable.parentId,
      siteId: siteTable.id,
      siteCode: siteTable.code,
      siteName: siteTable.name,
      nettable: inventoryLocationTable.nettable,
      storageTypes: inventoryLocationTable.storageTypes,
      workCenterId: workCenterTable.id,
      workCenterName: workCenterTable.name,
      active: inventoryLocationTable.active,
      lastCountedAt: inventoryLocationTable.lastCountedAt,
      createdAt: inventoryLocationTable.createdAt,
      updatedAt: inventoryLocationTable.updatedAt,
    })
    .from(inventoryLocationTable)
    .innerJoin(
      registerItemTable,
      eq(registerItemTable.id, inventoryLocationTable.registerItemId),
    )
    .innerJoin(siteTable, eq(siteTable.id, inventoryLocationTable.siteId))
    .leftJoin(
      workCenterTable,
      eq(workCenterTable.id, inventoryLocationTable.workCenterId),
    )
    .where(
      and(
        eq(inventoryLocationTable.registerItemId, binId),
        eq(inventoryLocationTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: BIN_NOT_FOUND });
  const register = await loadRegisterItem(binId);
  const [parents, parent, below, blockedBy] = await Promise.all([
    register ? pathOf(register) : [],
    parentBin(workspaceId, row.parentId),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(inventoryLocationTable)
      .innerJoin(
        registerItemTable,
        eq(registerItemTable.id, inventoryLocationTable.registerItemId),
      )
      .where(eq(registerItemTable.parentId, binId)),
    binUse(db, binId),
  ]);
  const { siteId, siteCode, siteName, workCenterId, workCenterName, ...bin } =
    row;
  return {
    ...bin,
    site: { id: siteId, code: siteCode, name: siteName },
    workCenter: workCenterId
      ? { id: workCenterId, name: workCenterName ?? "" }
      : null,
    parents: parents.map(({ id, code, name }) => ({ id, code, name })),
    childCount: below[0]?.count ?? 0,
    // A place around it is out of available stock, so this one is too.
    nettableLocked: parent ? !parent.nettable : false,
    deleteBlockedBy: blockedBy,
  };
}

/** What lies in the bin and the places inside it, by item and lot. */
export async function binContents(input: {
  workspaceId: string;
  binId: string;
  cursor?: string;
  limit?: number;
}) {
  const limit = input.limit ?? DEFAULT_PAGE;
  const after = input.cursor ? decodeCursor(input.cursor, 2) : null;
  const rows = await db
    .select({
      balanceId: inventoryBalanceTable.id,
      sortKey: sql<string>`lower(${itemTable.number})`,
      itemId: itemTable.id,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
      unitCode: unitTable.code,
      binId: registerItemTable.id,
      binCode: registerItemTable.code,
      nettable: inventoryLocationTable.nettable,
      lotId: lotTable.id,
      lotNumber: lotTable.number,
      lotStatus: lotTable.status,
      lotExpiresOn: lotTable.expiresOn,
      onHand: inventoryBalanceTable.onHand,
    })
    .from(inventoryBalanceTable)
    .innerJoin(itemTable, eq(itemTable.id, inventoryBalanceTable.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .innerJoin(
      registerItemTable,
      eq(registerItemTable.id, inventoryBalanceTable.binId),
    )
    .innerJoin(
      inventoryLocationTable,
      eq(inventoryLocationTable.registerItemId, inventoryBalanceTable.binId),
    )
    .leftJoin(lotTable, eq(lotTable.id, inventoryBalanceTable.lotId))
    .where(
      and(
        eq(inventoryBalanceTable.workspaceId, input.workspaceId),
        sql`${inventoryBalanceTable.binId} in ${subtreeIds(input.binId)}`,
        ne(inventoryBalanceTable.onHand, "0"),
        after
          ? sql`(lower(${itemTable.number}), ${inventoryBalanceTable.id}) > (${after[0]}, ${after[1]})`
          : undefined,
      ),
    )
    .orderBy(
      asc(sql`lower(${itemTable.number})`),
      asc(inventoryBalanceTable.id),
    )
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    stock: page.map((row) => ({
      item: {
        id: row.itemId,
        number: row.number,
        revision: row.revision,
        name: row.name,
        unitCode: row.unitCode,
      },
      bin: { id: row.binId, code: row.binCode, nettable: row.nettable },
      lot:
        row.lotId && row.lotNumber && row.lotStatus
          ? {
              id: row.lotId,
              number: row.lotNumber,
              status: row.lotStatus,
              expiresOn: row.lotExpiresOn,
            }
          : null,
      onHand: addDecimal(row.onHand, "0"),
    })),
    nextCursor:
      rows.length > limit && last
        ? encodeCursor([last.sortKey, last.balanceId])
        : null,
  };
}

// --- write ------------------------------------------------------------------

export type BinInput = {
  siteId: string;
  code: string;
  name: string;
  parentId?: string | null;
  nettable?: boolean;
  storageTypes?: string[];
  workCenterId?: string | null;
  notes?: string | null;
};

/** A location as its history tells it: names and codes, not ids. */
async function historyOf(
  tx: Transaction,
  row: {
    code: string;
    name: string;
    parentId: string | null;
    notes: string | null;
    siteId: string;
    nettable: boolean;
    storageTypes: string[];
    workCenterId: string | null;
    active: boolean;
  },
) {
  const [names] = await tx
    .select({
      site: siteTable.name,
      parent: sql<
        string | null
      >`(select code from ${registerItemTable} where id = ${row.parentId})`,
      workCenter: sql<
        string | null
      >`(select name from ${workCenterTable} where id = ${row.workCenterId})`,
    })
    .from(siteTable)
    .where(eq(siteTable.id, row.siteId));
  return {
    code: row.code,
    name: row.name,
    parent: names?.parent ?? null,
    notes: row.notes,
    site: names?.site ?? null,
    nettable: row.nettable,
    storageTypes: row.storageTypes.join(", "),
    workCenter: names?.workCenter ?? null,
    active: row.active,
  };
}

const announceChange = (workspaceId: string) =>
  publishEvent(INVENTORY_CHANGED_EVENT, { workspaceId });

export async function createBin(
  workspaceId: string,
  userId: string,
  input: BinInput,
) {
  // Every check that can refuse runs before the register row is written.
  await assertLiveSite(workspaceId, input.siteId);
  await assertOwnWorkCenter(workspaceId, input.workCenterId ?? null);
  await assertRoomForBins(workspaceId, 1);
  const storageTypes = cleanStorageTypes(input.storageTypes ?? []);
  await listStorageTypeNames(db, workspaceId, storageTypes);
  const parent = await parentBin(workspaceId, input.parentId ?? null);
  if (parent && parent.siteId !== input.siteId) {
    bad("The location it sits in belongs to another site");
  }
  const register = await createRegisterItem(workspaceId, userId, {
    kind: "location",
    name: input.name,
    code: input.code,
    parentId: input.parentId ?? null,
    notes: input.notes ?? null,
  });
  try {
    await db.transaction(async (tx) => {
      await tx.insert(inventoryLocationTable).values({
        registerItemId: register.id,
        workspaceId,
        siteId: input.siteId,
        nettable: parent && !parent.nettable ? false : (input.nettable ?? true),
        storageTypes,
        workCenterId: input.workCenterId ?? null,
      });
      await recordEvent(tx, {
        workspaceId,
        recordType: BIN_RECORD_TYPE,
        recordId: register.id,
        action: "created",
        actorId: userId,
        changes: { code: register.code, name: register.name },
      });
    });
  } catch (error) {
    await deleteRegisterItem(register, userId).catch(() => undefined);
    throw error;
  }
  await announceChange(workspaceId);
  return register.id;
}

const MAX_ADOPTABLE_SHOWN = 200;

/** Register locations that are not bins yet, for "Add existing locations". */
export async function adoptableLocations(input: {
  workspaceId: string;
  q?: string;
}) {
  const q = input.q?.trim();
  const pattern = q ? `%${escapeLike(q)}%` : null;
  const rows = await db
    .select({
      id: registerItemTable.id,
      code: registerItemTable.code,
      name: registerItemTable.name,
      path: binPathSql,
    })
    .from(registerItemTable)
    .leftJoin(
      inventoryLocationTable,
      eq(inventoryLocationTable.registerItemId, registerItemTable.id),
    )
    .where(
      and(
        eq(registerItemTable.workspaceId, input.workspaceId),
        eq(registerItemTable.kind, "location"),
        isNull(inventoryLocationTable.registerItemId),
        pattern
          ? or(
              ilike(registerItemTable.code, pattern),
              ilike(registerItemTable.name, pattern),
            )
          : undefined,
      ),
    )
    .orderBy(asc(sql`lower(${registerItemTable.code})`))
    .limit(MAX_ADOPTABLE_SHOWN + 1);
  return {
    locations: rows.slice(0, MAX_ADOPTABLE_SHOWN),
    truncated: rows.length > MAX_ADOPTABLE_SHOWN,
  };
}

/** Takes every bin inside a place that is out of available stock out too. */
async function inheritNotNettable(tx: Transaction, workspaceId: string) {
  await tx.execute(sql`
    with recursive blocked(id, depth) as (
      select register_item_id, 0 from inventory_location
      where workspace_id = ${workspaceId} and not nettable
      union all
      select r.id, blocked.depth + 1
      from register_item r join blocked on r.parent_id = blocked.id
      where blocked.depth < 16
    )
    update inventory_location set nettable = false, updated_at = now()
    where workspace_id = ${workspaceId} and nettable
      and register_item_id in (select id from blocked)`);
}

/** Makes register locations bins of one site, all or none. */
export async function adoptLocations(
  workspaceId: string,
  userId: string,
  input: { siteId: string; registerItemIds: string[] },
) {
  const ids = [...new Set(input.registerItemIds)];
  await assertLiveSite(workspaceId, input.siteId);
  await assertRoomForBins(workspaceId, ids.length);
  const added = await db.transaction(async (tx) => {
    const rows = await tx
      .select({
        id: registerItemTable.id,
        kind: registerItemTable.kind,
        code: registerItemTable.code,
        name: registerItemTable.name,
      })
      .from(registerItemTable)
      .where(
        and(
          eq(registerItemTable.workspaceId, workspaceId),
          inArray(registerItemTable.id, ids),
        ),
      )
      .for("share");
    if (rows.length !== ids.length) {
      bad("A chosen location isn't in this workspace");
    }
    if (rows.some((row) => row.kind !== "location")) {
      bad("Only locations can hold stock");
    }
    const inserted = await tx
      .insert(inventoryLocationTable)
      .values(
        ids.map((id) => ({
          registerItemId: id,
          workspaceId,
          siteId: input.siteId,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: inventoryLocationTable.registerItemId });
    // The tree rule, checked on the result: one site per branch.
    const mixed = await tx.execute<{ code: string }>(sql`
      select child.code from inventory_location bin
      join register_item child on child.id = bin.register_item_id
      join inventory_location parent on parent.register_item_id = child.parent_id
      where bin.workspace_id = ${workspaceId} and parent.site_id <> bin.site_id
      limit 1`);
    if (mixed.rows[0]) {
      throw new HTTPException(409, {
        message: `${mixed.rows[0].code} would sit inside a location of another site`,
      });
    }
    await inheritNotNettable(tx, workspaceId);
    const isNew = new Set(inserted.map((row) => row.id));
    for (const row of rows) {
      if (!isNew.has(row.id)) continue;
      await recordEvent(tx, {
        workspaceId,
        recordType: BIN_RECORD_TYPE,
        recordId: row.id,
        action: "created",
        actorId: userId,
        changes: { code: row.code, name: row.name },
      });
    }
    return inserted.length;
  });
  await announceChange(workspaceId);
  return { added };
}

export type BinPatch = Partial<BinInput> & { active?: boolean };

export async function updateBin(bin: BinRow, userId: string, patch: BinPatch) {
  const binId = bin.registerItemId;
  const register = await loadRegisterItem(binId);
  if (!register) throw new HTTPException(404, { message: BIN_NOT_FOUND });
  const siteId = patch.siteId ?? bin.siteId;
  const parentId =
    patch.parentId !== undefined ? patch.parentId : register.parentId;
  const parent = await parentBin(bin.workspaceId, parentId);
  if (parent && parent.siteId !== siteId) {
    bad("The location it sits in belongs to another site");
  }
  if (siteId !== bin.siteId) {
    await assertLiveSite(bin.workspaceId, siteId);
    const use = await binUse(db, binId);
    if (use === "stock" || use === "history") {
      throw new HTTPException(409, {
        message:
          "This location holds stock or has stock history, so it stays at its site. Make a new location at the other site.",
      });
    }
    if (use) throw binUseError(use);
  }
  if (patch.workCenterId !== undefined) {
    await assertOwnWorkCenter(bin.workspaceId, patch.workCenterId);
  }
  if (patch.nettable === true && parent && !parent.nettable) {
    throw new HTTPException(409, {
      message:
        "The location around this one is kept out of available stock, so this one is too.",
    });
  }
  const nettable =
    parent && !parent.nettable ? false : (patch.nettable ?? bin.nettable);
  const next = {
    siteId,
    nettable,
    storageTypes:
      patch.storageTypes !== undefined
        ? cleanStorageTypes(patch.storageTypes)
        : bin.storageTypes,
    workCenterId:
      patch.workCenterId !== undefined ? patch.workCenterId : bin.workCenterId,
    active: patch.active ?? bin.active,
  };
  if (patch.storageTypes !== undefined) {
    await listStorageTypeNames(db, bin.workspaceId, next.storageTypes);
  }
  // Out of available stock first, so the register's own check of the new
  // parent never sees a bin that still counts.
  await db
    .update(inventoryLocationTable)
    .set({ ...next, updatedAt: new Date() })
    .where(eq(inventoryLocationTable.registerItemId, binId));
  let saved = register;
  try {
    // The register applies its own rules: code, depth, cycles.
    saved = await updateRegisterItem(register, userId, {
      ...(patch.code !== undefined ? { code: patch.code } : {}),
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
      ...(patch.parentId !== undefined ? { parentId: patch.parentId } : {}),
    });
  } catch (error) {
    const { registerItemId: _id, ...before } = bin;
    await db
      .update(inventoryLocationTable)
      .set(before)
      .where(eq(inventoryLocationTable.registerItemId, binId));
    throw error;
  }
  await db.transaction(async (tx) => {
    if (!nettable) await inheritNotNettable(tx, bin.workspaceId);
    const changes = diffFields(
      await historyOf(tx, { ...register, ...bin }),
      await historyOf(tx, { ...saved, ...next }),
    );
    if (Object.keys(changes).length === 0) return;
    await recordEvent(tx, {
      workspaceId: bin.workspaceId,
      recordType: BIN_RECORD_TYPE,
      recordId: binId,
      action: "updated",
      actorId: userId,
      changes,
    });
  });
  if (nettable !== bin.nettable) {
    await announceAvailability(bin.workspaceId, bin.siteId, binId, userId);
  }
  await announceChange(bin.workspaceId);
}

/** Available stock changed without a movement: minimums are judged again. */
async function announceAvailability(
  workspaceId: string,
  siteId: string,
  binId: string,
  userId: string,
) {
  const items = await db
    .selectDistinct({ itemId: inventoryBalanceTable.itemId })
    .from(inventoryBalanceTable)
    .where(
      and(
        eq(inventoryBalanceTable.workspaceId, workspaceId),
        sql`${inventoryBalanceTable.binId} in ${subtreeIds(binId)}`,
        ne(inventoryBalanceTable.onHand, "0"),
      ),
    );
  if (items.length === 0) return;
  await publishEvent(STOCK_CHANGED_EVENT, {
    workspaceId,
    userId,
    itemIds: items.map((row) => row.itemId),
    siteIds: [siteId],
    binIds: [binId],
  } satisfies StockChangedEvent);
}

/**
 * Deletes a bin nothing names. By default its register location goes too;
 * `keepInRegister` only stops it holding stock.
 */
export async function deleteBin(
  bin: BinRow,
  userId: string,
  keepInRegister: boolean,
) {
  const binId = bin.registerItemId;
  await db
    .transaction(async (tx) => {
      const [locked] = await tx
        .select({ id: registerItemTable.id, code: registerItemTable.code })
        .from(registerItemTable)
        .where(eq(registerItemTable.id, binId))
        // A row that names a bin takes a key-share lock on it, so this waits
        // for a posting under way and holds back the next one.
        .for("update");
      if (!locked) throw new HTTPException(404, { message: BIN_NOT_FOUND });
      const use = await binUse(tx, binId);
      if (use && !(keepInRegister && use === "children")) {
        throw binUseError(use);
      }
      await removeRecordData(tx, {
        workspaceId: bin.workspaceId,
        recordType: BIN_RECORD_TYPE,
        recordId: binId,
      });
      await tx
        .delete(inventoryLocationTable)
        .where(eq(inventoryLocationTable.registerItemId, binId));
      if (!keepInRegister) {
        await tx
          .delete(registerItemTable)
          .where(eq(registerItemTable.id, binId));
      }
      await recordEvent(tx, {
        workspaceId: bin.workspaceId,
        recordType: BIN_RECORD_TYPE,
        recordId: binId,
        action: "deleted",
        actorId: userId,
        changes: { code: locked.code },
      });
    })
    .catch((error: { code?: string; cause?: { code?: string } }) => {
      if (error.code === "23503" || error.cause?.code === "23503") {
        throw binUseError("history");
      }
      throw error;
    });
  if (!keepInRegister) {
    await publishEvent("asset.changed", {
      workspaceId: bin.workspaceId,
      itemId: binId,
      action: "deleted",
      userId,
    });
  }
  await announceChange(bin.workspaceId);
  return { id: binId };
}
