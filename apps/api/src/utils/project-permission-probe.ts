import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { projectTable } from "../database/schema";
import { hasWorkspacePermission } from "./require-workspace-permission";
import { validateWorkspaceAccess } from "./validate-workspace-access";

export type ProjectProbeAnswer = "ok" | "hidden" | "forbidden";

type PermissionMap = Record<string, string[]>;

/**
 * Whether the caller holds `permissions` in a project of the request's
 * workspace, with that project's restricted-role ceiling applied: "hidden"
 * for a project outside the workspace or one they can't see (answer 404),
 * "forbidden" when they see it but lack the rights (403). The request's own
 * project is set back afterwards.
 */
export async function probeProjectPermission(
  c: Context,
  projectId: string,
  permissions: PermissionMap,
): Promise<ProjectProbeAnswer> {
  const userId = c.get("userId") as string;
  const workspaceId = c.get("workspaceId") as string | undefined;
  if (!workspaceId) return "hidden";
  const [project] = await db
    .select({ workspaceId: projectTable.workspaceId })
    .from(projectTable)
    .where(eq(projectTable.id, projectId))
    .limit(1);
  if (!project || project.workspaceId !== workspaceId) return "hidden";
  try {
    await validateWorkspaceAccess(
      userId,
      workspaceId,
      c.get("apiKey")?.id,
      projectId,
    );
  } catch (error) {
    if (error instanceof HTTPException && error.status === 404) {
      return "hidden";
    }
    if (error instanceof HTTPException && error.status === 403) {
      return "forbidden";
    }
    throw error;
  }
  const savedProject = c.get("projectId");
  const savedProjects = c.get("projectIds");
  c.set("projectId", projectId);
  c.set("projectIds", undefined);
  try {
    return (await hasWorkspacePermission(c, permissions)) ? "ok" : "forbidden";
  } finally {
    c.set("projectId", savedProject);
    c.set("projectIds", savedProjects);
  }
}

/**
 * probeProjectPermission that throws: 404 with `notFound` for a hidden
 * project, 403 with `forbidden` without the rights.
 */
export async function assertProjectPermission(
  c: Context,
  projectId: string,
  permissions: PermissionMap,
  messages: { notFound: string; forbidden: string },
) {
  const answer = await probeProjectPermission(c, projectId, permissions);
  if (answer === "hidden") {
    throw new HTTPException(404, { message: messages.notFound });
  }
  if (answer === "forbidden") {
    throw new HTTPException(403, { message: messages.forbidden });
  }
}
