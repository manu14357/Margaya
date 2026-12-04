import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { isClosedGroup } from "../../column/groups";
import db from "../../database";
import { columnTable } from "../../database/schema";
import { publishEvent } from "../../events";

export const LOCK_OPEN_COLUMN_MESSAGE =
  "Only completed or cancelled columns can lock their tasks.";

/** The project's columns (triage aside) with their approval settings. */
export async function getApprovalSettings(projectId: string) {
  const columns = await db
    .select({
      id: columnTable.id,
      name: columnTable.name,
      slug: columnTable.slug,
      group: columnTable.group,
      position: columnTable.position,
      requiresApproval: columnTable.requiresApproval,
      locksTasks: columnTable.locksTasks,
    })
    .from(columnTable)
    .where(
      and(
        eq(columnTable.projectId, projectId),
        ne(columnTable.group, "triage"),
      ),
    )
    .orderBy(asc(columnTable.position), asc(columnTable.id));
  return { columns };
}

/**
 * Sets "requires approval" and "locks tasks" on the listed columns of the
 * project. Columns left out keep their settings. Locking applies only to
 * completed or cancelled columns.
 */
export async function updateApprovalSettings(input: {
  projectId: string;
  userId: string;
  columns: {
    columnId: string;
    requiresApproval: boolean;
    locksTasks: boolean;
  }[];
}) {
  const ids = [...new Set(input.columns.map((column) => column.columnId))];
  const existing = ids.length
    ? await db
        .select({
          id: columnTable.id,
          name: columnTable.name,
          group: columnTable.group,
          requiresApproval: columnTable.requiresApproval,
          locksTasks: columnTable.locksTasks,
        })
        .from(columnTable)
        .where(
          and(
            eq(columnTable.projectId, input.projectId),
            inArray(columnTable.id, ids),
            ne(columnTable.group, "triage"),
          ),
        )
    : [];
  const groups = new Map(existing.map((column) => [column.id, column.group]));
  for (const column of input.columns) {
    const group = groups.get(column.columnId);
    if (!group) {
      throw new HTTPException(400, {
        message: "Every column must belong to this project.",
      });
    }
    if (column.locksTasks && !isClosedGroup(group)) {
      throw new HTTPException(400, { message: LOCK_OPEN_COLUMN_MESSAGE });
    }
  }

  await db.transaction(async (tx) => {
    for (const column of input.columns) {
      await tx
        .update(columnTable)
        .set({
          requiresApproval: column.requiresApproval,
          locksTasks: column.locksTasks,
        })
        .where(
          and(
            eq(columnTable.id, column.columnId),
            eq(columnTable.projectId, input.projectId),
          ),
        );
    }
  });

  // What changed, for the audit log (audit-log/capture-events.ts).
  const before = new Map(existing.map((column) => [column.id, column]));
  const changes = input.columns.flatMap((column) => {
    const old = before.get(column.columnId);
    if (
      !old ||
      (old.requiresApproval === column.requiresApproval &&
        old.locksTasks === column.locksTasks)
    ) {
      return [];
    }
    return [
      {
        columnId: column.columnId,
        name: old.name,
        requiresApproval: column.requiresApproval,
        locksTasks: column.locksTasks,
        previous: {
          requiresApproval: old.requiresApproval,
          locksTasks: old.locksTasks,
        },
      },
    ];
  });

  await publishEvent("project.approval_settings_changed", {
    projectId: input.projectId,
    userId: input.userId,
    columns: changes,
  });

  return getApprovalSettings(input.projectId);
}
