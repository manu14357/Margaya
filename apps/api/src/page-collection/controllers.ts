import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  notInArray,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  pageCollectionTable,
  pageTable,
  projectTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { visiblePageCondition } from "../page/controllers/shared";
import type { PageCaller } from "../page/rules";
import { projectFeatureEnabledCondition } from "../project/features";
import { notHiddenProject } from "../project/visibility";
import { PAGE_COLLECTION_NOT_FOUND } from "./access";
import {
  PAGE_COLLECTION_LIMITS as LIMITS,
  type PageCollectionRules,
} from "./types";

type CollectionRow = typeof pageCollectionTable.$inferSelect;

type CollectionInput = {
  name?: string;
  rules?: PageCollectionRules;
  includedPageIds?: string[];
  excludedPageIds?: string[];
};

const DAY_MS = 24 * 60 * 60 * 1000;

const unique = (values: readonly string[] | undefined) =>
  values ? [...new Set(values)] : undefined;

/** Drops empty lists and duplicate ids so stored rules stay minimal. */
export function normalizeRules(
  rules: PageCollectionRules | null | undefined,
): PageCollectionRules {
  if (!rules) return {};
  const out: PageCollectionRules = {};
  const tagIds = unique(rules.tagIds);
  if (tagIds?.length) {
    out.tagIds = tagIds;
    if (rules.tagMode === "all") out.tagMode = "all";
  }
  const createdByIds = unique(rules.createdByIds);
  if (createdByIds?.length) out.createdByIds = createdByIds;
  const projectIds = unique(rules.projectIds);
  if (projectIds?.length) out.projectIds = projectIds;
  if (rules.updatedWithinDays) out.updatedWithinDays = rules.updatedWithinDays;
  return out;
}

export function hasRules(rules: PageCollectionRules): boolean {
  return Boolean(
    rules.tagIds?.length ||
      rules.createdByIds?.length ||
      rules.projectIds?.length ||
      rules.updatedWithinDays,
  );
}

/** The SQL for the collection's rules (all must match), or null without any. */
export function rulesCondition(
  rules: PageCollectionRules,
  now: Date = new Date(),
): SQL | null {
  if (!hasRules(rules)) return null;
  const conditions: SQL[] = [];
  if (rules.tagIds?.length) {
    const tags = sql`ARRAY[${sql.join(
      rules.tagIds.map((id) => sql`${id}`),
      sql`, `,
    )}]::text[]`;
    conditions.push(
      rules.tagMode === "all"
        ? sql`${pageTable.tagIds} @> ${tags}`
        : sql`${pageTable.tagIds} && ${tags}`,
    );
  }
  // The page owner, which the web shows as "Created by".
  if (rules.createdByIds?.length) {
    conditions.push(inArray(pageTable.ownerId, rules.createdByIds));
  }
  if (rules.projectIds?.length) {
    conditions.push(inArray(pageTable.projectId, rules.projectIds));
  }
  if (rules.updatedWithinDays) {
    const since = new Date(now.getTime() - rules.updatedWithinDays * DAY_MS);
    conditions.push(gte(pageTable.updatedAt, since));
  }
  return and(...conditions) as SQL;
}

function toCollection(row: CollectionRow) {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    ownerId: row.ownerId,
    name: row.name,
    rules: normalizeRules(row.rules),
    includedPageIds: row.includedPageIds,
    excludedPageIds: row.excludedPageIds,
    position: row.position,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function publishCollectionChanged(row: CollectionRow, action: string) {
  await publishEvent("page_collection.changed", {
    workspaceId: row.workspaceId,
    collectionId: row.id,
    userId: row.ownerId,
    action,
  });
}

/** The caller's collections in the workspace, in sidebar order. */
export async function listPageCollections(workspaceId: string, userId: string) {
  const rows = await db
    .select()
    .from(pageCollectionTable)
    .where(
      and(
        eq(pageCollectionTable.workspaceId, workspaceId),
        eq(pageCollectionTable.ownerId, userId),
      ),
    )
    .orderBy(
      asc(pageCollectionTable.position),
      asc(pageCollectionTable.createdAt),
    );
  return rows.map(toCollection);
}

export async function createPageCollection({
  workspaceId,
  userId,
  input,
}: {
  workspaceId: string;
  userId: string;
  input: CollectionInput & { name: string };
}) {
  const created = await db.transaction(async (tx) => {
    // Serializes one person's creates so the cap holds under races.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`page_collection:${workspaceId}:${userId}`}))`,
    );
    const [{ total } = { total: 0 }] = await tx
      .select({ total: count() })
      .from(pageCollectionTable)
      .where(
        and(
          eq(pageCollectionTable.workspaceId, workspaceId),
          eq(pageCollectionTable.ownerId, userId),
        ),
      );
    if (total >= LIMITS.collectionsPerUser) {
      throw new HTTPException(409, {
        message: "You have reached the limit of 100 collections",
      });
    }
    const included = unique(input.includedPageIds) ?? [];
    const includedSet = new Set(included);
    const [row] = await tx
      .insert(pageCollectionTable)
      .values({
        workspaceId,
        ownerId: userId,
        name: input.name,
        rules: normalizeRules(input.rules),
        includedPageIds: included,
        excludedPageIds: (unique(input.excludedPageIds) ?? []).filter(
          (id) => !includedSet.has(id),
        ),
        position: total,
      })
      .returning();
    if (!row) throw new Error("Failed to create the collection");
    return row;
  });
  await publishCollectionChanged(created, "created");
  return toCollection(created);
}

/**
 * Changes the name, rules or manual lists. Adding a page by hand takes it
 * off the left-out list and the other way round, so the last action wins.
 */
export async function updatePageCollection(
  collectionId: string,
  input: CollectionInput,
) {
  const row = await db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(pageCollectionTable)
      .where(eq(pageCollectionTable.id, collectionId))
      .limit(1)
      .for("update");
    if (!current) {
      throw new HTTPException(404, { message: PAGE_COLLECTION_NOT_FOUND });
    }
    const changes: Partial<typeof pageCollectionTable.$inferInsert> = {};
    if (input.name !== undefined) changes.name = input.name;
    if (input.rules !== undefined) changes.rules = normalizeRules(input.rules);
    let included = current.includedPageIds;
    let excluded = current.excludedPageIds;
    if (input.includedPageIds !== undefined) {
      included = unique(input.includedPageIds) ?? [];
      const set = new Set(included);
      excluded = excluded.filter((id) => !set.has(id));
    }
    if (input.excludedPageIds !== undefined) {
      excluded = unique(input.excludedPageIds) ?? [];
      const set = new Set(excluded);
      included = included.filter((id) => !set.has(id));
    }
    if (
      input.includedPageIds !== undefined ||
      input.excludedPageIds !== undefined
    ) {
      changes.includedPageIds = included;
      changes.excludedPageIds = excluded;
    }
    const [updated] = await tx
      .update(pageCollectionTable)
      .set(changes)
      .where(eq(pageCollectionTable.id, collectionId))
      .returning();
    if (!updated) {
      throw new HTTPException(404, { message: PAGE_COLLECTION_NOT_FOUND });
    }
    return updated;
  });
  await publishCollectionChanged(row, "updated");
  return toCollection(row);
}

export async function deletePageCollection(collectionId: string) {
  const [row] = await db
    .delete(pageCollectionTable)
    .where(eq(pageCollectionTable.id, collectionId))
    .returning();
  if (!row) {
    throw new HTTPException(404, { message: PAGE_COLLECTION_NOT_FOUND });
  }
  await publishCollectionChanged(row, "deleted");
  return { id: row.id };
}

/**
 * The collection and the pages it resolves to for the caller: pages they can
 * see (public or their own, not trashed, in visible projects with Pages on),
 * not archived, matching the rules or added by hand, minus the ones left out.
 */
export async function resolvePageCollection({
  collectionId,
  caller,
  hidden,
}: {
  collectionId: string;
  caller: PageCaller;
  hidden: readonly string[];
}) {
  const [row] = await db
    .select()
    .from(pageCollectionTable)
    .where(eq(pageCollectionTable.id, collectionId))
    .limit(1);
  if (!row) {
    throw new HTTPException(404, { message: PAGE_COLLECTION_NOT_FOUND });
  }
  const collection = toCollection(row);
  const matchRules = rulesCondition(collection.rules);
  const included = collection.includedPageIds;
  const membership: SQL[] = [];
  if (matchRules) membership.push(matchRules);
  if (included.length > 0) membership.push(inArray(pageTable.id, included));
  if (membership.length === 0) return { collection, pages: [] };

  const rows = await db
    .select({
      id: pageTable.id,
      projectId: projectTable.id,
      projectName: projectTable.name,
      title: pageTable.title,
      logoKind: pageTable.logoKind,
      logoValue: pageTable.logoValue,
      access: pageTable.access,
      ownerId: pageTable.ownerId,
      tagIds: pageTable.tagIds,
      journalDate: pageTable.journalDate,
      archivedAt: pageTable.archivedAt,
      createdAt: pageTable.createdAt,
      updatedAt: pageTable.updatedAt,
    })
    .from(pageTable)
    .innerJoin(projectTable, eq(projectTable.id, pageTable.projectId))
    .where(
      and(
        eq(pageTable.workspaceId, collection.workspaceId),
        visiblePageCondition(caller),
        projectFeatureEnabledCondition("pages"),
        notHiddenProject(projectTable.id, hidden),
        isNull(pageTable.archivedAt),
        collection.excludedPageIds.length > 0
          ? notInArray(pageTable.id, collection.excludedPageIds)
          : undefined,
        membership.length === 1
          ? membership[0]
          : (sql`(${sql.join(membership, sql` OR `)})` as SQL),
      ),
    )
    .orderBy(desc(pageTable.updatedAt), asc(pageTable.id))
    .limit(LIMITS.pages);

  const manual = new Set(included);
  return {
    collection,
    pages: rows.map((page) => ({ ...page, manual: manual.has(page.id) })),
  };
}
