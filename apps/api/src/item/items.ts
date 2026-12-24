import {
  and,
  asc,
  eq,
  ilike,
  inArray,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  changeRequestTable,
  itemCategoryTable,
  itemMethodTable,
  itemSupersessionTable,
  itemTable,
  recordAttachmentTable,
  taskItemTable,
  taskTable,
  unitTable,
  userTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { itemStockProblems } from "../inventory-stock/item-use";
import {
  applySupplyToDrafts,
  liveUsesOf,
  stillUsedProblems,
  unitChangeProblems,
} from "../item-method/component-change";
import { jsonError } from "../item-method/errors";
import { FROZEN_CHANGE_STAGES, lockBomStructure } from "../item-method/lock";
import { publishMethodUpdated } from "../item-method/write";
import { notHiddenProject } from "../project/visibility";
import { diffFields } from "../record-event";
import { CodedError } from "../record-import/problems";
import { escapeLikePattern } from "../search/like-pattern";
import { ensureStandardUnits } from "../unit/service";
import {
  acknowledgementChanges,
  assertPreflight,
  type PostingProblem,
} from "../utils/posting";
import { assertReadAt } from "../utils/read-at";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import {
  nextItemNumber,
  raiseItemNumber,
  removeItemPlatformData,
  type Transaction,
  writeItemHistory,
} from "./platform";
import { getItemSettings, type ItemSettings } from "./settings";
import {
  DEFAULT_LIST_LIMIT,
  ENGINEERING_FIELDS,
  ITEM_RECORD_TYPE,
  type ItemKind,
  type ItemRevisionStatus,
  type ItemSupply,
  type ItemTracking,
  LOT_TRACKINGS,
  MAX_BULK_ITEMS,
  MAX_DESCRIPTION,
  MAX_EXTERNAL_REF,
  MAX_EXTERNAL_URL,
  MAX_ITEMS_PER_WORKSPACE,
  MAX_LIST_LIMIT,
  MAX_NAME,
  MAX_NUMBER,
  MAX_PROPERTIES,
  MAX_PROPERTY_KEY,
  MAX_PROPERTY_VALUE,
  MAX_REVISION,
} from "./types";

// The item master: one row per revision, the current one flagged. Writes
// keep these rules on the server for every caller (web, API keys, MCP,
// imports):
// - Number and kind never change after creation; (number, revision, kind)
//   is unique in the workspace, case-insensitively.
// - Tracking offers none or quantity only until the Lots app exists, and a
//   service is never tracked.
// - On a released or obsolete revision the engineering fields (unit, supply,
//   tracking) follow release control: off allows, warn asks for an
//   acknowledgement, enforce refuses. Descriptive fields stay editable.
// - Unit and tracking stay once stock moved: every stock figure is kept in
//   the item's unit (inventory-stock/item-use.ts). The unit also stays while
//   a draft or active BOM uses the item; the refusal names those BOMs.
// - Delete refuses an item that tasks or bills of materials still use, and
//   a released revision (mark it obsolete instead).

export type ItemRow = typeof itemTable.$inferSelect;

export const ITEM_NOT_FOUND =
  "Item not found, or not in a workspace you can reach";
export const CATEGORY_NOT_FOUND = "Category not found in this workspace";
export const UNIT_NOT_FOUND_HERE = "Unit not found in this workspace";
export const NUMBER_TAKEN =
  "Another item of this kind already uses this number and revision";
export const ITEM_IN_USE =
  "Tasks or bills of materials still use this item. Unlink it, or mark it inactive or obsolete instead.";
export const RELEASED_DELETE =
  "A released revision can't be deleted. Mark it obsolete instead.";
export const TRACKING_NEEDS_LOTS =
  "Batch and serial tracking need the Lots app. Turn it on first.";
export const SERVICE_TRACKING = "A service item is never tracked";

function pgCode(error: unknown): string | undefined {
  const cause = (error as { cause?: { code?: string }; code?: string }) ?? {};
  return cause.code ?? cause.cause?.code;
}

// --- cleaning -------------------------------------------------------------

export function cleanNumber(raw: string): string {
  const value = raw.trim();
  if (!value) throw new CodedError("required", {}, "number: required");
  if (value.length > MAX_NUMBER) {
    throw new CodedError(
      "too_long",
      { max: MAX_NUMBER },
      `number: at most ${MAX_NUMBER} characters`,
    );
  }
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses
  if (/[\u0000-\u001f]/.test(value)) {
    throw new CodedError("bad_characters", {}, "number: no control characters");
  }
  return value;
}

/** "0" and "" both mean the initial revision, stored as "". */
export function cleanRevision(raw: string | null | undefined): string {
  const value = (raw ?? "").trim();
  if (value === "0") return "";
  if (value.length > MAX_REVISION) {
    throw new CodedError(
      "too_long",
      { max: MAX_REVISION },
      `revision: at most ${MAX_REVISION} characters`,
    );
  }
  if (value && !/^[\p{L}\p{N}._-]+$/u.test(value)) {
    throw new CodedError(
      "bad_characters",
      {},
      "revision: letters, digits, dot, dash or underscore",
    );
  }
  return value;
}

export function cleanName(raw: string): string {
  const value = raw.trim().replace(/\s+/g, " ");
  if (!value) throw new CodedError("required", {}, "name: required");
  if (value.length > MAX_NAME) {
    throw new CodedError(
      "too_long",
      { max: MAX_NAME },
      `name: at most ${MAX_NAME} characters`,
    );
  }
  return value;
}

export function cleanText(
  raw: string | null | undefined,
  field: string,
  max: number,
): string | null {
  const value = (raw ?? "").trim();
  if (!value) return null;
  if (value.length > max) {
    throw new CodedError(
      "too_long",
      { max },
      `${field}: at most ${max} characters`,
    );
  }
  return value;
}

/** Only http(s) links; anything else could run script when clicked. */
export function cleanUrl(raw: string | null | undefined): string | null {
  const value = cleanText(raw, "externalUrl", MAX_EXTERNAL_URL);
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new CodedError("not_url", {}, "externalUrl: not a link");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new CodedError(
      "not_url",
      {},
      "externalUrl: only http and https links",
    );
  }
  return url.toString();
}

export function cleanProperties(
  raw: Record<string, string> | null | undefined,
): Record<string, string> {
  const entries = Object.entries(raw ?? {});
  if (entries.length > MAX_PROPERTIES) {
    throw new HTTPException(400, {
      message: `properties: at most ${MAX_PROPERTIES}`,
    });
  }
  const out: Record<string, string> = {};
  for (const [key, value] of entries) {
    const k = key.trim();
    if (!k || k.length > MAX_PROPERTY_KEY) {
      throw new HTTPException(400, {
        message: `properties: keys are 1 to ${MAX_PROPERTY_KEY} characters`,
      });
    }
    const v = String(value ?? "").trim();
    if (v.length > MAX_PROPERTY_VALUE) {
      throw new HTTPException(400, {
        message: `properties: values are at most ${MAX_PROPERTY_VALUE} characters`,
      });
    }
    out[k] = v;
  }
  return out;
}

/** As the column stores it, so an unchanged weight reads as unchanged. */
function cleanWeight(value: number | null | undefined): string | null {
  if (value == null) return null;
  const stored = value.toFixed(6);
  if (Number(stored) <= 0) {
    throw new HTTPException(400, { message: "weightKg: too small" });
  }
  return stored;
}

/** A service is never tracked. */
export function assertTracking(kind: ItemKind, tracking: ItemTracking) {
  if (kind === "service" && tracking !== "none") {
    throw new HTTPException(400, { message: SERVICE_TRACKING });
  }
}

/** Batch and serial numbers are only there while the Lots app is on. */
async function trackingOffered(workspaceId: string, tracking: ItemTracking) {
  return (
    !LOT_TRACKINGS.includes(tracking) ||
    (await isWorkspaceAppEnabled(workspaceId, "lots"))
  );
}

async function assertTrackingOffered(
  workspaceId: string,
  tracking: ItemTracking,
) {
  if (!(await trackingOffered(workspaceId, tracking))) {
    throw new HTTPException(400, { message: TRACKING_NEEDS_LOTS });
  }
}

// --- lookups --------------------------------------------------------------

export async function loadItem(
  itemId: string,
  reader: Pick<typeof db, "select"> = db,
): Promise<ItemRow | null> {
  const [row] = await reader
    .select()
    .from(itemTable)
    .where(eq(itemTable.id, itemId))
    .limit(1);
  return row ?? null;
}

export async function assertUnitInWorkspace(
  reader: Pick<typeof db, "select">,
  workspaceId: string,
  unitId: string,
) {
  const [unit] = await reader
    .select({ id: unitTable.id, active: unitTable.active })
    .from(unitTable)
    .where(
      and(eq(unitTable.id, unitId), eq(unitTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!unit) throw new HTTPException(400, { message: UNIT_NOT_FOUND_HERE });
  return unit;
}

export async function loadCategoryInWorkspace(
  reader: Pick<typeof db, "select">,
  workspaceId: string,
  categoryId: string,
) {
  const [category] = await reader
    .select()
    .from(itemCategoryTable)
    .where(
      and(
        eq(itemCategoryTable.id, categoryId),
        eq(itemCategoryTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!category) throw new HTTPException(400, { message: CATEGORY_NOT_FOUND });
  return category;
}

/**
 * The workspace's "each" unit, if any: the seeded standard one, or a unit the
 * workspace made itself with that code (those have no standard code).
 */
async function defaultUnitId(
  reader: Pick<typeof db, "select">,
  workspaceId: string,
): Promise<string | null> {
  const [row] = await reader
    .select({ id: unitTable.id })
    .from(unitTable)
    .where(
      and(
        eq(unitTable.workspaceId, workspaceId),
        eq(unitTable.active, true),
        or(
          sql`lower(${unitTable.standardCode}) in ('ea', 'each', 'pcs')`,
          sql`lower(${unitTable.code}) in ('ea', 'each', 'pcs')`,
        ),
      ),
    )
    .orderBy(sql`${unitTable.standardCode} is null`, asc(unitTable.code))
    .limit(1);
  return row?.id ?? null;
}

// --- summaries ------------------------------------------------------------

const unitAlias = alias(unitTable, "item_unit");
const categoryAlias = alias(itemCategoryTable, "item_category_ref");

/**
 * True when a supersession covers the item's number and kind (whichever
 * revision it was set on): new use of it warns.
 */
const supersededSql = sql<boolean>`exists (
  select 1 from ${itemSupersessionTable}
  join ${itemTable} as "item_superseded_pred"
    on "item_superseded_pred"."id" = ${itemSupersessionTable.predecessorItemId}
  where "item_superseded_pred"."workspace_id" = ${itemTable.workspaceId}
    and lower("item_superseded_pred"."number") = lower(${itemTable.number})
    and "item_superseded_pred"."kind" = ${itemTable.kind}
)`;

const summarySelection = {
  id: itemTable.id,
  workspaceId: itemTable.workspaceId,
  number: itemTable.number,
  revision: itemTable.revision,
  isCurrentRevision: itemTable.isCurrentRevision,
  kind: itemTable.kind,
  name: itemTable.name,
  supply: itemTable.supply,
  tracking: itemTable.tracking,
  active: itemTable.active,
  revisionStatus: itemTable.revisionStatus,
  thumbnailFileId: itemTable.thumbnailFileId,
  createdByChangeId: itemTable.createdByChangeId,
  createdAt: itemTable.createdAt,
  updatedAt: itemTable.updatedAt,
  unitId: unitAlias.id,
  unitCode: unitAlias.code,
  unitName: unitAlias.name,
  categoryId: categoryAlias.id,
  categoryName: categoryAlias.name,
  superseded: supersededSql,
};

type SummaryRow = {
  id: string;
  workspaceId: string;
  number: string;
  revision: string;
  isCurrentRevision: boolean;
  kind: ItemKind;
  name: string;
  supply: ItemSupply;
  tracking: ItemTracking;
  active: boolean;
  revisionStatus: ItemRevisionStatus;
  thumbnailFileId: string | null;
  createdByChangeId: string | null;
  createdAt: Date;
  updatedAt: Date;
  unitId: string;
  unitCode: string;
  unitName: string;
  categoryId: string | null;
  categoryName: string | null;
  superseded: boolean;
};

export function shapeSummary(row: SummaryRow) {
  return {
    id: row.id,
    number: row.number,
    revision: row.revision,
    isCurrentRevision: row.isCurrentRevision,
    kind: row.kind,
    name: row.name,
    supply: row.supply,
    tracking: row.tracking,
    active: row.active,
    revisionStatus: row.revisionStatus,
    thumbnailFileId: row.thumbnailFileId,
    fromChange: Boolean(row.createdByChangeId),
    superseded: Boolean(row.superseded),
    unit: { id: row.unitId, code: row.unitCode, name: row.unitName },
    category: row.categoryId
      ? { id: row.categoryId, name: row.categoryName ?? "" }
      : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
export type ItemSummary = ReturnType<typeof shapeSummary>;

function selectSummaries(where: SQL | undefined) {
  return db
    .select(summarySelection)
    .from(itemTable)
    .innerJoin(unitAlias, eq(unitAlias.id, itemTable.unitId))
    .leftJoin(categoryAlias, eq(categoryAlias.id, itemTable.categoryId))
    .where(where);
}

export async function itemSummaries(
  workspaceId: string,
  ids: readonly string[],
): Promise<Map<string, ItemSummary>> {
  if (ids.length === 0) return new Map();
  const rows = (await selectSummaries(
    and(
      eq(itemTable.workspaceId, workspaceId),
      inArray(itemTable.id, [...ids]),
    ),
  )) as SummaryRow[];
  return new Map(rows.map((row) => [row.id, shapeSummary(row)]));
}

// --- list -----------------------------------------------------------------

export type ItemListQuery = {
  q?: string;
  kind?: ItemKind;
  categoryId?: string;
  supply?: ItemSupply;
  status?: ItemRevisionStatus;
  active?: "active" | "inactive" | "all";
  /** Every revision instead of only the current one. */
  allRevisions?: boolean;
  /**
   * Also the unreleased parts and revisions this change request made, for
   * the component picker of its own drafts.
   */
  changeId?: string;
  cursor?: string;
  limit?: number;
};

type Cursor = { n: string; k: string; r: string; i: string };

function encodeCursor(row: SummaryRow): string {
  const value: Cursor = {
    n: row.number.toLowerCase(),
    k: row.kind,
    r: row.revision,
    i: row.id,
  };
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function decodeCursor(raw: string): Cursor {
  try {
    const value = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (
      value &&
      typeof value.n === "string" &&
      typeof value.k === "string" &&
      typeof value.r === "string" &&
      typeof value.i === "string"
    ) {
      return value as Cursor;
    }
  } catch {
    // fall through
  }
  throw new HTTPException(400, { message: "cursor: invalid" });
}

/** SQL conditions of a list query (also used by the CSV export). */
export function listConditions(
  workspaceId: string,
  query: Omit<ItemListQuery, "cursor" | "limit">,
): SQL[] {
  const conditions: SQL[] = [eq(itemTable.workspaceId, workspaceId)];
  const active = query.active ?? "active";
  const state = and(
    query.allRevisions ? undefined : eq(itemTable.isCurrentRevision, true),
    active === "all" ? undefined : eq(itemTable.active, active === "active"),
  );
  if (state) {
    const shown = query.changeId
      ? or(
          state,
          and(
            eq(itemTable.createdByChangeId, query.changeId),
            eq(itemTable.revisionStatus, "draft"),
          ),
        )
      : state;
    if (shown) conditions.push(shown);
  }
  const text = query.q?.trim();
  if (text) {
    const pattern = `%${escapeLikePattern(text)}%`;
    const match = or(
      ilike(itemTable.number, pattern),
      ilike(itemTable.name, pattern),
      ilike(itemTable.externalRef, pattern),
    );
    if (match) conditions.push(match);
  }
  if (query.kind) conditions.push(eq(itemTable.kind, query.kind));
  if (query.categoryId) {
    conditions.push(eq(itemTable.categoryId, query.categoryId));
  }
  if (query.supply) conditions.push(eq(itemTable.supply, query.supply));
  if (query.status) conditions.push(eq(itemTable.revisionStatus, query.status));
  return conditions;
}

export const listOrder = [
  asc(sql`lower(${itemTable.number})`),
  asc(itemTable.kind),
  asc(itemTable.revision),
  asc(itemTable.id),
];

export async function listItems(workspaceId: string, query: ItemListQuery) {
  const limit = Math.min(
    Math.max(query.limit ?? DEFAULT_LIST_LIMIT, 1),
    MAX_LIST_LIMIT,
  );
  const conditions = listConditions(workspaceId, query);
  if (query.cursor) {
    const after = decodeCursor(query.cursor);
    conditions.push(
      sql`(lower(${itemTable.number}), ${itemTable.kind}, ${itemTable.revision}, ${itemTable.id}) > (${after.n}, ${after.k}, ${after.r}, ${after.i})`,
    );
  }
  const rows = (await selectSummaries(and(...conditions))
    .orderBy(...listOrder)
    .limit(limit + 1)) as SummaryRow[];
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map(shapeSummary),
    nextCursor: rows.length > limit && last ? encodeCursor(last) : null,
  };
}

// --- detail ---------------------------------------------------------------

/** Every revision of the item's number and kind, newest first. */
export async function familyRevisions(
  item: Pick<ItemRow, "workspaceId" | "number" | "kind">,
) {
  return db
    .select({
      id: itemTable.id,
      revision: itemTable.revision,
      revisionStatus: itemTable.revisionStatus,
      isCurrentRevision: itemTable.isCurrentRevision,
      active: itemTable.active,
      createdByChangeId: itemTable.createdByChangeId,
      createdAt: itemTable.createdAt,
      releasedAt: itemTable.releasedAt,
    })
    .from(itemTable)
    .where(familyCondition(item))
    .orderBy(sql`${itemTable.createdAt} desc`, sql`${itemTable.id} desc`);
}

export function familyCondition(
  item: Pick<ItemRow, "workspaceId" | "number" | "kind">,
): SQL {
  return and(
    eq(itemTable.workspaceId, item.workspaceId),
    sql`lower(${itemTable.number}) = lower(${item.number})`,
    eq(itemTable.kind, item.kind),
  ) as SQL;
}

async function userName(userId: string | null) {
  if (!userId) return null;
  const [row] = await db
    .select({ id: userTable.id, name: userTable.name })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .limit(1);
  return row ?? null;
}

/** Whether the engineering fields of this revision are guarded. */
export function engineeringGuarded(item: Pick<ItemRow, "revisionStatus">) {
  return item.revisionStatus !== "draft";
}

/** The revision actions the item's state allows (permissions aside). */
export function allowedRevisionActions(
  item: Pick<ItemRow, "revisionStatus" | "createdByChangeId">,
): ("release" | "obsolete" | "new_revision" | "delete")[] {
  const actions: ("release" | "obsolete" | "new_revision" | "delete")[] = [
    "new_revision",
  ];
  // A part created by a change request is released by that change.
  const ownedByChange =
    Boolean(item.createdByChangeId) && item.revisionStatus === "draft";
  if (item.revisionStatus !== "released" && !ownedByChange) {
    actions.push("release");
  }
  if (item.revisionStatus === "released") actions.push("obsolete");
  if (item.revisionStatus !== "released") actions.push("delete");
  return actions;
}

/**
 * The item as its detail screen shows it. `hiddenProjectIds` are the
 * caller's restricted projects: tasks there are left out of taskCount.
 * `outdatedBomLines` comes from use-in-boms.ts, which builds on this file.
 */
export async function itemDetail(
  item: ItemRow,
  hiddenProjectIds: readonly string[],
  outdatedBomLines = 0,
) {
  const [summary] = [
    ...(await itemSummaries(item.workspaceId, [item.id])).values(),
  ];
  if (!summary) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  const [revisions, createdBy, releasedBy, settings, taskCount] =
    await Promise.all([
      familyRevisions(item),
      userName(item.createdBy),
      userName(item.releasedBy),
      getItemSettings(item.workspaceId),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(taskItemTable)
        .innerJoin(taskTable, eq(taskTable.id, taskItemTable.taskId))
        .where(
          and(
            eq(taskItemTable.itemId, item.id),
            notHiddenProject(taskTable.projectId, hiddenProjectIds),
          ),
        )
        .then((rows) => rows[0]?.count ?? 0),
    ]);
  return {
    ...summary,
    description: item.description,
    externalRef: item.externalRef,
    externalUrl: item.externalUrl,
    properties: item.properties ?? {},
    weightKg: item.weightKg === null ? null : Number(item.weightKg),
    createdByChangeId: item.createdByChangeId,
    createdBy,
    releasedAt: item.releasedAt,
    releasedBy,
    revisions: revisions.map((revision) => ({
      id: revision.id,
      revision: revision.revision,
      revisionStatus: revision.revisionStatus,
      isCurrentRevision: revision.isCurrentRevision,
      active: revision.active,
      fromChange: Boolean(revision.createdByChangeId),
      createdAt: revision.createdAt,
      releasedAt: revision.releasedAt,
    })),
    taskCount,
    outdatedBomLines,
    releaseControl: settings.releaseControl,
    engineeringLocked:
      engineeringGuarded(item) && settings.releaseControl === "enforce",
    allowedActions: allowedRevisionActions(item),
  };
}

// --- create ---------------------------------------------------------------

export type CreateItemInput = {
  workspaceId: string;
  userId: string | null;
  number?: string | null;
  revision?: string | null;
  kind: ItemKind;
  name: string;
  description?: string | null;
  unitId?: string | null;
  supply?: ItemSupply;
  tracking?: ItemTracking;
  categoryId?: string | null;
  active?: boolean;
  externalRef?: string | null;
  externalUrl?: string | null;
  properties?: Record<string, string> | null;
  weightKg?: number | null;
  /** A new part drafted by a change request: inactive until released. */
  createdByChangeId?: string | null;
};

const MAX_NUMBER_TRIES = 1000;

async function countItems(
  reader: Pick<typeof db, "select">,
  workspaceId: string,
) {
  const [row] = await reader
    .select({ count: sql<number>`count(*)::int` })
    .from(itemTable)
    .where(eq(itemTable.workspaceId, workspaceId));
  return row?.count ?? 0;
}

/**
 * The next sequence number no item uses. A typed or imported number may sit
 * ahead of the counter (after a prefix change, say); refusing would roll the
 * counter back and fail the same way for ever.
 */
async function freeItemNumber(tx: Transaction, workspaceId: string) {
  for (let tries = 0; tries < MAX_NUMBER_TRIES; tries++) {
    const number = await nextItemNumber(tx, workspaceId);
    const [taken] = await tx
      .select({ id: itemTable.id })
      .from(itemTable)
      .where(
        and(
          eq(itemTable.workspaceId, workspaceId),
          sql`lower(${itemTable.number}) = lower(${number})`,
        ),
      )
      .limit(1);
    if (!taken) return number;
  }
  throw new HTTPException(409, {
    message:
      "The next item numbers are all taken. Raise the counter in the numbering settings.",
  });
}

/**
 * Inserts an item inside `tx` with the workspace's rules: the number comes
 * from the sequence unless one is typed (manual mode needs one), category
 * defaults fill what the caller left out, and a typed number moves the
 * counter past it. Exported for change requests, which create new parts
 * inside their own transaction.
 */
export async function createItemInTx(
  tx: Transaction,
  input: CreateItemInput,
  settings?: ItemSettings,
): Promise<ItemRow> {
  const effective = settings ?? (await getItemSettings(input.workspaceId, tx));
  if ((await countItems(tx, input.workspaceId)) >= MAX_ITEMS_PER_WORKSPACE) {
    throw new HTTPException(409, {
      message: `A workspace holds at most ${MAX_ITEMS_PER_WORKSPACE} items`,
    });
  }
  const category = input.categoryId
    ? await loadCategoryInWorkspace(tx, input.workspaceId, input.categoryId)
    : null;
  const kind = input.kind;
  const unitId =
    input.unitId ??
    category?.defaultUnitId ??
    (await defaultUnitId(tx, input.workspaceId));
  if (!unitId) throw new HTTPException(400, { message: "unitId: required" });
  const unit = await assertUnitInWorkspace(tx, input.workspaceId, unitId);
  if (!unit.active && !input.unitId) {
    throw new HTTPException(400, { message: "unitId: the unit is turned off" });
  }
  const supply = input.supply ?? category?.defaultSupply ?? "buy";
  let tracking =
    input.tracking ??
    (kind === "service" ? "none" : (category?.defaultTracking ?? "none"));
  assertTracking(kind, tracking);
  if (input.tracking) {
    await assertTrackingOffered(input.workspaceId, tracking);
  } else if (!(await trackingOffered(input.workspaceId, tracking))) {
    // The category's choice, from when the app was on.
    tracking = "quantity";
  }

  const typed = input.number?.trim() ? cleanNumber(input.number) : null;
  if (!typed && effective.numberMode === "manual") {
    throw new HTTPException(400, {
      message: "number: required (numbers are typed in this workspace)",
    });
  }
  const number = typed ?? (await freeItemNumber(tx, input.workspaceId));
  const revision = cleanRevision(input.revision);
  const fromChange = input.createdByChangeId ?? null;
  // A new number starts its family as the current revision; a number that
  // already exists must use the revision route instead.
  const [existing] = await tx
    .select({ id: itemTable.id })
    .from(itemTable)
    .where(familyCondition({ workspaceId: input.workspaceId, number, kind }))
    .limit(1);
  if (existing) throw new HTTPException(409, { message: NUMBER_TAKEN });

  let row: ItemRow | undefined;
  try {
    [row] = await tx
      .insert(itemTable)
      .values({
        workspaceId: input.workspaceId,
        number,
        revision,
        isCurrentRevision: true,
        kind,
        name: cleanName(input.name),
        description: cleanText(
          input.description,
          "description",
          MAX_DESCRIPTION,
        ),
        unitId,
        supply,
        tracking,
        categoryId: category?.id ?? null,
        active: fromChange ? false : (input.active ?? true),
        revisionStatus: "draft",
        createdByChangeId: fromChange,
        externalRef: cleanText(
          input.externalRef,
          "externalRef",
          MAX_EXTERNAL_REF,
        ),
        externalUrl: cleanUrl(input.externalUrl),
        properties: cleanProperties(input.properties),
        weightKg: cleanWeight(input.weightKg),
        createdBy: input.userId,
        updatedBy: input.userId,
      })
      .returning();
  } catch (error) {
    if (pgCode(error) === "23505") {
      throw new HTTPException(409, { message: NUMBER_TAKEN });
    }
    throw error;
  }
  if (!row) throw new Error("The item was not saved");
  if (typed) await raiseItemNumber(tx, input.workspaceId, number);
  await writeItemHistory(tx, {
    workspaceId: input.workspaceId,
    itemId: row.id,
    action: "created",
    actorId: input.userId,
    changes: {
      number: row.number,
      revision: row.revision,
      kind: row.kind,
      name: row.name,
      ...(fromChange ? { changeRequestId: fromChange } : {}),
    },
  });
  return row;
}

export async function publishItemEvent(
  type:
    | "item.created"
    | "item.updated"
    | "item.deleted"
    | "item.revision_created"
    | "item.status_changed",
  row: Pick<ItemRow, "id" | "workspaceId" | "number" | "revision">,
  userId: string | null,
  extra: Record<string, unknown> = {},
) {
  // Ids, the number and changed field names only: never costs.
  await publishEvent(type, {
    workspaceId: row.workspaceId,
    itemId: row.id,
    number: row.number,
    revision: row.revision,
    userId,
    ...extra,
  });
}

export async function createItem(input: CreateItemInput) {
  // A new workspace's units are written on first use; an item needs one.
  await ensureStandardUnits(input.workspaceId);
  const row = await db.transaction((tx) => createItemInTx(tx, input));
  await publishItemEvent("item.created", row, input.userId, { kind: row.kind });
  return row;
}

// --- update ---------------------------------------------------------------

export type ItemPatch = {
  name?: string;
  description?: string | null;
  unitId?: string;
  supply?: ItemSupply;
  tracking?: ItemTracking;
  categoryId?: string | null;
  active?: boolean;
  externalRef?: string | null;
  externalUrl?: string | null;
  properties?: Record<string, string>;
  weightKg?: number | null;
  thumbnailFileId?: string | null;
};

/**
 * Problems a write of `fields` raises on this revision: inactive items and
 * unreleased new parts can't be re-activated by hand, and engineering
 * fields of a released or obsolete revision follow release control.
 */
export function engineeringProblems(
  item: Pick<ItemRow, "id" | "number" | "revision" | "revisionStatus">,
  fields: readonly string[],
  releaseControl: ItemSettings["releaseControl"],
): PostingProblem[] {
  const touched = fields.filter((field) =>
    (ENGINEERING_FIELDS as readonly string[]).includes(field),
  );
  if (touched.length === 0 || !engineeringGuarded(item)) return [];
  if (releaseControl === "off") return [];
  const label = item.revision
    ? `${item.number} rev ${item.revision}`
    : item.number;
  return [
    {
      code: "item_released",
      severity: releaseControl === "enforce" ? "block" : "warn",
      message:
        releaseControl === "enforce"
          ? `${label} is ${item.revisionStatus}. Create a new revision to change its unit, supply or tracking.`
          : `${label} is ${item.revisionStatus}. Changing its unit, supply or tracking affects work that uses it.`,
      values: {
        number: item.number,
        revision: item.revision,
        status: item.revisionStatus,
      },
      target: { type: ITEM_RECORD_TYPE, id: item.id },
    },
  ];
}

async function cleanPatch(
  tx: Transaction,
  item: ItemRow,
  patch: ItemPatch,
): Promise<Partial<typeof itemTable.$inferInsert>> {
  const values: Partial<typeof itemTable.$inferInsert> = {};
  if (patch.name !== undefined) values.name = cleanName(patch.name);
  if (patch.description !== undefined) {
    values.description = cleanText(
      patch.description,
      "description",
      MAX_DESCRIPTION,
    );
  }
  if (patch.unitId !== undefined) {
    await assertUnitInWorkspace(tx, item.workspaceId, patch.unitId);
    values.unitId = patch.unitId;
  }
  if (patch.supply !== undefined) values.supply = patch.supply;
  if (patch.tracking !== undefined) {
    assertTracking(item.kind, patch.tracking);
    if (patch.tracking !== item.tracking) {
      await assertTrackingOffered(item.workspaceId, patch.tracking);
    }
    values.tracking = patch.tracking;
  }
  if (patch.categoryId !== undefined) {
    values.categoryId = patch.categoryId
      ? (await loadCategoryInWorkspace(tx, item.workspaceId, patch.categoryId))
          .id
      : null;
  }
  if (patch.active !== undefined) {
    if (
      patch.active &&
      item.createdByChangeId &&
      item.revisionStatus === "draft"
    ) {
      throw new HTTPException(409, {
        message:
          "This part comes from a change request; it becomes active when the change is released.",
      });
    }
    values.active = patch.active;
  }
  if (patch.externalRef !== undefined) {
    values.externalRef = cleanText(
      patch.externalRef,
      "externalRef",
      MAX_EXTERNAL_REF,
    );
  }
  if (patch.externalUrl !== undefined)
    values.externalUrl = cleanUrl(patch.externalUrl);
  if (patch.properties !== undefined) {
    values.properties = cleanProperties(patch.properties);
  }
  if (patch.weightKg !== undefined) {
    values.weightKg = cleanWeight(patch.weightKg);
  }
  if (patch.thumbnailFileId !== undefined) {
    const fileId = patch.thumbnailFileId?.trim() || null;
    // Only a file of this item revision can be its picture.
    if (fileId) {
      const [file] = await tx
        .select({ id: recordAttachmentTable.id })
        .from(recordAttachmentTable)
        .where(
          and(
            eq(recordAttachmentTable.id, fileId),
            eq(recordAttachmentTable.workspaceId, item.workspaceId),
            eq(recordAttachmentTable.recordType, ITEM_RECORD_TYPE),
            eq(recordAttachmentTable.recordId, item.id),
          ),
        )
        .limit(1);
      if (!file) {
        throw new HTTPException(400, {
          message: "thumbnailFileId: not a file of this item",
        });
      }
    }
    values.thumbnailFileId = fileId;
  }
  return values;
}

/**
 * 409 CHANGE_FROZEN while a change request that minted one of the items is
 * in review or approved. Locks those change requests FOR SHARE, so call it
 * before locking the items (the order the method lock and release use).
 */
export async function assertChangesNotFrozen(
  tx: Transaction,
  changeRequestIds: readonly (string | null)[],
) {
  const ids = [
    ...new Set(changeRequestIds.filter((id): id is string => Boolean(id))),
  ].sort();
  if (ids.length === 0) return;
  const changes = await tx
    .select({ stage: changeRequestTable.stage })
    .from(changeRequestTable)
    .where(inArray(changeRequestTable.id, ids))
    .orderBy(asc(changeRequestTable.id))
    .for("share");
  const stage = changes.find((change) =>
    (FROZEN_CHANGE_STAGES as readonly string[]).includes(change.stage),
  )?.stage;
  if (stage) {
    throw jsonError(409, {
      code: "CHANGE_FROZEN",
      stage,
      message:
        "A change request in review or approved owns this item, so it is frozen. Send the change request back to draft to change it.",
    });
  }
}

const HISTORY_FIELDS = [
  "name",
  "description",
  "unitId",
  "supply",
  "tracking",
  "categoryId",
  "active",
  "externalRef",
  "externalUrl",
  "properties",
  "weightKg",
  "thumbnailFileId",
] as const;

/**
 * What a planned change of unit, supply or active state does to the BOMs
 * that use the item: the problems to answer first. Reads only.
 */
async function useProblems(
  tx: Transaction,
  item: ItemRow,
  values: Partial<typeof itemTable.$inferInsert>,
): Promise<PostingProblem[]> {
  const problems: PostingProblem[] = [];
  if (values.unitId && values.unitId !== item.unitId) {
    problems.push(...unitChangeProblems(item, await liveUsesOf(tx, item.id)));
  }
  problems.push(...(await itemStockProblems(tx, item, values)));
  if (values.active === false && item.active) {
    problems.push(...(await stillUsedProblems(tx, item)));
  }
  return problems;
}

/**
 * Carries a saved supply change to the BOM lines of the item. A unit change
 * never reaches a BOM line: it is refused while one uses the item.
 */
async function carryToLines(
  tx: Transaction,
  before: ItemRow,
  after: ItemRow,
): Promise<string[]> {
  return before.supply !== after.supply
    ? await applySupplyToDrafts(tx, after.id, after.supply)
    : [];
}

const touchesLines = (patch: ItemPatch) =>
  patch.unitId !== undefined || patch.supply !== undefined;

export type ItemUpdateResult = {
  row: ItemRow;
  changed: string[];
  /** Methods whose lines followed the item: announce them after commit. */
  methodIds: string[];
};

/**
 * Updates one item inside `tx` with every rule of an edit. Locks in the
 * order method writes use: the change request that made the item, the
 * workspace's BOM structure when lines may follow, then the item.
 */
export async function updateItemInTx(
  tx: Transaction,
  input: {
    item: ItemRow;
    userId: string;
    patch: ItemPatch;
    settings: ItemSettings;
    acknowledgedWarnings?: string[];
    history?: Record<string, unknown>;
    readAt?: string;
  },
): Promise<ItemUpdateResult> {
  // A part a change request minted is frozen with that change in review
  // or approved, as its draft methods are (item-method/lock.ts).
  await assertChangesNotFrozen(tx, [input.item.createdByChangeId]);
  if (touchesLines(input.patch)) {
    await lockBomStructure(tx, input.item.workspaceId);
  }
  const [locked] = await tx
    .select()
    .from(itemTable)
    .where(eq(itemTable.id, input.item.id))
    .for("update");
  if (!locked) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  assertReadAt(locked, input.readAt);
  if (locked.createdByChangeId !== input.item.createdByChangeId) {
    await assertChangesNotFrozen(tx, [locked.createdByChangeId]);
  }
  const values = await cleanPatch(tx, locked, input.patch);
  const changes = diffFields(
    locked as unknown as Record<string, unknown>,
    { ...locked, ...values } as unknown as Record<string, unknown>,
    HISTORY_FIELDS,
  );
  const changed = Object.keys(changes);
  if (changed.length === 0) return { row: locked, changed, methodIds: [] };
  const { acknowledged } = assertPreflight(
    [
      ...engineeringProblems(locked, changed, input.settings.releaseControl),
      ...(await useProblems(tx, locked, values)),
    ],
    input.acknowledgedWarnings,
  );
  const [updated] = await tx
    .update(itemTable)
    .set({ ...values, updatedBy: input.userId, updatedAt: new Date() })
    .where(eq(itemTable.id, locked.id))
    .returning();
  if (!updated) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  const methodIds = await carryToLines(tx, locked, updated);
  await writeItemHistory(tx, {
    workspaceId: locked.workspaceId,
    itemId: locked.id,
    action: "updated",
    actorId: input.userId,
    changes: { ...changes, ...input.history },
  });
  if (acknowledged.length > 0) {
    await writeItemHistory(tx, {
      workspaceId: locked.workspaceId,
      itemId: locked.id,
      action: "warnings_acknowledged",
      actorId: input.userId,
      changes: acknowledgementChanges(acknowledged),
    });
  }
  return { row: updated, changed, methodIds };
}

/** Tells open method editors that their lines followed an item's change. */
export async function announceMethods(
  workspaceId: string,
  methodIds: readonly string[],
  userId: string,
) {
  const ids = [...new Set(methodIds)];
  if (ids.length === 0) return;
  const rows = await db
    .select({ id: itemMethodTable.id, itemId: itemMethodTable.itemId })
    .from(itemMethodTable)
    .where(inArray(itemMethodTable.id, ids));
  for (const row of rows) {
    await publishMethodUpdated(workspaceId, row.itemId, row.id, userId);
  }
}

export async function updateItem(input: {
  item: ItemRow;
  userId: string;
  patch: ItemPatch;
  acknowledgedWarnings?: string[];
  /** The item's updatedAt when the caller read it. */
  readAt?: string;
}) {
  const settings = await getItemSettings(input.item.workspaceId);
  const { row, changed, methodIds } = await db.transaction((tx) =>
    updateItemInTx(tx, { ...input, settings }),
  );
  if (changed.length > 0) {
    await publishItemEvent("item.updated", row, input.userId, { changed });
    await announceMethods(row.workspaceId, methodIds, input.userId);
  }
  return row;
}

// --- bulk update ----------------------------------------------------------

export type BulkPatch = Pick<
  ItemPatch,
  "categoryId" | "supply" | "tracking" | "active"
>;

/**
 * Sets the same fields on up to MAX_BULK_ITEMS items in one transaction,
 * with the same rules as a single edit: one refusal and nothing is written.
 */
export async function bulkUpdateItems(input: {
  workspaceId: string;
  userId: string;
  itemIds: string[];
  patch: BulkPatch;
  acknowledgedWarnings?: string[];
}) {
  const ids = [...new Set(input.itemIds)];
  if (ids.length === 0) return { updated: 0 };
  if (ids.length > MAX_BULK_ITEMS) {
    throw new HTTPException(400, {
      message: `Update at most ${MAX_BULK_ITEMS} items at a time`,
    });
  }
  const settings = await getItemSettings(input.workspaceId);
  const updatedRows = await db.transaction(async (tx) => {
    // Parts of a change request in review or approved are frozen (see
    // updateItem); their change requests are locked before the items.
    const owners = await tx
      .select({ changeId: itemTable.createdByChangeId })
      .from(itemTable)
      .where(
        and(
          eq(itemTable.workspaceId, input.workspaceId),
          inArray(itemTable.id, ids),
        ),
      );
    const checked = owners.map((owner) => owner.changeId);
    await assertChangesNotFrozen(tx, checked);
    if (touchesLines(input.patch)) {
      await lockBomStructure(tx, input.workspaceId);
    }
    const rows = await tx
      .select()
      .from(itemTable)
      .where(
        and(
          eq(itemTable.workspaceId, input.workspaceId),
          inArray(itemTable.id, ids),
        ),
      )
      .orderBy(asc(itemTable.id))
      .for("update");
    if (rows.length !== ids.length) {
      throw new HTTPException(400, {
        message: "An item isn't in this workspace",
      });
    }
    await assertChangesNotFrozen(
      tx,
      rows
        .map((row) => row.createdByChangeId)
        .filter((id) => !checked.includes(id)),
    );
    const planned: {
      row: ItemRow;
      values: Partial<typeof itemTable.$inferInsert>;
      changes: Record<string, unknown>;
    }[] = [];
    const problems: PostingProblem[] = [];
    for (const row of rows) {
      const values = await cleanPatch(tx, row, input.patch);
      const changes = diffFields(
        row as unknown as Record<string, unknown>,
        { ...row, ...values } as unknown as Record<string, unknown>,
        HISTORY_FIELDS,
      );
      if (Object.keys(changes).length === 0) continue;
      problems.push(
        ...engineeringProblems(
          row,
          Object.keys(changes),
          settings.releaseControl,
        ),
        ...(await useProblems(tx, row, values)),
      );
      planned.push({ row, values, changes });
    }
    const { acknowledged } = assertPreflight(
      problems,
      input.acknowledgedWarnings,
    );
    const out: ItemUpdateResult[] = [];
    for (const plan of planned) {
      const [updated] = await tx
        .update(itemTable)
        .set({ ...plan.values, updatedBy: input.userId, updatedAt: new Date() })
        .where(eq(itemTable.id, plan.row.id))
        .returning();
      if (!updated) continue;
      const methodIds = await carryToLines(tx, plan.row, updated);
      await writeItemHistory(tx, {
        workspaceId: input.workspaceId,
        itemId: updated.id,
        action: "updated",
        actorId: input.userId,
        changes: { ...plan.changes, bulk: true },
      });
      const mine = acknowledged.filter(
        (problem) => problem.target?.id === updated.id,
      );
      if (mine.length > 0) {
        await writeItemHistory(tx, {
          workspaceId: input.workspaceId,
          itemId: updated.id,
          action: "warnings_acknowledged",
          actorId: input.userId,
          changes: acknowledgementChanges(mine),
        });
      }
      out.push({ row: updated, changed: Object.keys(plan.changes), methodIds });
    }
    return out;
  });
  for (const { row, changed } of updatedRows) {
    await publishItemEvent("item.updated", row, input.userId, {
      changed,
      bulk: true,
    });
  }
  await announceMethods(
    input.workspaceId,
    updatedRows.flatMap((entry) => entry.methodIds),
    input.userId,
  );
  return { updated: updatedRows.length };
}

// --- delete ---------------------------------------------------------------

/**
 * Deletes one revision. Refused while tasks link it, while a bill of
 * materials uses it (the database refuses with 23503), for a released
 * revision, and while the change request that made it is in review. When the current revision goes, the newest remaining revision
 * (released first) becomes current, so the number stays listed.
 */
export async function deleteItem(item: ItemRow, userId: string) {
  if (item.revisionStatus === "released") {
    throw new HTTPException(409, { message: RELEASED_DELETE });
  }
  await db
    .transaction(async (tx) => {
      await assertChangesNotFrozen(tx, [item.createdByChangeId]);
      const [locked] = await tx
        .select()
        .from(itemTable)
        .where(eq(itemTable.id, item.id))
        .for("update");
      if (!locked) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
      if (locked.revisionStatus === "released") {
        throw new HTTPException(409, { message: RELEASED_DELETE });
      }
      if (locked.createdByChangeId !== item.createdByChangeId) {
        await assertChangesNotFrozen(tx, [locked.createdByChangeId]);
      }
      const [link] = await tx
        .select({ taskId: taskItemTable.taskId })
        .from(taskItemTable)
        .where(eq(taskItemTable.itemId, locked.id))
        .limit(1);
      if (link) throw new HTTPException(409, { message: ITEM_IN_USE });
      // A supersession naming this revision goes with it (cascade).
      await removeItemPlatformData(tx, {
        workspaceId: locked.workspaceId,
        itemId: locked.id,
      });
      await tx.delete(itemTable).where(eq(itemTable.id, locked.id));
      if (locked.isCurrentRevision) {
        const [next] = await tx
          .select({ id: itemTable.id })
          .from(itemTable)
          .where(and(familyCondition(locked), ne(itemTable.id, locked.id)))
          .orderBy(
            sql`(${itemTable.revisionStatus} = 'released') desc`,
            sql`${itemTable.createdAt} desc`,
          )
          .limit(1);
        if (next) {
          await tx
            .update(itemTable)
            .set({ isCurrentRevision: true })
            .where(eq(itemTable.id, next.id));
        }
      }
      // The one entry kept after the record goes (see removeRecordData).
      await writeItemHistory(tx, {
        workspaceId: locked.workspaceId,
        itemId: locked.id,
        action: "deleted",
        actorId: userId,
        changes: { number: locked.number, revision: locked.revision },
      });
    })
    .catch((error: unknown) => {
      if (pgCode(error) === "23503") {
        throw new HTTPException(409, { message: ITEM_IN_USE });
      }
      throw error;
    });
  await publishItemEvent("item.deleted", item, userId);
  return { id: item.id, deleted: true as const };
}
