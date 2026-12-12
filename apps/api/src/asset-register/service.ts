import {
  and,
  asc,
  count,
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
import db from "../database";
import {
  columnTable,
  inventoryLocationTable,
  projectTable,
  registerItemTable,
  taskTable,
} from "../database/schema";
import { publishEvent } from "../events";
import {
  assertRegisterDeleteKeepsStock,
  assertRegisterEditKeepsBin,
  binUseError,
} from "../inventory-stock/bin-use";
import {
  CodedError,
  type ImportCode,
  type ImportValues,
} from "../record-import/problems";
import {
  CODE_PATTERN,
  MAX_EXTERNAL_REF,
  MAX_EXTERNAL_URL,
  MAX_ITEM_CODE,
  MAX_ITEM_NAME,
  MAX_ITEM_NOTES,
  MAX_ITEM_PROJECTS,
  MAX_ITEMS_PER_WORKSPACE,
  MAX_LOCATION_DEPTH,
  MAX_PROPERTIES,
  MAX_PROPERTY_KEY,
  MAX_PROPERTY_VALUE,
  type RegisterItemKind,
  type RegisterItemProperty,
  type RegisterItemStatus,
} from "./types";

export type ItemRow = typeof registerItemTable.$inferSelect;

export const ITEM_NOT_FOUND = "Asset or location not found";
export const CODE_TAKEN = "Another asset or location already uses this code";

export type ItemInput = {
  kind: RegisterItemKind;
  name: string;
  code: string;
  parentId?: string | null;
  status?: RegisterItemStatus;
  properties?: RegisterItemProperty[];
  notes?: string | null;
  externalRef?: string | null;
  externalUrl?: string | null;
  projectIds?: string[];
};

function bad(message: string, code?: ImportCode, values?: ImportValues): never {
  if (code) throw new CodedError(code, values, message);
  throw new HTTPException(400, { message });
}

export function cleanName(raw: string): string {
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name) bad("Add a name", "required");
  if (name.length > MAX_ITEM_NAME) {
    bad(`Names can be at most ${MAX_ITEM_NAME} characters`, "too_long", {
      max: MAX_ITEM_NAME,
    });
  }
  return name;
}

export function cleanCode(raw: string): string {
  const code = raw.trim();
  if (!code) bad("Add a code", "required");
  if (code.length > MAX_ITEM_CODE) {
    bad(`Codes can be at most ${MAX_ITEM_CODE} characters`, "too_long", {
      max: MAX_ITEM_CODE,
    });
  }
  if (!CODE_PATTERN.test(code)) {
    bad(
      "Codes use letters, digits, dots, dashes, underscores and slashes, and start with a letter or digit",
      "bad_characters",
    );
  }
  return code;
}

function cleanOptionalText(
  raw: string | null | undefined,
  max: number,
  label: string,
): string | null {
  if (raw === null || raw === undefined) return null;
  const text = raw.trim();
  if (!text) return null;
  if (text.length > max) {
    bad(`${label} can be at most ${max} characters`, "too_long", { max });
  }
  return text;
}

export function cleanExternalUrl(raw: string | null | undefined) {
  const text = cleanOptionalText(raw, MAX_EXTERNAL_URL, "Links");
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    bad("Enter a full link starting with http:// or https://", "not_url");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    bad("Enter a full link starting with http:// or https://", "not_url");
  }
  return url.toString();
}

export function cleanProperties(
  raw: RegisterItemProperty[] | undefined,
): RegisterItemProperty[] {
  const out: RegisterItemProperty[] = [];
  const seen = new Set<string>();
  for (const entry of raw ?? []) {
    const key = entry.key.replace(/\s+/g, " ").trim();
    const value = entry.value.trim();
    if (!key && !value) continue;
    if (!key) bad("Each property needs a name");
    if (key.length > MAX_PROPERTY_KEY) {
      bad(`Property names can be at most ${MAX_PROPERTY_KEY} characters`);
    }
    if (value.length > MAX_PROPERTY_VALUE) {
      bad(`Property values can be at most ${MAX_PROPERTY_VALUE} characters`);
    }
    const lower = key.toLowerCase();
    if (seen.has(lower)) bad(`The property "${key}" is listed twice`);
    seen.add(lower);
    out.push({ key, value });
  }
  if (out.length > MAX_PROPERTIES) {
    bad(`An item can have at most ${MAX_PROPERTIES} properties`);
  }
  return out;
}

/**
 * The item's projects without the ones the caller may not see: responses
 * never name a restricted project to someone outside it.
 */
export function withVisibleProjects<T extends { projectIds: string[] }>(
  item: T,
  hiddenProjectIds: readonly string[],
): T {
  if (hiddenProjectIds.length === 0) return item;
  const hidden = new Set(hiddenProjectIds);
  return {
    ...item,
    projectIds: item.projectIds.filter((id) => !hidden.has(id)),
  };
}

/**
 * The chosen projects, checked. A project the caller may not see reads as
 * missing, and one already stored that they may not see stays (they were
 * never shown it, so leaving it out of a save does not remove it).
 */
async function cleanProjectIds(
  workspaceId: string,
  raw: string[] | undefined,
  hiddenProjectIds: readonly string[],
  stored: readonly string[] = [],
): Promise<string[]> {
  const hidden = new Set(hiddenProjectIds);
  const kept = stored.filter((id) => hidden.has(id));
  const chosen = [...new Set(raw ?? [])].filter((id) => !kept.includes(id));
  if (chosen.some((id) => hidden.has(id))) {
    bad("A chosen project isn't in this workspace");
  }
  const ids = [...chosen, ...kept];
  if (ids.length === 0) return [];
  if (ids.length > MAX_ITEM_PROJECTS) {
    bad(`Limit an item to at most ${MAX_ITEM_PROJECTS} projects`);
  }
  const rows = await db
    .select({ id: projectTable.id })
    .from(projectTable)
    .where(
      and(
        inArray(projectTable.id, ids),
        eq(projectTable.workspaceId, workspaceId),
        isNull(projectTable.deletedAt),
      ),
    );
  if (rows.length !== ids.length)
    bad("A chosen project isn't in this workspace");
  return ids;
}

/** The parent's chain up to the top: the parent first. */
async function ancestorsOf(parentId: string): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(sql`
    with recursive chain(id, parent_id, depth) as (
      select ${registerItemTable.id}, ${registerItemTable.parentId}, 1
      from ${registerItemTable} where ${registerItemTable.id} = ${parentId}
      union all
      select r.id, r.parent_id, chain.depth + 1
      from register_item r join chain on r.id = chain.parent_id
      where chain.depth < 64
    )
    select id from chain order by depth
  `);
  return rows.rows.map((row) => row.id);
}

/** Levels below `itemId` (0 for an item without children). */
async function subtreeHeight(itemId: string): Promise<number> {
  const rows = await db.execute<{ height: number }>(sql`
    with recursive below(id, depth) as (
      select ${registerItemTable.id}, 0
      from ${registerItemTable} where ${registerItemTable.parentId} = ${itemId}
      union all
      select r.id, below.depth + 1
      from register_item r join below on r.parent_id = below.id
      where below.depth < 64
    )
    select coalesce(max(depth) + 1, 0)::int as height from below
  `);
  return Number(rows.rows[0]?.height ?? 0);
}

/**
 * A parent must be a location of the same workspace, never the item itself
 * or one of its own children, and the tree stays at most
 * MAX_LOCATION_DEPTH levels deep.
 */
async function checkParent(
  workspaceId: string,
  parentId: string | null | undefined,
  itemId?: string,
): Promise<string | null> {
  if (!parentId) return null;
  const [parent] = await db
    .select({
      id: registerItemTable.id,
      kind: registerItemTable.kind,
      workspaceId: registerItemTable.workspaceId,
    })
    .from(registerItemTable)
    .where(eq(registerItemTable.id, parentId))
    .limit(1);
  if (!parent || parent.workspaceId !== workspaceId) {
    bad("The chosen location isn't in this workspace");
  }
  if (parent.kind !== "location") bad("Only a location can hold other items");
  const chain = await ancestorsOf(parent.id);
  if (itemId && chain.includes(itemId)) {
    bad("A location can't sit inside itself or one of its own locations");
  }
  const below = itemId ? await subtreeHeight(itemId) : 0;
  if (chain.length + 1 + below > MAX_LOCATION_DEPTH) {
    bad(`Locations nest at most ${MAX_LOCATION_DEPTH} levels deep`);
  }
  return parent.id;
}

async function assertCodeFree(
  workspaceId: string,
  code: string,
  exceptId?: string,
) {
  const [row] = await db
    .select({ id: registerItemTable.id })
    .from(registerItemTable)
    .where(
      and(
        eq(registerItemTable.workspaceId, workspaceId),
        sql`lower(${registerItemTable.code}) = ${code.toLowerCase()}`,
        exceptId ? ne(registerItemTable.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  if (row) throw new HTTPException(409, { message: CODE_TAKEN });
}

function pgCode(error: unknown): string | undefined {
  const raised = (error as { cause?: { code?: string }; code?: string }) ?? {};
  return raised.cause?.code ?? raised.code;
}

const isUniqueViolation = (error: unknown) => pgCode(error) === "23505";

export async function loadItem(id: string): Promise<ItemRow | null> {
  const [row] = await db
    .select()
    .from(registerItemTable)
    .where(eq(registerItemTable.id, id))
    .limit(1);
  return row ?? null;
}

/** Stock locations have their own, higher cap (inventory-stock/types.ts). */
async function itemCount(workspaceId: string) {
  const [row] = await db
    .select({ value: count() })
    .from(registerItemTable)
    .leftJoin(
      inventoryLocationTable,
      eq(inventoryLocationTable.registerItemId, registerItemTable.id),
    )
    .where(
      and(
        eq(registerItemTable.workspaceId, workspaceId),
        isNull(inventoryLocationTable.registerItemId),
      ),
    );
  return row?.value ?? 0;
}

export function publishItemChange(
  workspaceId: string,
  itemId: string,
  action: "created" | "updated" | "deleted",
  userId: string | null,
) {
  return publishEvent("asset.changed", {
    workspaceId,
    itemId,
    action,
    userId,
  });
}

export async function createItem(
  workspaceId: string,
  userId: string,
  input: ItemInput,
  hiddenProjectIds: readonly string[] = [],
) {
  const name = cleanName(input.name);
  const code = cleanCode(input.code);
  if ((await itemCount(workspaceId)) >= MAX_ITEMS_PER_WORKSPACE) {
    bad(
      `A workspace can hold at most ${MAX_ITEMS_PER_WORKSPACE.toLocaleString("en-US")} assets and locations`,
    );
  }
  await assertCodeFree(workspaceId, code);
  const values = {
    workspaceId,
    kind: input.kind,
    name,
    code,
    parentId: await checkParent(workspaceId, input.parentId),
    status: input.status ?? "in_service",
    properties: cleanProperties(input.properties),
    notes: cleanOptionalText(input.notes, MAX_ITEM_NOTES, "Notes"),
    externalRef: cleanOptionalText(
      input.externalRef,
      MAX_EXTERNAL_REF,
      "External IDs",
    ),
    externalUrl: cleanExternalUrl(input.externalUrl),
    projectIds: await cleanProjectIds(
      workspaceId,
      input.projectIds,
      hiddenProjectIds,
    ),
    createdBy: userId,
  } satisfies typeof registerItemTable.$inferInsert;
  let row: ItemRow | undefined;
  try {
    [row] = await db.insert(registerItemTable).values(values).returning();
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HTTPException(409, { message: CODE_TAKEN });
    }
    throw error;
  }
  if (!row) throw new HTTPException(500, { message: "Failed to save" });
  await publishItemChange(workspaceId, row.id, "created", userId);
  return row;
}

export async function updateItem(
  item: ItemRow,
  userId: string,
  input: Partial<ItemInput>,
  hiddenProjectIds: readonly string[] = [],
) {
  const changes: Partial<typeof registerItemTable.$inferInsert> = {};
  if (input.name !== undefined) changes.name = cleanName(input.name);
  if (input.code !== undefined) {
    changes.code = cleanCode(input.code);
    if (changes.code.toLowerCase() !== item.code.toLowerCase()) {
      await assertCodeFree(item.workspaceId, changes.code, item.id);
    }
  }
  if (input.kind !== undefined && input.kind !== item.kind) {
    if (input.kind === "asset") {
      const [child] = await db
        .select({ id: registerItemTable.id })
        .from(registerItemTable)
        .where(eq(registerItemTable.parentId, item.id))
        .limit(1);
      if (child) bad("Move the items inside this location first");
    }
    changes.kind = input.kind;
  }
  if (input.parentId !== undefined) {
    changes.parentId = await checkParent(
      item.workspaceId,
      input.parentId,
      item.id,
    );
  }
  if (input.status !== undefined) changes.status = input.status;
  if (input.properties !== undefined) {
    changes.properties = cleanProperties(input.properties);
  }
  if (input.notes !== undefined) {
    changes.notes = cleanOptionalText(input.notes, MAX_ITEM_NOTES, "Notes");
  }
  if (input.externalRef !== undefined) {
    changes.externalRef = cleanOptionalText(
      input.externalRef,
      MAX_EXTERNAL_REF,
      "External IDs",
    );
  }
  if (input.externalUrl !== undefined) {
    changes.externalUrl = cleanExternalUrl(input.externalUrl);
  }
  if (input.projectIds !== undefined) {
    changes.projectIds = await cleanProjectIds(
      item.workspaceId,
      input.projectIds,
      hiddenProjectIds,
      item.projectIds,
    );
  }
  if (Object.keys(changes).length === 0) return item;
  await assertRegisterEditKeepsBin(item.id, changes);
  let row: ItemRow | undefined;
  try {
    [row] = await db
      .update(registerItemTable)
      .set(changes)
      .where(eq(registerItemTable.id, item.id))
      .returning();
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HTTPException(409, { message: CODE_TAKEN });
    }
    throw error;
  }
  if (!row) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  await publishItemChange(item.workspaceId, item.id, "updated", userId);
  return row;
}

export async function deleteItem(item: ItemRow, userId: string) {
  // Links and report labels go with it (cascade); child items move to the
  // top level (set null), and linked tasks stay. A stock location with stock
  // or history is refused.
  await assertRegisterDeleteKeepsStock(item.id);
  let row: { id: string } | undefined;
  try {
    [row] = await db
      .delete(registerItemTable)
      .where(eq(registerItemTable.id, item.id))
      .returning({ id: registerItemTable.id });
  } catch (error) {
    // Stock moved in or out between the check and the delete.
    if (pgCode(error) === "23503") throw binUseError("history");
    throw error;
  }
  if (!row) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  await publishItemChange(item.workspaceId, item.id, "deleted", userId);
  return { id: row.id };
}

export type ListFilters = {
  q?: string;
  kind?: RegisterItemKind;
  status?: RegisterItemStatus;
  /** An item id, or "none" for the top level. */
  parentId?: string;
  /** Only items offered in this project (unlimited ones included). */
  projectId?: string;
  limit?: number;
};

export const DEFAULT_LIST_LIMIT = 500;
export const MAX_LIST_LIMIT = 5_000;

function escapeLike(text: string) {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** Tasks that count as open work on an asset: not closed, not in triage. */
function openTaskCondition(): SQL {
  return sql`${taskTable.deletedAt} is null
    and ${taskTable.archivedAt} is null
    and coalesce(${columnTable.isFinal}, false) = false
    and coalesce(${columnTable.group}, 'unstarted') <> 'triage'`;
}

export async function listItems(
  workspaceId: string,
  filters: ListFilters,
  hiddenProjectIds: readonly string[],
) {
  const conditions: (SQL | undefined)[] = [
    eq(registerItemTable.workspaceId, workspaceId),
  ];
  const q = filters.q?.trim();
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    conditions.push(
      or(
        ilike(registerItemTable.name, pattern),
        ilike(registerItemTable.code, pattern),
        ilike(registerItemTable.externalRef, pattern),
      ),
    );
  }
  if (filters.kind) conditions.push(eq(registerItemTable.kind, filters.kind));
  if (filters.status) {
    conditions.push(eq(registerItemTable.status, filters.status));
  }
  if (filters.parentId === "none") {
    conditions.push(isNull(registerItemTable.parentId));
  } else if (filters.parentId) {
    conditions.push(eq(registerItemTable.parentId, filters.parentId));
  }
  if (filters.projectId) {
    conditions.push(
      sql`(jsonb_array_length(${registerItemTable.projectIds}) = 0 or ${registerItemTable.projectIds} ? ${filters.projectId})`,
    );
  }
  const limit = Math.min(
    Math.max(filters.limit ?? DEFAULT_LIST_LIMIT, 1),
    MAX_LIST_LIMIT,
  );
  const hidden = [...hiddenProjectIds];
  // Open work the caller can see, counted per item.
  // Spelled out with table names: drizzle drops the qualifiers of columns
  // inside a select field, which makes "id" ambiguous here.
  const openCount = sql<number>`(
    select count(*)::int from "task_register_item"
    inner join "task" on "task"."id" = "task_register_item"."task_id"
    left join "column" on "column"."id" = "task"."column_id"
    where "task_register_item"."register_item_id" = "register_item"."id"
      and ${openTaskCondition()}
      ${
        hidden.length > 0
          ? sql`and "task"."project_id" not in (${sql.join(
              hidden.map((id) => sql`${id}`),
              sql`, `,
            )})`
          : sql``
      }
  )`;
  const rows = await db
    .select({ item: registerItemTable, openTaskCount: openCount })
    .from(registerItemTable)
    .where(and(...conditions))
    .orderBy(
      asc(registerItemTable.kind),
      asc(sql`lower(${registerItemTable.name})`),
      asc(registerItemTable.id),
    )
    .limit(limit + 1);
  return {
    items: rows
      .slice(0, limit)
      .map((row) => ({ ...row.item, openTaskCount: row.openTaskCount })),
    truncated: rows.length > limit,
  };
}

/** The item's locations from the top down, for breadcrumbs. */
export async function pathOf(item: ItemRow) {
  if (!item.parentId) return [];
  const ids = await ancestorsOf(item.parentId);
  if (ids.length === 0) return [];
  const rows = await db
    .select({
      id: registerItemTable.id,
      name: registerItemTable.name,
      code: registerItemTable.code,
      kind: registerItemTable.kind,
    })
    .from(registerItemTable)
    .where(
      and(
        inArray(registerItemTable.id, ids),
        eq(registerItemTable.workspaceId, item.workspaceId),
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids
    .map((id) => byId.get(id))
    .filter((row): row is NonNullable<typeof row> => Boolean(row))
    .reverse();
}

export async function childrenOf(item: ItemRow) {
  return db
    .select({
      id: registerItemTable.id,
      name: registerItemTable.name,
      code: registerItemTable.code,
      kind: registerItemTable.kind,
      status: registerItemTable.status,
    })
    .from(registerItemTable)
    .where(eq(registerItemTable.parentId, item.id))
    .orderBy(
      asc(registerItemTable.kind),
      asc(sql`lower(${registerItemTable.name})`),
    )
    .limit(MAX_LIST_LIMIT);
}

export { openTaskCondition };
