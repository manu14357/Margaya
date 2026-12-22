import { and, eq, inArray } from "drizzle-orm";
import db from "../database";
import { projectTable } from "../database/schema";
import { hiddenProjectIds } from "../project/visibility";
import type { Change } from "./changes";

// The workspace setting "hold changes that reach another project"
// (workspace_ai_setting.hold_cross_project_writes).
//
// A run's home project is the project it started in (ai_run.project_id),
// whatever started it: the task's project for a mention, a reply, an
// assignment, Run agent (also through MCP or A2A), an automation rule and an
// intake request; the schedule's project for a scheduled run; the earlier
// run's project for a follow-up. Every run is queued with one. A run that
// lost it (the project was deleted) has no home: then every change counts
// as reaching another project.
//
// What a change reaches: the project it writes in, and for a task link also
// the other task's project, since the link shows on both tasks. No agent
// tool writes workspace-level objects or moves items between projects, and
// text that only names something in another project stays where it was
// written, so those need no rule here.

/** Every project a change writes in or shows data in. */
export function changeReach(change: Change): string[] {
  const ids = new Set<string>([change.projectId]);
  if (change.op === "link_tasks" && change.targetProjectId) {
    ids.add(change.targetProjectId);
  }
  if (change.op === "link_record_task") ids.add(change.linkedProjectId);
  if (change.op === "bulk_set_status") {
    for (const item of change.items) ids.add(item.projectId);
  }
  return [...ids];
}

/** The projects a change reaches outside the run's home project. */
export function projectsOutsideHome(
  change: Change,
  homeProjectId: string | null,
): string[] {
  const reach = changeReach(change);
  return homeProjectId ? reach.filter((id) => id !== homeProjectId) : reach;
}

export type OtherProject = {
  /** Null when the reader can't see that project. */
  name: string | null;
};

/**
 * For each change, the first project it reaches outside its run's home
 * project (null: it stays home), so a reviewer is told plainly. A project
 * the reader can't see is reported without its name.
 */
export async function otherProjects(input: {
  workspaceId: string;
  userId: string;
  entries: {
    change: Record<string, unknown> | null;
    homeProjectId: string | null;
  }[];
}): Promise<(OtherProject | null)[]> {
  const outside = input.entries.map((entry) =>
    typeof entry.change?.projectId === "string"
      ? (projectsOutsideHome(
          entry.change as unknown as Change,
          entry.homeProjectId,
        )[0] ?? null)
      : null,
  );
  const ids = [...new Set(outside.filter((id): id is string => id !== null))];
  if (ids.length === 0) return outside.map(() => null);
  const [rows, hidden] = await Promise.all([
    db
      .select({ id: projectTable.id, name: projectTable.name })
      .from(projectTable)
      .where(
        and(
          eq(projectTable.workspaceId, input.workspaceId),
          inArray(projectTable.id, ids),
        ),
      ),
    hiddenProjectIds(input.userId, input.workspaceId),
  ]);
  const names = new Map(
    rows
      .filter((row) => !hidden.includes(row.id))
      .map((row) => [row.id, row.name]),
  );
  return outside.map((id) =>
    id === null ? null : { name: names.get(id) ?? null },
  );
}
