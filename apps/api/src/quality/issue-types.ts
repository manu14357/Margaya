import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { qualityIssueTable, qualityIssueTypeTable } from "../database/schema";
import { publishEvent } from "../events";
import { ISSUE_TYPE_NOT_FOUND } from "./access";
import { uniqueViolation } from "./issues";

// Written with the table's name: in a one-table select Drizzle renders a bare
// "id", which inside the subquery would be the NCR's own.
const usage = sql<number>`(
  select count(*)::int from ${qualityIssueTable} qi
  where qi.issue_type_id = ${qualityIssueTypeTable}.id
)`;

function selectTypes(where: ReturnType<typeof eq> | undefined) {
  return db
    .select({
      id: qualityIssueTypeTable.id,
      name: qualityIssueTypeTable.name,
      archivedAt: qualityIssueTypeTable.archivedAt,
      issueCount: usage,
    })
    .from(qualityIssueTypeTable)
    .where(where)
    .orderBy(asc(qualityIssueTypeTable.name));
}

export async function listIssueTypes(
  workspaceId: string,
  includeArchived: boolean,
) {
  const rows = await selectTypes(
    and(
      eq(qualityIssueTypeTable.workspaceId, workspaceId),
      includeArchived ? undefined : isNull(qualityIssueTypeTable.archivedAt),
    ),
  );
  return { types: rows };
}

async function typeById(id: string) {
  const [row] = await selectTypes(eq(qualityIssueTypeTable.id, id)).limit(1);
  if (!row) throw new HTTPException(404, { message: ISSUE_TYPE_NOT_FOUND });
  return row;
}

async function assertNameFree(
  workspaceId: string,
  name: string,
  exceptId?: string,
) {
  const [clash] = await db
    .select({ id: qualityIssueTypeTable.id })
    .from(qualityIssueTypeTable)
    .where(
      and(
        eq(qualityIssueTypeTable.workspaceId, workspaceId),
        sql`lower(${qualityIssueTypeTable.name}) = lower(${name})`,
        exceptId ? ne(qualityIssueTypeTable.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  if (clash) {
    throw new HTTPException(409, {
      message: "An NCR type with this name exists",
    });
  }
}

export async function createIssueType(
  workspaceId: string,
  userId: string,
  name: string,
) {
  await assertNameFree(workspaceId, name);
  try {
    const [row] = await db
      .insert(qualityIssueTypeTable)
      .values({ workspaceId, name, createdBy: userId })
      .returning({ id: qualityIssueTypeTable.id });
    if (!row) throw new HTTPException(500, { message: "Failed to create" });
    await publishEvent("quality.issue_types_changed", { workspaceId, userId });
    return typeById(row.id);
  } catch (error) {
    if (uniqueViolation(error)) {
      throw new HTTPException(409, {
        message: "An NCR type with this name exists",
      });
    }
    throw error;
  }
}

/** Renames, archives or restores a type; types are never deleted. */
export async function updateIssueType(
  typeId: string,
  userId: string,
  body: { name?: string; archived?: boolean },
) {
  const [type] = await db
    .select()
    .from(qualityIssueTypeTable)
    .where(eq(qualityIssueTypeTable.id, typeId))
    .limit(1);
  if (!type) throw new HTTPException(404, { message: ISSUE_TYPE_NOT_FOUND });
  const changes: Partial<typeof qualityIssueTypeTable.$inferInsert> = {};
  if (body.name !== undefined && body.name !== type.name) {
    await assertNameFree(type.workspaceId, body.name, type.id);
    changes.name = body.name;
  }
  if (
    body.archived !== undefined &&
    body.archived !== Boolean(type.archivedAt)
  ) {
    changes.archivedAt = body.archived ? new Date() : null;
  }
  if (Object.keys(changes).length > 0) {
    await db
      .update(qualityIssueTypeTable)
      .set(changes)
      .where(eq(qualityIssueTypeTable.id, type.id));
    await publishEvent("quality.issue_types_changed", {
      workspaceId: type.workspaceId,
      userId,
    });
  }
  return typeById(type.id);
}
