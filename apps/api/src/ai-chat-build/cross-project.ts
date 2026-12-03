import type { PlanFacts } from "./facts";
import type { ChatBuildAction } from "./schema";

// Autopilot under the workspace setting "hold changes that reach another
// project" (workspace_ai_setting.hold_cross_project_writes): a plan is
// applied without review only when every action stays in the project the
// chat is about. A chat with no project has no home, so nothing is applied
// unreviewed; neither is an action on the workspace itself (a new project,
// a label) or one whose target can't be placed. Pure.

const TASK_KEYS = ["taskId", "targetTaskId", "parentTaskId"] as const;

export function planStaysInProject(
  actions: readonly ChatBuildAction[],
  facts: Pick<PlanFacts, "tasks" | "cycles" | "modules">,
  homeProjectId: string | null | undefined,
): boolean {
  if (!homeProjectId) return false;
  const taskProject = new Map(facts.tasks.map((t) => [t.id, t.projectId]));
  const cycleProject = new Map(facts.cycles.map((c) => [c.id, c.projectId]));
  const moduleProject = new Map(facts.modules.map((m) => [m.id, m.projectId]));
  for (const action of actions) {
    if (action.op === "create_project" || action.op === "create_label") {
      return false;
    }
    const params = action.params as Record<string, unknown>;
    // Only a new project has a temp ref; things created earlier in the plan
    // (taskRef, cycleRef, moduleRef) were placed by their own action.
    if (params.projectRef !== undefined) return false;
    const projects: (string | undefined)[] = [];
    if (typeof params.projectId === "string") projects.push(params.projectId);
    for (const key of TASK_KEYS) {
      const id = params[key];
      if (typeof id === "string") projects.push(taskProject.get(id));
    }
    if (Array.isArray(params.taskIds)) {
      for (const id of params.taskIds) projects.push(taskProject.get(id));
    }
    if (typeof params.cycleId === "string") {
      projects.push(cycleProject.get(params.cycleId));
    }
    if (typeof params.moduleId === "string") {
      projects.push(moduleProject.get(params.moduleId));
    }
    if (projects.some((projectId) => projectId !== homeProjectId)) return false;
  }
  return true;
}
