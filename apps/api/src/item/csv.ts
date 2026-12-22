import { UNIT_CODE_MAX_LENGTH } from "@margaya/apps";
import { and, eq, inArray, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import db from "../database";
import {
  changeRequestTable,
  itemCategoryTable,
  itemMethodLineTable,
  itemMethodTable,
  itemTable,
  unitTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { itemsInStockUse } from "../inventory-stock/item-use";
import { FROZEN_CHANGE_STAGES, lockBomStructure } from "../item-method/lock";
import { diffFields } from "../record-event";
import {
  type CellProblem,
  type CheckedRow,
  cellProblem,
  type ImportCode,
  type ImportColumn,
  type ImportValues,
  type RecordImportDefinition,
  type RecordImportReport,
  runRecordImport,
  thrownProblem,
} from "../record-import";
import {
  type MissingLookup,
  type MissingLookups,
  missingLookups,
} from "../record-import/missing";
import type { CellValue } from "../task-export/encoders/cell";
import { createUnit, ensureStandardUnits } from "../unit/service";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { createCategory } from "./categories";
import {
  announceMethods,
  assertChangesNotFrozen,
  cleanName,
  cleanNumber,
  cleanRevision,
  cleanText,
  cleanUrl,
  createItemInTx,
  type ItemListQuery,
  type ItemRow,
  listConditions,
  listOrder,
  updateItemInTx,
} from "./items";
import { getItemSettings, type ItemSettings } from "./settings";
import {
  ITEM_KINDS,
  ITEM_REVISION_STATUSES,
  ITEM_SUPPLIES,
  ITEM_TRACKINGS,
  type ItemKind,
  type ItemRevisionStatus,
  type ItemSupply,
  type ItemTracking,
  LOT_TRACKINGS,
  MAX_DESCRIPTION,
  MAX_EXTERNAL_REF,
  MAX_IMPORT_ROWS,
} from "./types";

// Items as CSV. Export and import use the same columns, so an exported file
// imports back unchanged. Import, through the shared record-import service:
// - A row whose number, kind and revision match an item updates it (only
//   the columns the file has); without a kind, the number alone decides; a new number adds an item; an empty number
//   takes the next one (auto mode only).
// - A known number with an unknown revision is refused: revisions are made
//   on the item page, where their method is copied too.
// - Unit by code, category by name; both must exist.
// - Tracking offers none and quantity; status is read-only (export only).
// - On a released or obsolete revision, unit, supply and tracking change
//   only while release control is off; a unit that bills of materials use
//   changes only on the item page, where the warning can be answered.
// - Unit and tracking of an item with stock movements never change.

export const ITEM_CSV_COLUMNS = [
  "number",
  "revision",
  "kind",
  "name",
  "description",
  "unit",
  "supply",
  "tracking",
  "category",
  "status",
  "active",
  "external_ref",
  "external_url",
] as const;
type Column = (typeof ITEM_CSV_COLUMNS)[number];

export const COLUMNS: readonly ImportColumn<Column>[] = [
  { key: "number", aliases: ["part_number", "item_number", "code"] },
  { key: "revision", aliases: ["rev"] },
  { key: "kind", aliases: ["type"] },
  { key: "name", required: true, aliases: ["title", "short_description"] },
  { key: "description", aliases: ["long_description", "notes"] },
  { key: "unit", aliases: ["uom", "unit_of_measure", "unit_code"] },
  { key: "supply", aliases: ["replenishment", "how_supplied"] },
  { key: "tracking", aliases: ["tracking_type"] },
  { key: "category", aliases: ["group", "item_group"] },
  { key: "status", aliases: ["revision_status"] },
  { key: "active", yesNo: true },
  { key: "external_ref", aliases: ["external_id", "external_reference"] },
  { key: "external_url", aliases: ["external_link", "link", "url"] },
];

type Existing = ItemRow;

type Context = {
  workspaceId: string;
  userId: string;
  settings: ItemSettings;
  /** Batch and serial tracking can be chosen. */
  lotsOn: boolean;
  units: Map<string, string>;
  categories: Map<string, string>;
  /** key: lower(number)|kind|revision */
  items: Map<string, Existing>;
  /** lower(external_ref) -> the current revision that carries it. */
  byRef: Map<string, Existing>;
  /** lower(number) -> the kinds that use it. */
  kinds: Map<string, Set<ItemKind>>;
  /** Items that active or draft bills of materials use. */
  used: Set<string>;
  /** What stock, orders and planning hold on to. */
  stockUse: Awaited<ReturnType<typeof itemsInStockUse>>;
  /** Change requests in review or approved: what they made is frozen. */
  frozenChanges: Set<string>;
};

type Row = {
  existing: Existing | null;
  values: {
    number: string | null;
    revision: string;
    kind: ItemKind;
    name?: string;
    description?: string | null;
    unitId?: string;
    supply?: ItemSupply;
    tracking?: ItemTracking;
    categoryId?: string | null;
    active?: boolean;
    externalRef?: string | null;
    externalUrl?: string | null;
  };
  changes: Record<string, unknown>;
};

const token = (raw: string) =>
  raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

const KIND_ALIASES: Record<string, ItemKind> = {
  part: "part",
  material: "material",
  raw_material: "material",
  tool: "tool",
  consumable: "consumable",
  service: "service",
};
const SUPPLY_ALIASES: Record<string, ItemSupply> = {
  make: "make",
  made: "make",
  buy: "buy",
  bought: "buy",
  purchase: "buy",
  stock: "stock",
  from_stock: "stock",
};
const TRACKING_ALIASES: Record<string, ItemTracking> = {
  none: "none",
  untracked: "none",
  quantity: "quantity",
  inventory: "quantity",
  batch: "batch",
  lot: "batch",
  serial: "serial",
};
const YES = new Set(["true", "yes", "y", "1", "active"]);
const NO = new Set(["false", "no", "n", "0", "inactive"]);

const familyKey = (number: string, kind: string) =>
  `${number.toLowerCase()}|${kind}`;
const itemKey = (number: string, kind: string, revision: string) =>
  `${familyKey(number, kind)}|${revision.toLowerCase()}`;

/** Current revisions by external reference; a reference two items share is left out. */
export function externalRefIndex(items: readonly Existing[]) {
  const index = new Map<string, Existing | null>();
  for (const item of items) {
    const ref = item.externalRef?.trim().toLowerCase();
    if (!ref || !item.isCurrentRevision) continue;
    index.set(ref, index.has(ref) ? null : item);
  }
  return new Map(
    [...index].flatMap(([ref, item]) => (item ? [[ref, item] as const] : [])),
  );
}

/** A unit or category the import makes first, until it has its id. */
const NEW_LOOKUP = "new:";

/** A code a new unit may have: short, without spaces. */
const isNewUnitCode = (raw: string) =>
  /^\S+$/.test(raw.trim()) && raw.trim().length <= UNIT_CODE_MAX_LENGTH;

function definition(
  userId: string,
  missing: MissingLookups = missingLookups({
    createMissing: false,
    allowed: {},
  }),
): RecordImportDefinition<Column, Row, Context> {
  return {
    columns: COLUMNS,
    maxRows: MAX_IMPORT_ROWS,
    rowKey: (cells) =>
      cells.number.trim()
        ? itemKey(
            cells.number.trim(),
            KIND_ALIASES[token(cells.kind)] ?? "",
            cells.revision.trim() === "0" ? "" : cells.revision.trim(),
          )
        : null,
    prepare: async (workspaceId) => {
      await ensureStandardUnits(workspaceId);
      const [
        settings,
        units,
        categories,
        items,
        used,
        frozen,
        stockUse,
        lotsOn,
      ] = await Promise.all([
        getItemSettings(workspaceId),
        db
          .select({ id: unitTable.id, code: unitTable.code })
          .from(unitTable)
          .where(eq(unitTable.workspaceId, workspaceId)),
        db
          .select({ id: itemCategoryTable.id, name: itemCategoryTable.name })
          .from(itemCategoryTable)
          .where(eq(itemCategoryTable.workspaceId, workspaceId)),
        db
          .select()
          .from(itemTable)
          .where(eq(itemTable.workspaceId, workspaceId)),
        db
          .selectDistinct({ id: itemMethodLineTable.componentItemId })
          .from(itemMethodLineTable)
          .innerJoin(
            itemMethodTable,
            eq(itemMethodTable.id, itemMethodLineTable.methodId),
          )
          .where(
            and(
              eq(itemMethodLineTable.workspaceId, workspaceId),
              ne(itemMethodTable.status, "archived"),
            ),
          ),
        db
          .select({ id: changeRequestTable.id })
          .from(changeRequestTable)
          .where(
            and(
              eq(changeRequestTable.workspaceId, workspaceId),
              inArray(changeRequestTable.stage, [...FROZEN_CHANGE_STAGES]),
            ),
          ),
        itemsInStockUse(db, workspaceId),
        isWorkspaceAppEnabled(workspaceId, "lots"),
      ]);
      const kinds = new Map<string, Set<ItemKind>>();
      for (const item of items) {
        const key = item.number.toLowerCase();
        kinds.set(key, (kinds.get(key) ?? new Set()).add(item.kind));
      }
      return {
        workspaceId,
        userId,
        settings,
        units: new Map(units.map((unit) => [unit.code.toLowerCase(), unit.id])),
        categories: new Map(
          categories.map((category) => [
            category.name.toLowerCase(),
            category.id,
          ]),
        ),
        items: new Map(
          items.map((item) => [
            itemKey(item.number, item.kind, item.revision),
            item,
          ]),
        ),
        byRef: externalRefIndex(items),
        kinds,
        used: new Set(used.map((row) => row.id)),
        frozenChanges: new Set(frozen.map((row) => row.id)),
        stockUse,
        lotsOn,
      };
    },
    check: (cells, context, present) => {
      const problems: CellProblem[] = [];
      const fail = (
        column: Column | null,
        code: ImportCode,
        values?: ImportValues,
      ) => {
        problems.push(cellProblem(column, code, values));
      };
      const attempt = <T>(column: Column, run: () => T): T | undefined => {
        try {
          return run();
        } catch (error) {
          problems.push(thrownProblem(column, error));
          return undefined;
        }
      };

      // Without a kind the number decides: the kind that already uses it,
      // else a new part. A number several kinds use needs the column.
      const kindRaw = token(cells.kind);
      const known = [
        ...(context.kinds.get(cells.number.trim().toLowerCase()) ?? []),
      ];
      const kind = kindRaw
        ? KIND_ALIASES[kindRaw]
        : known.length > 1
          ? undefined
          : (known[0] ?? "part");
      if (!kind && !kindRaw) {
        fail("kind", "kind_needed", { number: cells.number.trim() });
      } else if (!kind) {
        fail("kind", "one_of", { options: ITEM_KINDS.join(", ") });
      }
      const number = cells.number
        ? (attempt("number", () => cleanNumber(cells.number)) ?? null)
        : null;
      if (!number && context.settings.numberMode === "manual") {
        fail("number", "item_number_required");
      }
      const revision =
        attempt("revision", () => cleanRevision(cells.revision)) ?? "";
      // No number: a known external reference names the item instead, so
      // a file from another system imports again without duplicates.
      const existing =
        number && kind
          ? (context.items.get(itemKey(number, kind, revision)) ?? null)
          : !number && present.has("external_ref") && cells.external_ref.trim()
            ? (context.byRef.get(cells.external_ref.trim().toLowerCase()) ??
              null)
            : null;
      if (
        !existing &&
        number &&
        kind &&
        context.kinds.get(number.toLowerCase())?.has(kind)
      ) {
        fail("revision", "revision_not_by_import");
      }

      const values: Row["values"] = {
        number,
        revision,
        kind: kind ?? "part",
      };
      const has = (column: Column) =>
        present.has(column) && (cells[column] !== "" || existing);
      if (present.has("name")) {
        const name = attempt("name", () => cleanName(cells.name));
        if (name) values.name = name;
      }
      if (has("description")) {
        values.description = attempt("description", () =>
          cleanText(cells.description, "description", MAX_DESCRIPTION),
        );
      }
      if (present.has("unit") && cells.unit) {
        const unitId = context.units.get(cells.unit.trim().toLowerCase());
        if (unitId) values.unitId = unitId;
        else if (!isNewUnitCode(cells.unit)) {
          fail("unit", "not_found", { value: cells.unit });
        } else {
          const problem = missing.note("unit", cells.unit, "unit");
          if (problem) problems.push(problem);
          else values.unitId = NEW_LOOKUP + missing.key("unit", cells.unit);
        }
      }
      if (present.has("supply") && cells.supply) {
        const supply = SUPPLY_ALIASES[token(cells.supply)];
        if (!supply) {
          fail("supply", "one_of", { options: ITEM_SUPPLIES.join(", ") });
        } else values.supply = supply;
      }
      if (present.has("tracking") && cells.tracking) {
        const tracking = TRACKING_ALIASES[token(cells.tracking)];
        if (!tracking) {
          fail("tracking", "one_of", { options: ITEM_TRACKINGS.join(", ") });
        } else if (
          LOT_TRACKINGS.includes(tracking) &&
          !context.lotsOn &&
          existing?.tracking !== tracking
        ) {
          fail("tracking", "tracking_needs_lots");
        } else if (kind === "service" && tracking !== "none") {
          fail("tracking", "service_not_tracked");
        } else values.tracking = tracking;
      }
      if (has("category")) {
        if (!cells.category) values.categoryId = null;
        else {
          const categoryId = context.categories.get(
            cells.category.trim().toLowerCase(),
          );
          if (categoryId) values.categoryId = categoryId;
          else {
            const problem = missing.note(
              "category",
              cells.category,
              "category",
            );
            if (problem) problems.push(problem);
            else {
              values.categoryId =
                NEW_LOOKUP + missing.key("category", cells.category);
            }
          }
        }
      }
      if (present.has("active") && cells.active) {
        const flag = cells.active.trim().toLowerCase();
        if (YES.has(flag)) values.active = true;
        else if (NO.has(flag)) values.active = false;
        else fail("active", "yes_no");
      }
      if (present.has("status") && cells.status) {
        const status = token(cells.status) as ItemRevisionStatus;
        if (!(ITEM_REVISION_STATUSES as readonly string[]).includes(status)) {
          fail("status", "one_of", {
            options: ITEM_REVISION_STATUSES.join(", "),
          });
        } else if (status !== (existing?.revisionStatus ?? "draft")) {
          fail("status", "status_not_by_import");
        }
      }
      if (has("external_ref")) {
        values.externalRef = attempt("external_ref", () =>
          cleanText(cells.external_ref, "externalRef", MAX_EXTERNAL_REF),
        );
      }
      if (has("external_url")) {
        values.externalUrl = attempt("external_url", () =>
          cleanUrl(cells.external_url),
        );
      }
      // An empty name cell was refused already, above.
      const named = problems.some((problem) => problem.column === "name");
      if (!existing && !values.name && !named) fail("name", "required");
      if (problems.length > 0) return { ok: false, problems };

      if (!existing) {
        return {
          ok: true,
          action: "create",
          value: { existing, values, changes: {} },
        };
      }
      const { number: _n, revision: _r, kind: _k, ...patch } = values;
      const changes = diffFields(
        existing as unknown as Record<string, unknown>,
        { ...existing, ...patch } as unknown as Record<string, unknown>,
        Object.keys(patch),
      );
      if (Object.keys(changes).length === 0) {
        return {
          ok: true,
          action: "skip",
          value: { existing, values, changes },
        };
      }
      // The rules of a single edit that an import can't ask about.
      const refused =
        existing.createdByChangeId &&
        context.frozenChanges.has(existing.createdByChangeId)
          ? cellProblem(null, "item_frozen")
          : "active" in changes &&
              values.active &&
              existing.createdByChangeId &&
              existing.revisionStatus === "draft"
            ? cellProblem("active", "active_with_change")
            : "unitId" in changes && context.used.has(existing.id)
              ? cellProblem("unit", "unit_in_boms")
              : ("unitId" in changes || "tracking" in changes) &&
                  context.stockUse.moved.has(existing.id)
                ? cellProblem(
                    "unitId" in changes ? "unit" : "tracking",
                    "item_in_stock_use",
                  )
                : "unitId" in changes &&
                    context.stockUse.unitUsed.has(existing.id)
                  ? cellProblem("unit", "unit_in_use")
                  : null;
      if (refused) return { ok: false, problems: [refused] };
      const engineering = ["unitId", "supply", "tracking"].filter(
        (key) => key in changes,
      );
      if (
        engineering.length > 0 &&
        existing.revisionStatus !== "draft" &&
        context.settings.releaseControl !== "off"
      ) {
        return {
          ok: false,
          problems: [cellProblem(null, "revision_released")],
        };
      }
      return {
        ok: true,
        action: "update",
        value: { existing, values, changes },
      };
    },
    commit: async (rows: CheckedRow<Row>[], context) => {
      let created = 0;
      let updated = 0;
      const methodIds: string[] = [];
      // Made through their own settings functions, before the items: a
      // failed write after this keeps them, as if typed in by hand.
      const made = await createMissingLookups(context, missing);
      const madeId = (id: string) => made.get(id.slice(NEW_LOOKUP.length));
      for (const { value } of rows) {
        const { unitId, categoryId } = value.values;
        if (unitId?.startsWith(NEW_LOOKUP)) {
          value.values.unitId = madeId(unitId);
        }
        if (categoryId?.startsWith(NEW_LOOKUP)) {
          value.values.categoryId = madeId(categoryId) ?? null;
        }
      }
      await db.transaction(async (tx) => {
        // Every lock an update takes, in its order and before any item row:
        // owning change requests, then the BOM structure.
        await assertChangesNotFrozen(
          tx,
          rows.map(({ value }) => value.existing?.createdByChangeId ?? null),
        );
        await lockBomStructure(tx, context.workspaceId);
        for (const { value } of rows) {
          if (!value.existing) {
            await createItemInTx(
              tx,
              {
                workspaceId: context.workspaceId,
                userId: context.userId,
                number: value.values.number,
                revision: value.values.revision,
                kind: value.values.kind,
                name: value.values.name ?? "",
                description: value.values.description ?? null,
                unitId: value.values.unitId ?? null,
                supply: value.values.supply,
                tracking: value.values.tracking,
                categoryId: value.values.categoryId ?? null,
                active: value.values.active,
                externalRef: value.values.externalRef ?? null,
                externalUrl: value.values.externalUrl ?? null,
              },
              context.settings,
            );
            created += 1;
            continue;
          }
          const { number: _n, revision: _r, kind: _k, ...patch } = value.values;
          // Through the one update path: rows are read again under their
          // lock, so a change made since the check is never written over
          // unseen, and BOM lines follow. Turning a used item off was asked
          // for by the file; it is recorded like an acknowledged warning.
          const result = await updateItemInTx(tx, {
            item: value.existing,
            userId: context.userId,
            patch,
            settings: context.settings,
            acknowledgedWarnings: ["item_still_used"],
            history: { imported: true },
          });
          methodIds.push(...result.methodIds);
          if (result.changed.length > 0) updated += 1;
        }
      });
      await announceMethods(context.workspaceId, methodIds, context.userId);
      if (created + updated > 0) {
        await publishEvent("item.imported", {
          workspaceId: context.workspaceId,
          userId: context.userId,
          created,
          updated,
        });
      }
      return { created, updated };
    },
  };
}

/** Makes the units and categories the file names that are missing. */
async function createMissingLookups(context: Context, missing: MissingLookups) {
  const made = new Map<string, string>();
  for (const code of missing.toCreate("unit")) {
    const unit = await createUnit({
      workspaceId: context.workspaceId,
      userId: context.userId,
      code: code.trim(),
      name: code,
      dimension: "count",
    });
    made.set(missing.key("unit", code), unit.id);
  }
  for (const name of missing.toCreate("category")) {
    const category = await createCategory({
      workspaceId: context.workspaceId,
      userId: context.userId,
      fields: { name },
    });
    made.set(missing.key("category", name), category.id);
  }
  return made;
}

export async function importItems(input: {
  workspaceId: string;
  userId: string;
  csv: string;
  dryRun?: boolean;
  /** Make the units and categories the file names that don't exist yet. */
  createMissing?: boolean;
  allowed?: { unit: boolean; category: boolean };
}): Promise<RecordImportReport & { missing: MissingLookup[] }> {
  const missing = missingLookups({
    createMissing: input.createMissing ?? false,
    allowed: input.allowed ?? {},
  });
  const report = await runRecordImport(
    definition(input.userId, missing),
    input,
  );
  return { ...report, missing: missing.list() };
}

// --- export -----------------------------------------------------------------

const exportUnit = alias(unitTable, "item_export_unit");
const exportCategory = alias(itemCategoryTable, "item_export_category");

/** The list's filters from the export URL (unknown keys and values ignored). */
export function exportQuery(query: Record<string, string>): ItemListQuery {
  const pick = <T extends string>(
    value: string | undefined,
    allowed: readonly T[],
  ) =>
    value && (allowed as readonly string[]).includes(value)
      ? (value as T)
      : undefined;
  return {
    q: query.q?.slice(0, 200),
    kind: pick(query.kind, ITEM_KINDS),
    categoryId: query.categoryId || undefined,
    supply: pick(query.supply, ITEM_SUPPLIES),
    status: pick(query.status, ITEM_REVISION_STATUSES),
    active: pick(query.active, ["active", "inactive", "all"] as const),
    allRevisions: query.allRevisions === "true",
  };
}

export async function exportItemRows(
  workspaceId: string,
  query: Record<string, string>,
  limit: number,
): Promise<CellValue[][]> {
  const rows = await db
    .select({
      number: itemTable.number,
      revision: itemTable.revision,
      kind: itemTable.kind,
      name: itemTable.name,
      description: itemTable.description,
      unit: exportUnit.code,
      supply: itemTable.supply,
      tracking: itemTable.tracking,
      category: exportCategory.name,
      status: itemTable.revisionStatus,
      active: itemTable.active,
      externalRef: itemTable.externalRef,
      externalUrl: itemTable.externalUrl,
    })
    .from(itemTable)
    .innerJoin(exportUnit, eq(exportUnit.id, itemTable.unitId))
    .leftJoin(exportCategory, eq(exportCategory.id, itemTable.categoryId))
    .where(and(...listConditions(workspaceId, exportQuery(query))))
    .orderBy(...listOrder)
    .limit(limit);
  return rows.map((row) => [
    row.number,
    row.revision,
    row.kind,
    row.name,
    row.description,
    row.unit,
    row.supply,
    row.tracking,
    row.category,
    row.status,
    row.active ? "true" : "false",
    row.externalRef,
    row.externalUrl,
  ]);
}
