import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  type ExpiredPolicy,
  itemLotSettingsTable,
  itemTable,
  type LotPropertyType,
  lotPropertyTable,
  lotTable,
  numberSequenceTable,
  type ShelfLifeMode,
  unitTable,
} from "../database/schema";
import { loadStockItems } from "../inventory/catalog";
import {
  assertSequenceUpdate,
  previewNextNumber,
  type SequenceUpdate,
  updateSequence,
} from "../numbering/service";
import { recordEvent } from "../record-event";
import {
  assertPreflight,
  type PostingProblem,
  type Transaction,
} from "../utils/posting";
import { publishLotsChange } from "./platform";
import { loadLotProperties, loadLotSettings } from "./rules";
import {
  BATCH_SEQUENCE_KEY,
  itemLotSequence,
  SERIAL_SEQUENCE_KEY,
} from "./types";

// What one batch or serial item asks of its lots: shelf life, what happens
// when they expire, its own numbers, and properties to fill in. Part of the
// item master, so changing it takes item:update.

const ITEM_RECORD_TYPE = "item";
export const ITEM_LOT_SETTINGS_CHANGED = "lot_settings_changed";
export const MAX_LOT_PROPERTIES = 20;

type Ref = { workspaceId: string; itemId: string };

const notFound = () => new HTTPException(404, { message: "Item not found" });
const bad = (message: string) => new HTTPException(400, { message });

export async function itemLotSettings({ workspaceId, itemId }: Ref) {
  const [item] = await db
    .select({
      id: itemTable.id,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
      tracking: itemTable.tracking,
      unitCode: unitTable.code,
      unitDecimals: unitTable.decimals,
    })
    .from(itemTable)
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(
      and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!item) throw notFound();
  const [[own], settings, properties] = await Promise.all([
    db
      .select()
      .from(itemLotSettingsTable)
      .where(eq(itemLotSettingsTable.itemId, itemId))
      .limit(1),
    loadLotSettings(db, workspaceId),
    loadLotProperties(db, [itemId]),
  ]);
  const ownNumbers = own?.ownNumbers ?? false;
  const { prefix, suffix, padding, next, preview } = await previewNextNumber({
    workspaceId,
    sequenceKey: ownNumbers
      ? itemLotSequence(itemId)
      : item.tracking === "serial"
        ? SERIAL_SEQUENCE_KEY
        : BATCH_SEQUENCE_KEY,
  });
  return {
    item,
    shelfLifeMode: own?.shelfLifeMode ?? ("none" as const),
    shelfLifeDays: own?.shelfLifeDays ?? null,
    expiredPolicy: own?.expiredPolicy ?? null,
    nearExpiryDays: own?.nearExpiryDays ?? null,
    workspace: {
      expiredPolicy: settings.expiredPolicy,
      nearExpiryDays: settings.nearExpiryDays,
    },
    ownNumbers,
    expiryFromComponents: own?.expiryFromComponents ?? false,
    numbering: { prefix, suffix, padding, next, preview },
    properties: (properties.get(itemId) ?? []).map(
      ({ id, label, type, options, required }) => ({
        id,
        label,
        type,
        options,
        required,
      }),
    ),
  };
}

export type ItemLotSettingsPatch = {
  shelfLifeMode?: ShelfLifeMode;
  shelfLifeDays?: number | null;
  expiredPolicy?: ExpiredPolicy | null;
  nearExpiryDays?: number | null;
  ownNumbers?: boolean;
  expiryFromComponents?: boolean;
  /** The item's own sequence; only while it keeps its own numbers. */
  numbering?: SequenceUpdate;
};

const SETTING_FIELDS = [
  "shelfLifeMode",
  "shelfLifeDays",
  "expiredPolicy",
  "nearExpiryDays",
  "ownNumbers",
  "expiryFromComponents",
] as const;

async function writeItemHistory(
  tx: Transaction,
  ref: Ref,
  actorId: string,
  changed: string[],
) {
  await recordEvent(tx, {
    workspaceId: ref.workspaceId,
    recordType: ITEM_RECORD_TYPE,
    recordId: ref.itemId,
    action: ITEM_LOT_SETTINGS_CHANGED,
    actorId,
    changes: { changed },
  });
}

/** Sets what the caller names; a new shelf life counts for new lots only. */
export async function updateItemLotSettings(
  ref: Ref & { userId: string },
  patch: ItemLotSettingsPatch,
) {
  const { workspaceId, itemId, userId } = ref;
  const item = (await loadStockItems(db, workspaceId, [itemId])).get(itemId);
  if (!item) throw notFound();
  if (patch.numbering) assertSequenceUpdate(patch.numbering);
  const changed = await db.transaction(async (tx) => {
    await tx
      .insert(itemLotSettingsTable)
      .values({ itemId, workspaceId })
      .onConflictDoNothing();
    const [before] = await tx
      .select()
      .from(itemLotSettingsTable)
      .where(eq(itemLotSettingsTable.itemId, itemId))
      .for("update");
    if (!before) throw notFound();
    const after = {
      shelfLifeMode: patch.shelfLifeMode ?? before.shelfLifeMode,
      shelfLifeDays:
        patch.shelfLifeDays === undefined
          ? before.shelfLifeDays
          : patch.shelfLifeDays,
      expiredPolicy:
        patch.expiredPolicy === undefined
          ? before.expiredPolicy
          : patch.expiredPolicy,
      nearExpiryDays:
        patch.nearExpiryDays === undefined
          ? before.nearExpiryDays
          : patch.nearExpiryDays,
      ownNumbers: patch.ownNumbers ?? before.ownNumbers,
      expiryFromComponents:
        patch.expiryFromComponents ?? before.expiryFromComponents,
    };
    if (after.shelfLifeMode === "fixed" && !after.shelfLifeDays) {
      throw bad("shelfLifeDays: how many days does a lot last?");
    }
    if (patch.numbering && !after.ownNumbers) {
      throw bad("numbering: turn on own numbers for this item first");
    }
    if (after.ownNumbers && !before.ownNumbers) {
      // The first time its numbers start with the item's own number.
      await tx
        .insert(numberSequenceTable)
        .values({
          workspaceId,
          key: itemLotSequence(itemId),
          prefix: /[{}]/.test(item.number) ? "" : `${item.number}-`,
          suffix: "",
          padding: 5,
        })
        .onConflictDoNothing();
    }
    const fields = SETTING_FIELDS.filter(
      (field) => after[field] !== before[field],
    );
    if (fields.length > 0) {
      await tx
        .update(itemLotSettingsTable)
        .set({ ...after, updatedBy: userId, updatedAt: new Date() })
        .where(eq(itemLotSettingsTable.itemId, itemId));
    }
    const names: string[] = [
      ...fields,
      ...(patch.numbering ? ["numbers"] : []),
    ];
    if (names.length > 0) await writeItemHistory(tx, ref, userId, names);
    return names;
  });
  if (patch.numbering) {
    await updateSequence({
      workspaceId,
      sequenceKey: itemLotSequence(itemId),
      userId,
      update: patch.numbering,
    });
  }
  if (changed.length > 0) await publishLotsChange({ workspaceId, lotIds: [] });
}

export type LotPropertyInput = {
  /** One that is there already; left out for a new one. */
  id?: string;
  label: string;
  type: LotPropertyType;
  options?: string[];
  required?: boolean;
};

/**
 * The item's properties as the list says: in its order, those left out
 * removed. Lots keep what they were given, but a removed property no longer
 * shows, so that is asked first; a type never changes under its values.
 */
export async function saveLotProperties(
  ref: Ref & { userId: string },
  input: {
    properties: LotPropertyInput[];
    acknowledgedWarnings?: readonly string[];
  },
) {
  const { workspaceId, itemId, userId } = ref;
  const rows = input.properties.map((property) => ({
    ...property,
    label: property.label.trim(),
    options:
      property.type === "select"
        ? [
            ...new Set(
              (property.options ?? [])
                .map((option) => option.trim())
                .filter(Boolean),
            ),
          ]
        : [],
    required: property.required ?? false,
  }));
  const labels = new Set<string>();
  for (const { label, type, options } of rows) {
    const key = label.toLowerCase();
    if (labels.has(key)) throw bad(`properties: "${label}" is there twice`);
    labels.add(key);
    if (type === "select" && options.length === 0) {
      throw bad(`properties: "${label}" needs at least one choice`);
    }
  }
  await db.transaction(async (tx) => {
    // The item row keeps two editors of one list apart.
    const [item] = await tx
      .select({ id: itemTable.id })
      .from(itemTable)
      .where(
        and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
      )
      .for("no key update");
    if (!item) throw notFound();
    const before = (await loadLotProperties(tx, [itemId])).get(itemId) ?? [];
    const known = new Map(before.map((property) => [property.id, property]));
    const kept = new Set(rows.flatMap((row) => row.id ?? []));
    if (rows.some((row) => row.id && !known.has(row.id))) {
      throw bad("properties: one of them is gone. Load the list again");
    }
    const used = async (id: string) => {
      const [lot] = await tx
        .select({ lots: sql<number>`count(*)::int` })
        .from(lotTable)
        .where(
          and(
            eq(lotTable.itemId, itemId),
            sql`jsonb_exists(${lotTable.properties}, ${id})`,
          ),
        );
      return lot?.lots ?? 0;
    };
    const problems: PostingProblem[] = [];
    for (const { id, label } of before) {
      if (kept.has(id)) continue;
      const count = await used(id);
      if (count === 0) continue;
      problems.push({
        code: "lot_property_used",
        severity: "warn",
        message: `${count} lots have a value for "${label}". It no longer shows once the property is removed.`,
        values: { property: label, count },
        target: { type: "lot_property", id },
      });
    }
    for (const row of rows) {
      const was = row.id ? known.get(row.id) : undefined;
      if (!was || was.type === row.type || (await used(was.id)) === 0) continue;
      problems.push({
        code: "lot_property_type",
        severity: "block",
        message: `"${was.label}" has values on lots already, so its type can't change. Add a new property instead.`,
        values: { property: was.label },
        target: { type: "lot_property", id: was.id },
      });
    }
    assertPreflight(problems, input.acknowledgedWarnings);
    const ids = [...kept];
    await tx
      .delete(lotPropertyTable)
      .where(
        and(
          eq(lotPropertyTable.itemId, itemId),
          ids.length > 0 ? notInArray(lotPropertyTable.id, ids) : undefined,
        ),
      );
    if (ids.length > 0) {
      // Two labels may trade places; the index must not see them both.
      await tx
        .update(lotPropertyTable)
        .set({ label: sql`${lotPropertyTable.id}` })
        .where(inArray(lotPropertyTable.id, ids));
    }
    for (const [position, row] of rows.entries()) {
      const { label, type, options, required } = row;
      const values = { label, type, options, required, position };
      if (row.id) {
        await tx
          .update(lotPropertyTable)
          .set({ ...values, updatedAt: new Date() })
          .where(eq(lotPropertyTable.id, row.id));
      } else {
        await tx
          .insert(lotPropertyTable)
          .values({ ...values, workspaceId, itemId });
      }
    }
    await writeItemHistory(tx, ref, userId, ["properties"]);
  });
  await publishLotsChange({ workspaceId, lotIds: [] });
}

/** A new revision asks the same of its lots as the one it was made from. */
export async function carryLotSettings(
  tx: Transaction,
  input: { workspaceId: string; fromItemId: string; toItemId: string },
) {
  const { workspaceId, fromItemId, toItemId } = input;
  const [settings] = await tx
    .select()
    .from(itemLotSettingsTable)
    .where(eq(itemLotSettingsTable.itemId, fromItemId));
  if (settings) {
    const { updatedAt: _updatedAt, ...values } = settings;
    await tx
      .insert(itemLotSettingsTable)
      .values({ ...values, itemId: toItemId })
      .onConflictDoNothing();
  }
  const properties = await tx
    .select()
    .from(lotPropertyTable)
    .where(eq(lotPropertyTable.itemId, fromItemId));
  if (properties.length > 0) {
    await tx.insert(lotPropertyTable).values(
      properties.map(({ label, type, options, required, position }) => ({
        workspaceId,
        itemId: toItemId,
        label,
        type,
        options,
        required,
        position,
      })),
    );
  }
  const [sequence] = await tx
    .select()
    .from(numberSequenceTable)
    .where(
      and(
        eq(numberSequenceTable.workspaceId, workspaceId),
        eq(numberSequenceTable.key, itemLotSequence(fromItemId)),
      ),
    );
  if (!sequence) return;
  const { prefix, suffix, padding, next } = sequence;
  await tx
    .insert(numberSequenceTable)
    .values({
      workspaceId,
      key: itemLotSequence(toItemId),
      prefix,
      suffix,
      padding,
      next,
    })
    .onConflictDoNothing();
}
