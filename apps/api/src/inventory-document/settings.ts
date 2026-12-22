import { compareDecimal, isDecimalString, roundDecimal } from "@margaya/apps";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  guardRuleTable,
  type InventoryReasonKind,
  inventoryDocumentLineTable,
  inventoryLedgerTable,
  inventoryReasonTable,
  inventorySettingsTable,
  inventorySiteSettingsTable,
  inventoryStorageTypeTable,
  itemCategoryTable,
  itemTable,
  type NegativeStockMode,
  projectTable,
  siteTable,
  type WithinToleranceMode,
} from "../database/schema";
import { publishEvent } from "../events";
import {
  type Executor,
  loadBins,
  loadStockSettings,
  stockItemLabel,
} from "../inventory/catalog";
import { INVENTORY_CHANGED_EVENT } from "../inventory/types";
import {
  listStorageTypeNames,
  storageTypeName,
} from "../inventory-stock/storage-types";
import { uniqueViolation } from "../quality/issues";
import type { Transaction } from "../utils/posting";
import { DOCUMENT_SETTINGS_EVENT } from "./types";

// What an admin sets for stock: negative stock, the over-shipment
// tolerance, where approval tasks go, two bins per site, the reasons of
// adjustments and the storage rules.

type Caller = { workspaceId: string; userId: string };

async function settingsChanged(call: Caller, changed: string[]) {
  if (changed.length === 0) return;
  await publishEvent(INVENTORY_CHANGED_EVENT, {
    workspaceId: call.workspaceId,
  });
  await publishEvent(DOCUMENT_SETTINGS_EVENT, { ...call, changed });
}

const notFound = (message: string) => new HTTPException(404, { message });
const bad = (message: string) => new HTTPException(400, { message });

export type SettingsPatch = {
  defaultNegativeStock?: NegativeStockMode;
  overShipmentTolerancePct?: string;
  overShipmentWithinTolerance?: WithinToleranceMode;
  approvalProjectId?: string | null;
};

export async function updateSettings(call: Caller, patch: SettingsPatch) {
  const { workspaceId, userId } = call;
  if (patch.overShipmentTolerancePct !== undefined) {
    const value = patch.overShipmentTolerancePct;
    if (
      !isDecimalString(value) ||
      compareDecimal(value, "0") < 0 ||
      compareDecimal(value, "100") > 0
    ) {
      throw bad("overShipmentTolerancePct: a number from 0 to 100");
    }
  }
  if (patch.approvalProjectId) {
    const [project] = await db
      .select({ id: projectTable.id, archivedAt: projectTable.archivedAt })
      .from(projectTable)
      .where(
        and(
          eq(projectTable.id, patch.approvalProjectId),
          eq(projectTable.workspaceId, workspaceId),
          isNull(projectTable.deletedAt),
        ),
      )
      .limit(1);
    if (!project) throw notFound("Project not found");
    if (project.archivedAt) throw bad("The project is archived");
  }
  const current = await loadStockSettings(db, workspaceId);
  const next = {
    defaultNegativeStock:
      patch.defaultNegativeStock ?? current.defaultNegativeStock,
    overShipmentTolerancePct: roundDecimal(
      patch.overShipmentTolerancePct ?? current.overShipmentTolerancePct,
      3,
    ),
    overShipmentWithinTolerance:
      patch.overShipmentWithinTolerance ?? current.overShipmentWithinTolerance,
    approvalProjectId:
      patch.approvalProjectId === undefined
        ? current.approvalProjectId
        : patch.approvalProjectId,
  };
  await db
    .insert(inventorySettingsTable)
    .values({ workspaceId, ...next, updatedBy: userId })
    .onConflictDoUpdate({
      target: inventorySettingsTable.workspaceId,
      set: { ...next, updatedBy: userId, updatedAt: new Date() },
    });
  await settingsChanged(
    call,
    (Object.keys(next) as (keyof typeof next)[]).filter(
      (key) => next[key] !== current[key],
    ),
  );
  return next;
}

const binRef = (bin: { id: string; code: string; name: string } | undefined) =>
  bin ? { id: bin.id, code: bin.code, name: bin.name } : null;

/** Every site in use, with its stock settings or the defaults. */
export async function listSiteSettings(workspaceId: string) {
  const rows = await db
    .select({
      id: siteTable.id,
      code: siteTable.code,
      name: siteTable.name,
      negativeStock: inventorySiteSettingsTable.negativeStock,
      receivingBinId: inventorySiteSettingsTable.defaultReceivingBinId,
      inspectionBinId: inventorySiteSettingsTable.inspectionBinId,
      rejectBinId: inventorySiteSettingsTable.rejectBinId,
    })
    .from(siteTable)
    .leftJoin(
      inventorySiteSettingsTable,
      eq(inventorySiteSettingsTable.siteId, siteTable.id),
    )
    .where(
      and(eq(siteTable.workspaceId, workspaceId), isNull(siteTable.archivedAt)),
    )
    .orderBy(asc(sql`lower(${siteTable.name})`), asc(siteTable.id));
  const bins = await loadBins(
    db,
    workspaceId,
    rows
      .flatMap((row) => [
        row.receivingBinId,
        row.inspectionBinId,
        row.rejectBinId,
      ])
      .filter((id): id is string => Boolean(id)),
  );
  return {
    sites: rows.map(
      ({ receivingBinId, inspectionBinId, rejectBinId, ...row }) => ({
        ...row,
        receivingBin: binRef(bins.get(receivingBinId ?? "")),
        inspectionBin: binRef(bins.get(inspectionBinId ?? "")),
        rejectBin: binRef(bins.get(rejectBinId ?? "")),
      }),
    ),
  };
}

export type SiteSettingsPatch = {
  negativeStock?: NegativeStockMode | null;
  receivingBinId?: string | null;
  inspectionBinId?: string | null;
  /** Where an inspection lot's rejected goods are moved to. */
  rejectBinId?: string | null;
};

export async function updateSiteSettings(
  call: Caller,
  siteId: string,
  patch: SiteSettingsPatch,
) {
  const { workspaceId, userId } = call;
  const [site] = await db
    .select({ id: siteTable.id })
    .from(siteTable)
    .where(
      and(eq(siteTable.id, siteId), eq(siteTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!site) throw notFound("Site not found");
  const bins = await loadBins(
    db,
    workspaceId,
    [patch.receivingBinId, patch.inspectionBinId, patch.rejectBinId].filter(
      (id): id is string => Boolean(id),
    ),
  );
  for (const id of [
    patch.receivingBinId,
    patch.inspectionBinId,
    patch.rejectBinId,
  ]) {
    if (!id) continue;
    const bin = bins.get(id);
    if (!bin) throw notFound("Stock location not found");
    if (bin.siteId !== siteId) throw bad(`${bin.code} belongs to another site`);
    if (!bin.active) throw bad(`${bin.code} is turned off`);
  }
  if (patch.inspectionBinId && bins.get(patch.inspectionBinId)?.nettable) {
    throw bad(
      "Stock waiting for inspection must not count as available. Choose a location marked as not available.",
    );
  }
  if (patch.rejectBinId && bins.get(patch.rejectBinId)?.nettable) {
    throw bad(
      "Rejected stock must not count as available. Choose a location marked as not available.",
    );
  }
  const values = {
    ...(patch.negativeStock !== undefined
      ? { negativeStock: patch.negativeStock }
      : {}),
    ...(patch.receivingBinId !== undefined
      ? { defaultReceivingBinId: patch.receivingBinId }
      : {}),
    ...(patch.inspectionBinId !== undefined
      ? { inspectionBinId: patch.inspectionBinId }
      : {}),
    ...(patch.rejectBinId !== undefined
      ? { rejectBinId: patch.rejectBinId }
      : {}),
  };
  await db
    .insert(inventorySiteSettingsTable)
    .values({ siteId, workspaceId, ...values, updatedBy: userId })
    .onConflictDoUpdate({
      target: inventorySiteSettingsTable.siteId,
      set: { ...values, updatedBy: userId, updatedAt: new Date() },
    });
  await settingsChanged(call, Object.keys(values));
  return listSiteSettings(workspaceId);
}

// --- Reasons -------------------------------------------------------------

export async function listReasons(workspaceId: string) {
  const rows = await db
    .select({
      id: inventoryReasonTable.id,
      kind: inventoryReasonTable.kind,
      name: inventoryReasonTable.name,
      active: inventoryReasonTable.active,
      position: inventoryReasonTable.position,
    })
    .from(inventoryReasonTable)
    .where(eq(inventoryReasonTable.workspaceId, workspaceId))
    .orderBy(
      asc(inventoryReasonTable.kind),
      asc(inventoryReasonTable.position),
      asc(sql`lower(${inventoryReasonTable.name})`),
    );
  return { reasons: rows };
}

const REASON_TAKEN = "A reason with this name exists already";

async function nameIsFree<T>(write: Promise<T>): Promise<T> {
  try {
    return await write;
  } catch (error) {
    if (
      uniqueViolation(error)?.constraint ===
      "inventory_reason_workspace_name_unique"
    ) {
      throw new HTTPException(409, { message: REASON_TAKEN });
    }
    throw error;
  }
}

export const MAX_REASONS = 200;

export async function createReason(
  call: Caller,
  input: { kind: InventoryReasonKind; name: string },
) {
  const { workspaceId } = call;
  const [known] = await db
    .select({
      count: sql<number>`count(*)::int`,
      last: sql<number>`coalesce(max(${inventoryReasonTable.position}), 0)::int`,
    })
    .from(inventoryReasonTable)
    .where(eq(inventoryReasonTable.workspaceId, workspaceId));
  if ((known?.count ?? 0) >= MAX_REASONS) {
    throw new HTTPException(409, {
      message: `A workspace has at most ${MAX_REASONS} reasons`,
    });
  }
  await nameIsFree(
    db.insert(inventoryReasonTable).values({
      workspaceId,
      kind: input.kind,
      name: input.name.trim(),
      position: (known?.last ?? 0) + 1,
    }),
  );
  await settingsChanged(call, ["reasons"]);
  return listReasons(workspaceId);
}

const reasonIs = (workspaceId: string, reasonId: string) =>
  and(
    eq(inventoryReasonTable.id, reasonId),
    eq(inventoryReasonTable.workspaceId, workspaceId),
  );

export async function updateReason(
  call: Caller,
  reasonId: string,
  patch: { name?: string; active?: boolean; position?: number },
) {
  const [row] = await nameIsFree(
    db
      .update(inventoryReasonTable)
      .set({
        ...patch,
        ...(patch.name === undefined ? {} : { name: patch.name.trim() }),
        updatedAt: new Date(),
      })
      .where(reasonIs(call.workspaceId, reasonId))
      .returning({ id: inventoryReasonTable.id }),
  );
  if (!row) throw notFound("Reason not found");
  await settingsChanged(call, ["reasons"]);
  return listReasons(call.workspaceId);
}

/** Only a reason nothing used; a used one is turned off instead. */
export async function deleteReason(call: Caller, reasonId: string) {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: inventoryReasonTable.id })
      .from(inventoryReasonTable)
      .where(reasonIs(call.workspaceId, reasonId))
      .for("update");
    if (!row) throw notFound("Reason not found");
    if (await reasonUsed(tx, reasonId)) {
      throw new HTTPException(409, {
        message: "This reason is in use. Turn it off instead.",
      });
    }
    await tx
      .delete(inventoryReasonTable)
      .where(eq(inventoryReasonTable.id, reasonId));
  });
  await settingsChanged(call, ["reasons"]);
  return listReasons(call.workspaceId);
}

async function reasonUsed(tx: Transaction, reasonId: string) {
  const [line] = await tx
    .select({ id: inventoryDocumentLineTable.id })
    .from(inventoryDocumentLineTable)
    .where(eq(inventoryDocumentLineTable.reasonId, reasonId))
    .limit(1);
  if (line) return true;
  const [entry] = await tx
    .select({ id: inventoryLedgerTable.id })
    .from(inventoryLedgerTable)
    .where(eq(inventoryLedgerTable.reasonId, reasonId))
    .limit(1);
  return Boolean(entry);
}

// --- Storage rules --------------------------------------------------------

export type StorageRuleInput = {
  name: string;
  itemId?: string | null;
  categoryId?: string | null;
  storageTypes: string[];
  severity: "warn" | "block";
  active?: boolean;
};

export async function listStorageRules(workspaceId: string) {
  const rows = await db
    .select({
      id: guardRuleTable.id,
      name: guardRuleTable.name,
      storageTypes: guardRuleTable.storageTypes,
      severity: guardRuleTable.severity,
      active: guardRuleTable.active,
      itemId: itemTable.id,
      itemNumber: itemTable.number,
      itemRevision: itemTable.revision,
      itemName: itemTable.name,
      categoryId: itemCategoryTable.id,
      categoryName: itemCategoryTable.name,
    })
    .from(guardRuleTable)
    .leftJoin(itemTable, eq(itemTable.id, guardRuleTable.itemId))
    .leftJoin(
      itemCategoryTable,
      eq(itemCategoryTable.id, guardRuleTable.categoryId),
    )
    .where(
      and(
        eq(guardRuleTable.workspaceId, workspaceId),
        eq(guardRuleTable.kind, "storage"),
      ),
    )
    .orderBy(asc(sql`lower(${guardRuleTable.name})`), asc(guardRuleTable.id));
  // The workspace's list of types, to choose from.
  const types = await db
    .select({ type: inventoryStorageTypeTable.name })
    .from(inventoryStorageTypeTable)
    .where(eq(inventoryStorageTypeTable.workspaceId, workspaceId));
  return {
    rules: rows.map((row) => ({
      id: row.id,
      name: row.name,
      storageTypes: row.storageTypes,
      severity: row.severity,
      active: row.active,
      item:
        row.itemId && row.itemNumber
          ? {
              id: row.itemId,
              label: stockItemLabel({
                number: row.itemNumber,
                revision: row.itemRevision ?? "",
              }),
              name: row.itemName ?? "",
            }
          : null,
      category:
        row.categoryId && row.categoryName
          ? { id: row.categoryId, name: row.categoryName }
          : null,
    })),
    storageTypes: types.map((row) => row.type).sort(),
  };
}

async function assertRuleTarget(
  executor: Executor,
  workspaceId: string,
  input: { itemId?: string | null; categoryId?: string | null },
) {
  if (Boolean(input.itemId) === Boolean(input.categoryId)) {
    throw bad("Choose either an item or a category");
  }
  if (input.itemId) {
    const [item] = await executor
      .select({ id: itemTable.id })
      .from(itemTable)
      .where(
        and(
          eq(itemTable.id, input.itemId),
          eq(itemTable.workspaceId, workspaceId),
        ),
      );
    if (!item) throw notFound("Item not found");
  }
  if (input.categoryId) {
    const [category] = await executor
      .select({ id: itemCategoryTable.id })
      .from(itemCategoryTable)
      .where(
        and(
          eq(itemCategoryTable.id, input.categoryId),
          eq(itemCategoryTable.workspaceId, workspaceId),
        ),
      );
    if (!category) throw notFound("Category not found");
  }
}

const cleanTypes = (types: readonly string[]) => [
  ...new Set(types.filter((type) => type.trim()).map(storageTypeName)),
];

export const MAX_RULES = 200;

export async function createStorageRule(call: Caller, input: StorageRuleInput) {
  const { workspaceId, userId } = call;
  await assertRuleTarget(db, workspaceId, input);
  const storageTypes = cleanTypes(input.storageTypes);
  if (storageTypes.length === 0) throw bad("storageTypes: name at least one");
  const [known] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(guardRuleTable)
    .where(eq(guardRuleTable.workspaceId, workspaceId));
  if ((known?.count ?? 0) >= MAX_RULES) {
    throw new HTTPException(409, {
      message: `A workspace has at most ${MAX_RULES} rules`,
    });
  }
  await listStorageTypeNames(db, workspaceId, storageTypes);
  await db.insert(guardRuleTable).values({
    workspaceId,
    kind: "storage",
    name: input.name.trim(),
    itemId: input.itemId || null,
    categoryId: input.categoryId || null,
    storageTypes,
    severity: input.severity,
    active: input.active ?? true,
    createdBy: userId,
  });
  await settingsChanged(call, ["rules"]);
  return listStorageRules(workspaceId);
}

const ruleIs = (workspaceId: string, ruleId: string) =>
  and(
    eq(guardRuleTable.id, ruleId),
    eq(guardRuleTable.workspaceId, workspaceId),
    eq(guardRuleTable.kind, "storage"),
  );

export async function updateStorageRule(
  call: Caller,
  ruleId: string,
  patch: Partial<StorageRuleInput>,
) {
  const { workspaceId } = call;
  const [rule] = await db
    .select()
    .from(guardRuleTable)
    .where(ruleIs(workspaceId, ruleId))
    .limit(1);
  if (!rule) throw notFound("Rule not found");
  const retarget = patch.itemId !== undefined || patch.categoryId !== undefined;
  if (retarget) {
    await assertRuleTarget(db, workspaceId, patch);
  }
  const storageTypes = patch.storageTypes && cleanTypes(patch.storageTypes);
  if (storageTypes?.length === 0) throw bad("storageTypes: name at least one");
  if (storageTypes) await listStorageTypeNames(db, workspaceId, storageTypes);
  await db
    .update(guardRuleTable)
    .set({
      ...(patch.name === undefined ? {} : { name: patch.name.trim() }),
      ...(retarget
        ? {
            itemId: patch.itemId || null,
            categoryId: patch.categoryId || null,
          }
        : {}),
      ...(storageTypes ? { storageTypes } : {}),
      ...(patch.severity ? { severity: patch.severity } : {}),
      ...(patch.active === undefined ? {} : { active: patch.active }),
      updatedAt: new Date(),
    })
    .where(eq(guardRuleTable.id, rule.id));
  await settingsChanged(call, ["rules"]);
  return listStorageRules(workspaceId);
}

export async function deleteStorageRule(call: Caller, ruleId: string) {
  const [row] = await db
    .delete(guardRuleTable)
    .where(ruleIs(call.workspaceId, ruleId))
    .returning({ id: guardRuleTable.id });
  if (!row) throw notFound("Rule not found");
  await settingsChanged(call, ["rules"]);
  return listStorageRules(call.workspaceId);
}
