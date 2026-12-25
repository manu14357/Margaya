import { eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { columnTable } from "../../database/schema";
import { publishEvent } from "../../events";
import { VIRTUAL_STATUSES } from "../../task/validate-task-fields";
import { type ColumnGroup, resolveColumnGroupForCreate } from "../groups";

export function toSlug(name: string): string {
  const slug = name
    .normalize("NFKC")
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");

  return /[\p{L}\p{N}]/u.test(slug) ? slug : "";
}

async function createColumn({
  projectId,
  name,
  icon,
  color,
  group: requestedGroup,
  isFinal: requestedIsFinal,
  userId,
}: {
  projectId: string;
  name: string;
  icon?: string;
  color?: string;
  group?: ColumnGroup;
  isFinal?: boolean;
  userId: string;
}) {
  const { group, isFinal } = resolveColumnGroupForCreate({
    group: requestedGroup,
    isFinal: requestedIsFinal,
  });
  const slug = toSlug(name);

  if (!slug) {
    throw new HTTPException(400, {
      message: "Give the column a name with at least one letter or number",
    });
  }

  if ((VIRTUAL_STATUSES as readonly string[]).includes(slug)) {
    throw new HTTPException(409, {
      message: `"${name.trim()}" is reserved. Choose another column name.`,
    });
  }

  const existing = await db
    .select({ id: columnTable.id })
    .from(columnTable)
    .where(
      sql`${columnTable.projectId} = ${projectId} AND ${columnTable.slug} = ${slug}`,
    );

  if (existing.length > 0) {
    throw new HTTPException(409, {
      message: `This project already has a column named like "${name.trim()}". Choose another name.`,
    });
  }

  const [maxPos] = await db
    .select({
      maxPosition: sql<number>`COALESCE(MAX(${columnTable.position}), -1)`,
    })
    .from(columnTable)
    .where(eq(columnTable.projectId, projectId));

  const position = (maxPos?.maxPosition ?? -1) + 1;

  const [created] = await db
    .insert(columnTable)
    .values({
      projectId,
      name,
      slug,
      position,
      icon: icon || null,
      color: color || null,
      group,
      isFinal,
    })
    .returning();

  if (!created) {
    throw new HTTPException(500, { message: "Failed to create column" });
  }

  await publishEvent("column.created", {
    projectId,
    columnId: created.id,
    userId,
  });

  return created;
}

export default createColumn;
