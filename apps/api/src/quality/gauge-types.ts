import { and, asc, eq, isNull, ne, type SQL, sql } from "drizzle-orm";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { gaugeTable, gaugeTypeTable } from "../database/schema";
import { publishEvent } from "../events";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";
import { uniqueViolation } from "./issues";

// Gauge types: a workspace list (caliper, micrometer, CMM ...) that gauges
// pick from and inspection characteristics suggest. Never deleted: an
// archived type stays on its gauges and is not offered for new ones.

export const GAUGE_TYPE_NOT_FOUND = "Gauge type not found";
const NAME_TAKEN = "A gauge type with this name exists";

// Written with the table's name: in a one-table select Drizzle renders a bare
// "id", which inside the subquery would be the gauge's own.
const usage = sql<number>`(
  select count(*)::int from ${gaugeTable} g
  where g.gauge_type_id = ${gaugeTypeTable}.id
)`;

function selectTypes(where: SQL | undefined) {
  return db
    .select({
      id: gaugeTypeTable.id,
      name: gaugeTypeTable.name,
      archivedAt: gaugeTypeTable.archivedAt,
      gaugeCount: usage,
    })
    .from(gaugeTypeTable)
    .where(where)
    .orderBy(asc(sql`lower(${gaugeTypeTable.name})`));
}

export async function listGaugeTypes(
  workspaceId: string,
  includeArchived: boolean,
) {
  const rows = await selectTypes(
    and(
      eq(gaugeTypeTable.workspaceId, workspaceId),
      includeArchived ? undefined : isNull(gaugeTypeTable.archivedAt),
    ),
  );
  return { types: rows };
}

async function typeById(id: string) {
  const [row] = await selectTypes(eq(gaugeTypeTable.id, id)).limit(1);
  if (!row) throw new HTTPException(404, { message: GAUGE_TYPE_NOT_FOUND });
  return row;
}

async function assertNameFree(
  workspaceId: string,
  name: string,
  exceptId?: string,
) {
  const [clash] = await db
    .select({ id: gaugeTypeTable.id })
    .from(gaugeTypeTable)
    .where(
      and(
        eq(gaugeTypeTable.workspaceId, workspaceId),
        sql`lower(${gaugeTypeTable.name}) = lower(${name})`,
        exceptId ? ne(gaugeTypeTable.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  if (clash) throw new HTTPException(409, { message: NAME_TAKEN });
}

function changed(workspaceId: string, userId: string) {
  return publishEvent("quality.gauge_types_changed", { workspaceId, userId });
}

export async function createGaugeType(
  workspaceId: string,
  userId: string,
  name: string,
) {
  await assertNameFree(workspaceId, name);
  try {
    const [row] = await db
      .insert(gaugeTypeTable)
      .values({ workspaceId, name, createdBy: userId })
      .returning({ id: gaugeTypeTable.id });
    if (!row) throw new HTTPException(500, { message: "Failed to create" });
    await changed(workspaceId, userId);
    return typeById(row.id);
  } catch (error) {
    if (uniqueViolation(error)) {
      throw new HTTPException(409, { message: NAME_TAKEN });
    }
    throw error;
  }
}

/** Renames, archives or restores a type; types are never deleted. */
export async function updateGaugeType(
  typeId: string,
  userId: string,
  body: { name?: string; archived?: boolean },
) {
  const [type] = await db
    .select()
    .from(gaugeTypeTable)
    .where(eq(gaugeTypeTable.id, typeId))
    .limit(1);
  if (!type) throw new HTTPException(404, { message: GAUGE_TYPE_NOT_FOUND });
  const changes: Partial<typeof gaugeTypeTable.$inferInsert> = {};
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
    try {
      await db
        .update(gaugeTypeTable)
        .set(changes)
        .where(eq(gaugeTypeTable.id, type.id));
    } catch (error) {
      if (uniqueViolation(error)) {
        throw new HTTPException(409, { message: NAME_TAKEN });
      }
      throw error;
    }
    await changed(type.workspaceId, userId);
  }
  return typeById(type.id);
}

/**
 * A type a gauge may be given: one of the workspace's, not archived unless
 * the gauge has it already.
 */
export async function assertGaugeType(
  workspaceId: string,
  typeId: string,
  current: string | null,
) {
  if (typeId === current) return;
  const [type] = await db
    .select({ archivedAt: gaugeTypeTable.archivedAt })
    .from(gaugeTypeTable)
    .where(
      and(
        eq(gaugeTypeTable.id, typeId),
        eq(gaugeTypeTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!type) throw new HTTPException(400, { message: GAUGE_TYPE_NOT_FOUND });
  if (type.archivedAt) {
    throw new HTTPException(400, { message: "This gauge type is archived" });
  }
}

/**
 * Resolves `{typeId}`, checks the caller may use its workspace and sets
 * `workspaceId`. Outsiders get 404. Reads the raw param: route middleware
 * runs before the validators.
 */
export function gaugeTypeAccess(idKey = "typeId") {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId");
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
    const id = c.req.param(idKey);
    const [type] = id
      ? await db
          .select({ workspaceId: gaugeTypeTable.workspaceId })
          .from(gaugeTypeTable)
          .where(eq(gaugeTypeTable.id, id))
          .limit(1)
      : [];
    if (!type) throw new HTTPException(404, { message: GAUGE_TYPE_NOT_FOUND });
    try {
      await validateWorkspaceAccess(
        userId,
        type.workspaceId,
        c.get("apiKey")?.id,
      );
    } catch (error) {
      if (
        error instanceof HTTPException &&
        (error.status === 403 || error.status === 404)
      ) {
        throw new HTTPException(404, { message: GAUGE_TYPE_NOT_FOUND });
      }
      throw error;
    }
    c.set("workspaceId", type.workspaceId);
    return next();
  };
}
