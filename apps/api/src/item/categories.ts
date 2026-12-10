import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { itemCategoryTable, itemTable } from "../database/schema";
import { publishEvent } from "../events";
import {
  assertTracking,
  assertUnitInWorkspace,
  CATEGORY_NOT_FOUND,
  cleanText,
} from "./items";
import {
  type ItemKind,
  type ItemSupply,
  type ItemTracking,
  MAX_CATEGORIES,
  MAX_CATEGORY_NAME,
  MAX_DESCRIPTION,
} from "./types";

// Item categories: groups for filters and for the defaults a new item
// starts with (kind, supply, tracking, unit). Never a ledger posting group,
// and nothing is created as a side effect of setting one (20 A-22).

export type CategoryRow = typeof itemCategoryTable.$inferSelect;

export const CATEGORY_TAKEN = "Another category already uses this name";

function pgCode(error: unknown): string | undefined {
  const cause = (error as { cause?: { code?: string }; code?: string }) ?? {};
  return cause.code ?? cause.cause?.code;
}

function cleanCategoryName(raw: string): string {
  const value = raw.trim().replace(/\s+/g, " ");
  if (!value) throw new HTTPException(400, { message: "name: required" });
  if (value.length > MAX_CATEGORY_NAME) {
    throw new HTTPException(400, {
      message: `name: at most ${MAX_CATEGORY_NAME} characters`,
    });
  }
  return value;
}

export async function loadCategory(categoryId: string) {
  const [row] = await db
    .select()
    .from(itemCategoryTable)
    .where(eq(itemCategoryTable.id, categoryId))
    .limit(1);
  return row ?? null;
}

export async function listCategories(
  workspaceId: string,
  includeArchived = false,
) {
  const rows = await db
    .select({
      category: itemCategoryTable,
      // Named columns: a one-table select renders column refs unqualified,
      // which would compare item.category_id with item.id here.
      itemCount: sql<number>`(select count(*)::int from ${itemTable} as "counted_item" where "counted_item"."category_id" = ${itemCategoryTable}."id" and "counted_item"."is_current_revision")`,
    })
    .from(itemCategoryTable)
    .where(
      and(
        eq(itemCategoryTable.workspaceId, workspaceId),
        includeArchived ? undefined : isNull(itemCategoryTable.archivedAt),
      ),
    )
    .orderBy(asc(sql`lower(${itemCategoryTable.name})`));
  return rows.map(({ category, itemCount }) =>
    shapeCategory(category, itemCount),
  );
}

export function shapeCategory(row: CategoryRow, itemCount = 0) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    defaultKind: row.defaultKind,
    defaultSupply: row.defaultSupply,
    defaultTracking: row.defaultTracking,
    defaultUnitId: row.defaultUnitId,
    archived: Boolean(row.archivedAt),
    itemCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

type CategoryFields = {
  name?: string;
  description?: string | null;
  defaultKind?: ItemKind | null;
  defaultSupply?: ItemSupply | null;
  defaultTracking?: ItemTracking | null;
  defaultUnitId?: string | null;
  archived?: boolean;
};

async function cleanFields(workspaceId: string, fields: CategoryFields) {
  const values: Partial<typeof itemCategoryTable.$inferInsert> = {};
  if (fields.name !== undefined) values.name = cleanCategoryName(fields.name);
  if (fields.description !== undefined) {
    values.description = cleanText(
      fields.description,
      "description",
      MAX_DESCRIPTION,
    );
  }
  if (fields.defaultKind !== undefined) values.defaultKind = fields.defaultKind;
  if (fields.defaultSupply !== undefined) {
    values.defaultSupply = fields.defaultSupply;
  }
  if (fields.defaultTracking !== undefined) {
    if (fields.defaultTracking) {
      assertTracking(fields.defaultKind ?? "part", fields.defaultTracking);
    }
    values.defaultTracking = fields.defaultTracking;
  }
  if (fields.defaultUnitId !== undefined) {
    if (fields.defaultUnitId) {
      await assertUnitInWorkspace(db, workspaceId, fields.defaultUnitId);
    }
    values.defaultUnitId = fields.defaultUnitId;
  }
  if (fields.archived !== undefined) {
    values.archivedAt = fields.archived ? new Date() : null;
  }
  return values;
}

async function changed(workspaceId: string, userId: string) {
  await publishEvent("item.categories_changed", { workspaceId, userId });
}

export async function createCategory(input: {
  workspaceId: string;
  userId: string;
  fields: CategoryFields & { name: string };
}) {
  const [{ count } = { count: 0 }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(itemCategoryTable)
    .where(eq(itemCategoryTable.workspaceId, input.workspaceId));
  if (count >= MAX_CATEGORIES) {
    throw new HTTPException(409, {
      message: `A workspace holds at most ${MAX_CATEGORIES} categories`,
    });
  }
  const values = await cleanFields(input.workspaceId, input.fields);
  try {
    const [row] = await db
      .insert(itemCategoryTable)
      .values({
        ...values,
        name: values.name ?? cleanCategoryName(input.fields.name),
        workspaceId: input.workspaceId,
        createdBy: input.userId,
      })
      .returning();
    if (!row) throw new Error("The category was not saved");
    await changed(input.workspaceId, input.userId);
    return shapeCategory(row);
  } catch (error) {
    if (pgCode(error) === "23505") {
      throw new HTTPException(409, { message: CATEGORY_TAKEN });
    }
    throw error;
  }
}

export async function updateCategory(input: {
  category: CategoryRow;
  userId: string;
  fields: CategoryFields;
}) {
  const values = await cleanFields(input.category.workspaceId, input.fields);
  if (Object.keys(values).length === 0) return shapeCategory(input.category);
  try {
    const [row] = await db
      .update(itemCategoryTable)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(itemCategoryTable.id, input.category.id))
      .returning();
    if (!row) throw new HTTPException(404, { message: CATEGORY_NOT_FOUND });
    await changed(row.workspaceId, input.userId);
    return shapeCategory(row);
  } catch (error) {
    if (pgCode(error) === "23505") {
      throw new HTTPException(409, { message: CATEGORY_TAKEN });
    }
    throw error;
  }
}

/** Deletes the category; its items keep everything but the category. */
export async function deleteCategory(category: CategoryRow, userId: string) {
  await db
    .delete(itemCategoryTable)
    .where(eq(itemCategoryTable.id, category.id));
  await changed(category.workspaceId, userId);
  return { id: category.id, deleted: true as const };
}
