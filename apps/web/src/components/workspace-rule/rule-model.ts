import type {
  WorkspaceRuleAction,
  WorkspaceRuleInput,
  WorkspaceRuleTrigger,
} from "@/fetchers/workspace-rule/workspace-rules";

// The workspace rule builder's draft and its checks, kept apart from the
// components so they can be tested without rendering.

export type TriggerType = WorkspaceRuleTrigger["type"];
export type ActionType = WorkspaceRuleAction["type"];

export const TRIGGER_TYPES = [
  "quality_issue_created",
  "quality_issue_closed",
  "inspection_failed",
  "maintenance_order_created",
  "maintenance_request_created",
  "maintenance_order_down",
  "maintenance_order_completed",
  "item_method_activated",
  "change_request_released",
  "lot_expiring",
  "lot_held",
  "lot_rejected",
  "lot_recall_opened",
  "work_order_released",
  "work_order_completed",
  "work_order_cancelled",
] as const satisfies readonly TriggerType[];

export const ACTION_TYPES = [
  "create_task",
  "notify",
  "set_task_priority",
  "set_task_due_date",
  "set_task_status",
] as const satisfies readonly ActionType[];

/** Static i18n keys (the i18n report forbids built keys). */
export const TRIGGER_LABEL_KEYS = {
  quality_issue_created: "workspaceRules:triggers.quality_issue_created",
  quality_issue_closed: "workspaceRules:triggers.quality_issue_closed",
  inspection_failed: "workspaceRules:triggers.inspection_failed",
  maintenance_order_created:
    "workspaceRules:triggers.maintenance_order_created",
  maintenance_request_created:
    "workspaceRules:triggers.maintenance_request_created",
  maintenance_order_down: "workspaceRules:triggers.maintenance_order_down",
  maintenance_order_completed:
    "workspaceRules:triggers.maintenance_order_completed",
  item_method_activated: "workspaceRules:triggers.item_method_activated",
  change_request_released: "workspaceRules:triggers.change_request_released",
  lot_expiring: "lots:list.rules.expiring",
  lot_held: "lots:list.rules.held",
  lot_rejected: "lots:list.rules.rejected",
  lot_recall_opened: "lots:list.rules.recallOpened",
  work_order_released: "production:orders.rules.released",
  work_order_completed: "production:orders.rules.completed",
  work_order_cancelled: "production:orders.rules.cancelled",
} as const satisfies Record<TriggerType, string>;

export const ACTION_LABEL_KEYS = {
  create_task: "workspaceRules:actions.create_task",
  notify: "workspaceRules:actions.notify",
  set_task_priority: "workspaceRules:actions.set_task_priority",
  set_task_due_date: "workspaceRules:actions.set_task_due_date",
  set_task_status: "workspaceRules:actions.set_task_status",
} as const satisfies Record<ActionType, string>;

/** The actions that change the record's own task. */
export const TASK_ACTIONS = new Set<ActionType>([
  "set_task_priority",
  "set_task_due_date",
  "set_task_status",
]);

/** Triggers whose record has no task of its own (set_task_* never act). */
export const TASKLESS_TRIGGERS = new Set<TriggerType>([
  "item_method_activated",
  "lot_expiring",
  "lot_held",
  "lot_rejected",
  "lot_recall_opened",
]);

/** Triggers that can be limited to projects. */
export function takesProjects(type: TriggerType): boolean {
  return (
    type === "quality_issue_created" ||
    type === "quality_issue_closed" ||
    type === "inspection_failed" ||
    type === "work_order_released" ||
    type === "work_order_completed" ||
    type === "work_order_cancelled"
  );
}

export type RuleDraft = {
  name: string;
  trigger: WorkspaceRuleTrigger;
  actions: WorkspaceRuleAction[];
};

export function emptyDraft(): RuleDraft {
  return {
    name: "",
    trigger: { type: "quality_issue_created" },
    actions: [],
  };
}

export function triggerOf(
  type: TriggerType,
  previous?: WorkspaceRuleTrigger,
): WorkspaceRuleTrigger {
  const projectIds =
    previous && "projectIds" in previous ? previous.projectIds : undefined;
  switch (type) {
    case "quality_issue_created":
    case "quality_issue_closed":
    case "work_order_released":
    case "work_order_completed":
    case "work_order_cancelled":
      return projectIds?.length ? { type, projectIds } : { type };
    case "inspection_failed":
      return projectIds?.length ? { type, projectIds } : { type };
    default:
      return { type };
  }
}

export function newAction(
  type: ActionType,
  defaults: { projectId?: string } = {},
): WorkspaceRuleAction {
  switch (type) {
    case "create_task":
      return {
        type,
        projectId: defaults.projectId ?? "",
        title: "{{record.number}} {{record.title}}",
        linkRecord: true,
      };
    case "notify":
      return { type, userIds: [], workspaceRoles: [] };
    case "set_task_priority":
      return { type, priority: "high" };
    case "set_task_due_date":
      return { type, offsetDays: 1 };
    case "set_task_status":
      return { type, columnName: "" };
  }
}

export type DraftIssue =
  | "name"
  | "actions"
  | "project"
  | "title"
  | "recipients"
  | "column";

/** What still blocks saving; empty when the draft can be sent. */
export function draftIssues(draft: RuleDraft): DraftIssue[] {
  const issues = new Set<DraftIssue>();
  if (!draft.name.trim()) issues.add("name");
  if (draft.actions.length === 0) issues.add("actions");
  for (const action of draft.actions) {
    if (action.type === "create_task") {
      if (!action.projectId) issues.add("project");
      if (!action.title.trim()) issues.add("title");
    }
    if (
      action.type === "notify" &&
      (action.userIds?.length ?? 0) + (action.workspaceRoles?.length ?? 0) === 0
    ) {
      issues.add("recipients");
    }
    if (action.type === "set_task_status" && !action.columnName.trim()) {
      issues.add("column");
    }
  }
  return [...issues];
}

/** The request body: empty optional texts and lists left out. */
export function draftToInput(draft: RuleDraft): WorkspaceRuleInput {
  const actions = draft.actions.map((action): WorkspaceRuleAction => {
    if (action.type === "create_task") {
      const { description, ...rest } = action;
      return description?.trim() ? { ...rest, description } : rest;
    }
    if (action.type === "notify") {
      return {
        type: "notify",
        ...(action.userIds?.length ? { userIds: action.userIds } : {}),
        ...(action.workspaceRoles?.length
          ? { workspaceRoles: action.workspaceRoles }
          : {}),
        ...(action.message?.trim() ? { message: action.message } : {}),
      };
    }
    return action;
  });
  return {
    name: draft.name.trim(),
    enabled: true,
    trigger: draft.trigger,
    actions,
  };
}
