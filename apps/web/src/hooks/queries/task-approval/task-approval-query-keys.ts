// Every approval query shares the ["task-approval"] prefix, so one
// invalidation refreshes panels, badges, settings and "awaiting me" lists.
export const taskApprovalKeys = {
  all: ["task-approval"] as const,
  task: (taskId: string) => ["task-approval", "task", taskId] as const,
  summary: (projectId: string) =>
    ["task-approval", "summary", projectId] as const,
  settings: (projectId: string) =>
    ["task-approval", "settings", projectId] as const,
  candidates: (projectId: string) =>
    ["task-approval", "candidates", projectId] as const,
  mine: (workspaceId: string, filter: "awaiting" | "requested") =>
    ["task-approval", "mine", workspaceId, filter] as const,
};
