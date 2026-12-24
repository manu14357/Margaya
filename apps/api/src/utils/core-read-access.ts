import { HTTPException } from "hono/http-exception";
import { openReadAreas } from "../api-key/scope";
import { type CoreRead, projectReach, roleReads } from "../project/visibility";

// Reading a project, its tasks and labels was once open to every member, so
// these routes name no permission of their own. What a role's Read switches
// say is held here, once, after the workspace is known. Which switch counts
// for which address is the list a custom API key's areas are held by
// (api-key/scope.ts). What a list may name is the list's own work
// (project/visibility.ts).

// Tasks listed by another resource's routes, which check that one's right.
const TASKS_ELSEWHERE =
  /^\/api\/(?:module\/[^/]+\/tasks|(?:module|cycle)\/task\/[^/]+|trash\/project\/[^/]+\/tasks)$/;
const PROJECT = /^\/api\/project\/[^/]+$/;
// Board settings, and the live hints of a project's screens.
const EITHER = /^\/api\/(?:estimate|ws)\/(?!user$)[^/]+$/;
// The person's own: what they may no longer read is left out of the answer.
const OWN = /^\/api\/(?:notification|task-draft|import-run)(?:\/|$)/;

const REFUSED: Record<CoreRead, string> = {
  project: "Your role can't read projects",
  task: "Your role can't read tasks",
  label: "Your role can't read labels",
};

/** The switches of which one must be on for this read; none for the rest. */
export function coreReadsFor(
  method: string,
  path: string,
): readonly CoreRead[] | null {
  if (method !== "GET" || OWN.test(path)) return null;
  if (TASKS_ELSEWHERE.test(path)) return ["task"];
  if (PROJECT.test(path)) return ["project"];
  if (EITHER.test(path)) return ["project", "task"];
  return openReadAreas(path) as readonly CoreRead[] | null;
}

/** Every way into a workspace passes here (validateWorkspaceAccess). */
export async function assertCoreRead(input: {
  userId: string;
  workspaceId: string;
  method: string;
  path: string;
  /** The request names a task, or something on one. */
  onTask: boolean;
  projectIds: readonly string[];
}): Promise<void> {
  const { userId, workspaceId, projectIds } = input;
  const mayRead = async (resource: CoreRead) => {
    if (resource === "label" || projectIds.length === 0) {
      return roleReads(userId, workspaceId, resource);
    }
    for (const projectId of projectIds) {
      const reach = await projectReach(userId, projectId);
      if (reach && !reach.reads[resource]) return false;
    }
    return true;
  };
  const refuse = (resource: CoreRead): never => {
    throw new HTTPException(403, { message: REFUSED[resource] });
  };

  if (input.onTask && !(await mayRead("task"))) refuse("task");
  const wanted = coreReadsFor(input.method, input.path);
  if (!wanted?.[0]) return;
  for (const resource of wanted) if (await mayRead(resource)) return;
  refuse(wanted[0]);
}
