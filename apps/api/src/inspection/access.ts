import { eq } from "drizzle-orm";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inspectionChecklistTable,
  inspectionRunTable,
  projectTable,
  taskTable,
} from "../database/schema";
import { requireProjectFeature } from "../project/features";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";

export const CHECKLIST_NOT_FOUND = "Checklist not found";
export const RUN_NOT_FOUND = "Inspection not found";

type Located =
  | { workspaceId: string; projectId: string; deletedAt: Date | null }
  | undefined;

async function locate(c: Context, next: Next, found: Located, message: string) {
  const userId = c.get("userId");
  if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
  // A trashed project's inspections read as gone.
  if (!found || found.deletedAt) throw new HTTPException(404, { message });
  // 404 for a project the caller can't see; caps rights by project role.
  await validateWorkspaceAccess(
    userId,
    found.workspaceId,
    c.get("apiKey")?.id,
    found.projectId,
  );
  c.set("workspaceId", found.workspaceId);
  c.set("projectId", found.projectId);
  return next();
}

/** Resolves `{checklistId}` to its project and workspace (raw param). */
export function checklistAccess(idKey = "checklistId") {
  return async (c: Context, next: Next) => {
    const id = c.req.param(idKey);
    const [row] = id
      ? await db
          .select({
            workspaceId: inspectionChecklistTable.workspaceId,
            projectId: inspectionChecklistTable.projectId,
            deletedAt: projectTable.deletedAt,
          })
          .from(inspectionChecklistTable)
          .innerJoin(
            projectTable,
            eq(projectTable.id, inspectionChecklistTable.projectId),
          )
          .where(eq(inspectionChecklistTable.id, id))
          .limit(1)
      : [];
    return locate(c, next, row, CHECKLIST_NOT_FOUND);
  };
}

/**
 * Resolves `{runId}` to its project and workspace. A run whose task is in
 * the trash reads as gone with it.
 */
export function runAccess(idKey = "runId") {
  return async (c: Context, next: Next) => {
    const id = c.req.param(idKey);
    const [row] = id
      ? await db
          .select({
            workspaceId: inspectionRunTable.workspaceId,
            projectId: inspectionRunTable.projectId,
            deletedAt: projectTable.deletedAt,
            taskDeletedAt: taskTable.deletedAt,
          })
          .from(inspectionRunTable)
          .innerJoin(
            projectTable,
            eq(projectTable.id, inspectionRunTable.projectId),
          )
          .innerJoin(taskTable, eq(taskTable.id, inspectionRunTable.taskId))
          .where(eq(inspectionRunTable.id, id))
          .limit(1)
      : [];
    return locate(
      c,
      next,
      row && { ...row, deletedAt: row.deletedAt ?? row.taskDeletedAt },
      RUN_NOT_FOUND,
    );
  };
}

/** The feature gate for `/project/{projectId}` routes. */
export const requireInspectionsForProject =
  requireProjectFeature("inspections");

/** The feature gate for task routes. */
export const requireInspectionsForTask = requireProjectFeature("inspections", {
  resource: "task",
  key: "taskId",
});

/** The feature gate after checklistAccess / runAccess. */
export const requireInspectionsForEntity = requireProjectFeature(
  "inspections",
  { resolveProjectId: async (c) => c.get("projectId") ?? null },
);
