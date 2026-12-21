import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { registerItemTable, siteTable } from "../database/schema";
import { publishEvent } from "../events";
import { isValidTimezone, normalizeTimezone } from "../utils/timezone";

export type SiteRow = typeof siteTable.$inferSelect;

export const SITE_NOT_FOUND = "Site not found";
export const SITE_CODE_TAKEN = "Another site already uses this code";
export const SITE_IN_USE =
  "Records still use this site. Archive it instead; its records keep it.";
const LOCATION_INVALID =
  "Pick a top-level location of this workspace's register";
const LOCATION_TAKEN = "Another site already stands for this location";

function pgCode(error: unknown): string | undefined {
  const cause = (error as { cause?: { code?: string }; code?: string }) ?? {};
  return cause.code ?? cause.cause?.code;
}

function siteOut(row: SiteRow) {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    code: row.code,
    name: row.name,
    timezone: row.timezone,
    registerItemId: row.registerItemId,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function loadSite(siteId: string): Promise<SiteRow | null> {
  const [row] = await db
    .select()
    .from(siteTable)
    .where(eq(siteTable.id, siteId))
    .limit(1);
  return row ?? null;
}

export async function listSites(
  workspaceId: string,
  options: { includeArchived?: boolean } = {},
) {
  const rows = await db
    .select()
    .from(siteTable)
    .where(
      and(
        eq(siteTable.workspaceId, workspaceId),
        options.includeArchived ? undefined : isNull(siteTable.archivedAt),
      ),
    )
    .orderBy(asc(siteTable.name), asc(siteTable.code));
  return rows.map(siteOut);
}

async function assertCodeFree(
  workspaceId: string,
  code: string,
  exceptId?: string,
) {
  const [row] = await db
    .select({ id: siteTable.id })
    .from(siteTable)
    .where(
      and(
        eq(siteTable.workspaceId, workspaceId),
        sql`lower(${siteTable.code}) = ${code.toLowerCase()}`,
        exceptId ? ne(siteTable.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  if (row) throw new HTTPException(409, { message: SITE_CODE_TAKEN });
}

async function assertLocation(workspaceId: string, registerItemId: string) {
  const [item] = await db
    .select({
      workspaceId: registerItemTable.workspaceId,
      kind: registerItemTable.kind,
      parentId: registerItemTable.parentId,
    })
    .from(registerItemTable)
    .where(eq(registerItemTable.id, registerItemId))
    .limit(1);
  // An item of another workspace reads as unknown, never as "elsewhere".
  if (
    !item ||
    item.workspaceId !== workspaceId ||
    item.kind !== "location" ||
    item.parentId !== null
  ) {
    throw new HTTPException(400, { message: LOCATION_INVALID });
  }
}

function assertTimezone(timezone: string | null | undefined) {
  if (timezone && !isValidTimezone(timezone)) {
    throw new HTTPException(400, { message: "Unknown time zone" });
  }
}

function rethrowConflict(error: unknown): never {
  if (pgCode(error) === "23505") {
    const cause =
      (error as { constraint?: string; cause?: { constraint?: string } }) ?? {};
    const constraint = cause.constraint ?? cause.cause?.constraint;
    throw new HTTPException(409, {
      message:
        constraint === "site_register_item_unique"
          ? LOCATION_TAKEN
          : SITE_CODE_TAKEN,
    });
  }
  throw error;
}

export async function createSite(input: {
  workspaceId: string;
  userId: string;
  code: string;
  name: string;
  timezone?: string | null;
  registerItemId?: string | null;
}) {
  assertTimezone(input.timezone);
  await assertCodeFree(input.workspaceId, input.code);
  if (input.registerItemId) {
    await assertLocation(input.workspaceId, input.registerItemId);
  }
  const [row] = await db
    .insert(siteTable)
    .values({
      workspaceId: input.workspaceId,
      code: input.code,
      name: input.name,
      timezone: input.timezone ? normalizeTimezone(input.timezone) : null,
      registerItemId: input.registerItemId || null,
      createdBy: input.userId,
    })
    .returning()
    .catch(rethrowConflict);
  if (!row) throw new Error("Site insert returned no row");
  await publishEvent("site.created", {
    workspaceId: row.workspaceId,
    siteId: row.id,
    code: row.code,
    userId: input.userId,
  });
  return siteOut(row);
}

export async function updateSite(
  site: SiteRow,
  userId: string,
  patch: {
    code?: string;
    name?: string;
    timezone?: string | null;
    registerItemId?: string | null;
    archived?: boolean;
  },
) {
  assertTimezone(patch.timezone);
  if (patch.code !== undefined && patch.code !== site.code) {
    await assertCodeFree(site.workspaceId, patch.code, site.id);
  }
  if (patch.registerItemId) {
    await assertLocation(site.workspaceId, patch.registerItemId);
  }
  const set: Partial<typeof siteTable.$inferInsert> = {};
  if (patch.code !== undefined) set.code = patch.code;
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.timezone !== undefined) {
    set.timezone = patch.timezone ? normalizeTimezone(patch.timezone) : null;
  }
  if (patch.registerItemId !== undefined) {
    set.registerItemId = patch.registerItemId || null;
  }
  if (patch.archived !== undefined) {
    set.archivedAt = patch.archived ? (site.archivedAt ?? new Date()) : null;
  }
  if (Object.keys(set).length === 0) return siteOut(site);

  const [row] = await db
    .update(siteTable)
    .set(set)
    .where(eq(siteTable.id, site.id))
    .returning()
    .catch(rethrowConflict);
  if (!row) throw new HTTPException(404, { message: SITE_NOT_FOUND });

  const archivedChanged =
    patch.archived !== undefined &&
    Boolean(site.archivedAt) !== Boolean(row.archivedAt);
  await publishEvent(
    archivedChanged
      ? row.archivedAt
        ? "site.archived"
        : "site.unarchived"
      : "site.updated",
    {
      workspaceId: row.workspaceId,
      siteId: row.id,
      code: row.code,
      userId,
      changes: Object.keys(set),
    },
  );
  return siteOut(row);
}

/**
 * Deletes a site no record uses. App tables reference sites with
 * `restrict`, so a site in use is refused with 409 and stays archivable.
 */
export async function deleteSite(site: SiteRow, userId: string) {
  try {
    await db.delete(siteTable).where(eq(siteTable.id, site.id));
  } catch (error) {
    if (pgCode(error) === "23503") {
      throw new HTTPException(409, { message: SITE_IN_USE });
    }
    throw error;
  }
  await publishEvent("site.deleted", {
    workspaceId: site.workspaceId,
    siteId: site.id,
    code: site.code,
    userId,
  });
  return { id: site.id, deleted: true as const };
}
