import { and, asc, count, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  pageCollectionTable,
  pageTable,
  pageTagTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { isUniqueViolation } from "../module/controllers/shared";
import { loadVisiblePage, pageEventPayload } from "../page/controllers/shared";
import { assertCanEdit } from "../page/controllers/update-page";
import type { PageCaller } from "../page/rules";
import { PAGE_TAG_NOT_FOUND } from "./access";
import { PAGE_TAG_LIMITS, type PageTagColor } from "./types";

const NAME_TAKEN = "A tag with this name already exists";
const NAME_INDEX = "page_tag_workspace_name_unique";

type PageTagRow = typeof pageTagTable.$inferSelect;

function toPageTag(row: PageTagRow) {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    color: row.color,
    createdById: row.createdById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function publishTagsChanged(
  workspaceId: string,
  tagId: string,
  action: "created" | "updated" | "deleted",
  userId: string,
) {
  await publishEvent("page_tag.changed", {
    workspaceId,
    tagId,
    action,
    userId,
  });
}

async function withNameTaken<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (isUniqueViolation(error, NAME_INDEX)) {
      throw new HTTPException(409, { message: NAME_TAKEN });
    }
    throw error;
  }
}

/** The workspace's page tags, by name. */
export async function listPageTags(workspaceId: string) {
  const rows = await db
    .select()
    .from(pageTagTable)
    .where(eq(pageTagTable.workspaceId, workspaceId))
    .orderBy(asc(sql`lower(${pageTagTable.name})`), asc(pageTagTable.id));
  return rows.map(toPageTag);
}

export async function createPageTag({
  workspaceId,
  name,
  color,
  userId,
}: {
  workspaceId: string;
  name: string;
  color?: PageTagColor;
  userId: string;
}) {
  const created = await withNameTaken(() =>
    db.transaction(async (tx) => {
      // Serializes creates per workspace so the cap holds under races.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${`page_tag:${workspaceId}`}))`,
      );
      const [{ total } = { total: 0 }] = await tx
        .select({ total: count() })
        .from(pageTagTable)
        .where(eq(pageTagTable.workspaceId, workspaceId));
      if (total >= PAGE_TAG_LIMITS.tagsPerWorkspace) {
        throw new HTTPException(409, {
          message: "This workspace has reached the limit of 500 page tags",
        });
      }
      const [row] = await tx
        .insert(pageTagTable)
        .values({
          workspaceId,
          name,
          color: color ?? "gray",
          createdById: userId,
        })
        .returning();
      if (!row) throw new Error("Failed to create the tag");
      return row;
    }),
  );
  await publishTagsChanged(workspaceId, created.id, "created", userId);
  return toPageTag(created);
}

export async function updatePageTag({
  tagId,
  name,
  color,
  userId,
}: {
  tagId: string;
  name?: string;
  color?: PageTagColor;
  userId: string;
}) {
  const [current] = await db
    .select()
    .from(pageTagTable)
    .where(eq(pageTagTable.id, tagId))
    .limit(1);
  if (!current) throw new HTTPException(404, { message: PAGE_TAG_NOT_FOUND });
  const changes: Partial<PageTagRow> = {};
  if (name !== undefined && name !== current.name) changes.name = name;
  if (color !== undefined && color !== current.color) changes.color = color;
  if (Object.keys(changes).length === 0) return toPageTag(current);

  const [updated] = await withNameTaken(() =>
    db
      .update(pageTagTable)
      .set(changes)
      .where(eq(pageTagTable.id, tagId))
      .returning(),
  );
  if (!updated) throw new HTTPException(404, { message: PAGE_TAG_NOT_FOUND });
  await publishTagsChanged(updated.workspaceId, tagId, "updated", userId);
  return toPageTag(updated);
}

/**
 * Deletes the tag and takes it off every page and out of every collection
 * rule in the workspace, in one transaction.
 */
export async function deletePageTag({
  tagId,
  userId,
}: {
  tagId: string;
  userId: string;
}) {
  const workspaceId = await db.transaction(async (tx) => {
    const [deleted] = await tx
      .delete(pageTagTable)
      .where(eq(pageTagTable.id, tagId))
      .returning({ workspaceId: pageTagTable.workspaceId });
    if (!deleted) throw new HTTPException(404, { message: PAGE_TAG_NOT_FOUND });
    await tx
      .update(pageTable)
      .set({ tagIds: sql`array_remove(${pageTable.tagIds}, ${tagId})` })
      .where(
        and(
          eq(pageTable.workspaceId, deleted.workspaceId),
          sql`${pageTable.tagIds} @> ARRAY[${tagId}]::text[]`,
        ),
      );
    await tx
      .update(pageCollectionTable)
      .set({
        rules: sql`jsonb_set(${pageCollectionTable.rules}, '{tagIds}', (${pageCollectionTable.rules} -> 'tagIds') - ${tagId}::text)`,
      })
      .where(
        and(
          eq(pageCollectionTable.workspaceId, deleted.workspaceId),
          sql`jsonb_typeof(${pageCollectionTable.rules} -> 'tagIds') = 'array'`,
          sql`(${pageCollectionTable.rules} -> 'tagIds') ? ${tagId}::text`,
        ),
      );
    return deleted.workspaceId;
  });
  await publishTagsChanged(workspaceId, tagId, "deleted", userId);
  return { id: tagId };
}

/**
 * Adds or removes one tag on a page. Single-tag operations, so two people
 * tagging the same page at once both keep their change. The row lock
 * serializes them; an unchanged list publishes nothing.
 */
export async function setPageTag({
  pageId,
  tagId,
  present,
  caller,
}: {
  pageId: string;
  tagId: string;
  present: boolean;
  caller: PageCaller;
}) {
  const result = await db.transaction(async (tx) => {
    const page = await loadVisiblePage(tx, pageId, caller, { forUpdate: true });
    assertCanEdit(page, caller);
    const has = page.tagIds.includes(tagId);
    if (present) {
      const [tag] = await tx
        .select({ id: pageTagTable.id })
        .from(pageTagTable)
        .where(
          and(
            eq(pageTagTable.id, tagId),
            eq(pageTagTable.workspaceId, page.workspaceId),
          ),
        )
        .limit(1);
      if (!tag) throw new HTTPException(404, { message: PAGE_TAG_NOT_FOUND });
      if (has) return { page, tagIds: page.tagIds, changed: false };
      if (page.tagIds.length >= PAGE_TAG_LIMITS.tagsPerPage) {
        throw new HTTPException(409, {
          message: "A page can have at most 20 tags",
        });
      }
    } else if (!has) {
      return { page, tagIds: page.tagIds, changed: false };
    }
    const tagIds = present
      ? [...page.tagIds, tagId]
      : page.tagIds.filter((id) => id !== tagId);
    // Tags are metadata like access: updatedAt stays.
    await tx.update(pageTable).set({ tagIds }).where(eq(pageTable.id, page.id));
    return { page, tagIds, changed: true };
  });
  if (result.changed) {
    await publishEvent("page.updated", {
      ...pageEventPayload(result.page, caller.userId),
      changed: ["tags"],
    });
  }
  return { pageId, tagIds: result.tagIds };
}
