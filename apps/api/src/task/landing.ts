import { and, asc, eq, ne } from "drizzle-orm";
import type db from "../database";
import { columnTable } from "../database/schema";
import type { StatusLanding } from "./archive";
import { entryColumn, PLANNED_STATUS, type TaskGroup } from "./scope";

// Where a task that is created for someone (a copy, an import, an inspection
// follow-up) starts. A column that requires approval takes only tasks with
// an approved approval record (task-approval/guards.ts), which a new task
// never has; a direct create there is refused, but these paths fall back to
// the project's entry column so they keep working.

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Pick<Transaction, "select">;

export type LandingColumn = {
  id: string;
  slug: string;
  position: number;
  group: TaskGroup;
  requiresApproval: boolean;
};

/** A new task may start in the column: it does not require approval. */
export function openToNewTasks(column: { requiresApproval: boolean }): boolean {
  return !column.requiresApproval;
}

/** The project's columns outside triage, by position. */
export async function landingColumns(
  reader: Reader,
  projectId: string,
): Promise<LandingColumn[]> {
  return reader
    .select({
      id: columnTable.id,
      slug: columnTable.slug,
      position: columnTable.position,
      group: columnTable.group,
      requiresApproval: columnTable.requiresApproval,
    })
    .from(columnTable)
    .where(
      and(
        eq(columnTable.projectId, projectId),
        ne(columnTable.group, "triage"),
      ),
    )
    .orderBy(asc(columnTable.position));
}

/**
 * `landing` unless its column requires approval; then the entry column
 * among the columns a new task may start in, else `planned`.
 */
export function landingOutsideApproval(
  landing: StatusLanding,
  columns: readonly LandingColumn[],
): StatusLanding {
  if (!landing.columnId) return landing;
  const column = columns.find((candidate) => candidate.id === landing.columnId);
  if (!column || openToNewTasks(column)) return landing;
  const entry = entryColumn(columns.filter(openToNewTasks));
  return entry
    ? { status: entry.slug, columnId: entry.id, group: entry.group }
    : { status: PLANNED_STATUS, columnId: null, group: "backlog" };
}

/** landingOutsideApproval with the project's columns read now. */
export async function newTaskLanding(
  reader: Reader,
  projectId: string,
  landing: StatusLanding,
): Promise<StatusLanding> {
  if (!landing.columnId) return landing;
  return landingOutsideApproval(
    landing,
    await landingColumns(reader, projectId),
  );
}
