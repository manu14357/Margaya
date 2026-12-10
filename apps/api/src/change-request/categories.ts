import { asc, count, eq, max } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  changeRequestCategoryTable,
  changeRequestTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { CATEGORY_NOT_FOUND } from "./access";
import { MAX_CATEGORIES } from "./types";

// Change request categories: a short workspace list (design improvement,
// cost reduction, customer request, ...) the workspace types itself. Deleting
// one leaves its change requests without a category.

export const CATEGORY_NAME_TAKEN = "A category with this name already exists";

function isUniqueViolation(error: unknown): boolean {
  const code =
    (error as { code?: string })?.code ??
    (error as { cause?: { code?: string } })?.cause?.code;
  return code === "23505";
}

export async function listCategories(workspaceId: string) {
  const rows = await db
    .select({
      id: changeRequestCategoryTable.id,
      name: changeRequestCategoryTable.name,
      position: changeRequestCategoryTable.position,
      inUse: count(changeRequestTable.id),
    })
    .from(changeRequestCategoryTable)
    .leftJoin(
      changeRequestTable,
      eq(changeRequestTable.categoryId, changeRequestCategoryTable.id),
    )
    .where(eq(changeRequestCategoryTable.workspaceId, workspaceId))
    .groupBy(changeRequestCategoryTable.id)
    .orderBy(
      asc(changeRequestCategoryTable.position),
      asc(changeRequestCategoryTable.name),
    );
  return {
    categories: rows.map((row) => ({ ...row, inUse: Number(row.inUse) })),
  };
}

async function publishCategories(workspaceId: string, userId: string) {
  await publishEvent("change_request.categories_changed", {
    workspaceId,
    userId,
  });
}

export async function createCategory(input: {
  workspaceId: string;
  userId: string;
  name: string;
}) {
  try {
    const created = await db.transaction(async (tx) => {
      const [{ total, last } = { total: 0, last: null }] = await tx
        .select({
          total: count(changeRequestCategoryTable.id),
          last: max(changeRequestCategoryTable.position),
        })
        .from(changeRequestCategoryTable)
        .where(eq(changeRequestCategoryTable.workspaceId, input.workspaceId));
      if (Number(total) >= MAX_CATEGORIES) {
        throw new HTTPException(400, {
          message: `A workspace can have up to ${MAX_CATEGORIES} categories`,
        });
      }
      const [row] = await tx
        .insert(changeRequestCategoryTable)
        .values({
          workspaceId: input.workspaceId,
          name: input.name,
          position: (last ?? -1) + 1,
        })
        .returning({ id: changeRequestCategoryTable.id });
      return row;
    });
    await publishCategories(input.workspaceId, input.userId);
    if (!created) throw new HTTPException(500, { message: "Failed to create" });
    return created.id;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HTTPException(409, { message: CATEGORY_NAME_TAKEN });
    }
    throw error;
  }
}

export async function renameCategory(input: {
  categoryId: string;
  userId: string;
  name: string;
}) {
  try {
    const [row] = await db
      .update(changeRequestCategoryTable)
      .set({ name: input.name })
      .where(eq(changeRequestCategoryTable.id, input.categoryId))
      .returning({ workspaceId: changeRequestCategoryTable.workspaceId });
    if (!row) throw new HTTPException(404, { message: CATEGORY_NOT_FOUND });
    await publishCategories(row.workspaceId, input.userId);
    return row.workspaceId;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HTTPException(409, { message: CATEGORY_NAME_TAKEN });
    }
    throw error;
  }
}

export async function deleteCategory(input: {
  categoryId: string;
  userId: string;
}) {
  const [row] = await db
    .delete(changeRequestCategoryTable)
    .where(eq(changeRequestCategoryTable.id, input.categoryId))
    .returning({ workspaceId: changeRequestCategoryTable.workspaceId });
  if (!row) throw new HTTPException(404, { message: CATEGORY_NOT_FOUND });
  await publishCategories(row.workspaceId, input.userId);
  return row.workspaceId;
}

/** 400 unless the category is one of the workspace's. */
export async function assertCategory(
  workspaceId: string,
  categoryId: string | null | undefined,
) {
  if (!categoryId) return;
  const [row] = await db
    .select({ workspaceId: changeRequestCategoryTable.workspaceId })
    .from(changeRequestCategoryTable)
    .where(eq(changeRequestCategoryTable.id, categoryId))
    .limit(1);
  if (!row || row.workspaceId !== workspaceId) {
    throw new HTTPException(400, { message: "Unknown category" });
  }
}
