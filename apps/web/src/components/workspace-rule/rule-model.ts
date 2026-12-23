import type {
  WorkspaceRuleAction,
  WorkspaceRuleFlow,
  WorkspaceRuleInput,
  WorkspaceRuleTrigger,
} from "@/fetchers/workspace-rule/workspace-rules";
import { conditionComplete, flowActions, flowShapeIssues } from "./flow-model";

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
  "work_order_late",
  "work_order_back_on_time",
  "sales_quote_sent",
  "sales_quote_accepted",
  "sales_quote_lost",
  "sales_quote_expired",
  "sales_order_confirmed",
  "sales_order_shipped",
  "sales_order_cancelled",
  "sales_order_late",
  "service_job_created",
  "service_job_completed",
  "service_estimate_approved",
  "service_estimate_declined",
  "service_return_authorized",
  "service_return_received",
  "service_return_closed",
  "skill_expiring",
  "time_week_submitted",
  "time_week_approved",
  "time_week_returned",
  "purchase_order_released",
  "purchase_order_confirmed",
  "purchase_order_received",
  "supplier_bill_created",
  "supplier_bill_approved",
  "stock_document_posted",
  "stock_below_minimum",
  "inspection_lot_accepted",
  "inspection_lot_rejected",
  "sales_invoice_overdue",
] as const satisfies readonly TriggerType[];

export const ACTION_TYPES = [
  "create_task",
  "notify",
  "assign_task",
  "set_task_priority",
  "set_task_due_date",
  "set_task_status",
  "post_to_chat",
  "send_webhook",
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
  work_order_late: "scheduling:settings.rules.late",
  work_order_back_on_time: "scheduling:settings.rules.backOnTime",
  sales_quote_sent: "sales:quotes.rules.sent",
  sales_quote_accepted: "sales:quotes.rules.accepted",
  sales_quote_lost: "sales:quotes.rules.lost",
  sales_quote_expired: "sales:quotes.rules.expired",
  sales_order_confirmed: "sales:orders.rules.confirmed",
  sales_order_shipped: "sales:orders.rules.shipped",
  sales_order_cancelled: "sales:orders.rules.cancelled",
  sales_order_late: "sales:orders.rules.late",
  service_job_created: "service:jobs.rules.created",
  service_job_completed: "service:jobs.rules.completed",
  service_estimate_approved: "service:jobs.rules.estimateApproved",
  service_estimate_declined: "service:jobs.rules.estimateDeclined",
  service_return_authorized: "service:returns.rules.authorized",
  service_return_received: "service:returns.rules.received",
  service_return_closed: "service:returns.rules.closed",
  skill_expiring: "people:skills.rules.expiring",
  time_week_submitted: "people:weeks.rules.submitted",
  time_week_approved: "people:weeks.rules.approved",
  time_week_returned: "people:weeks.rules.returned",
  purchase_order_released: "workspaceRules:triggers.purchase_order_released",
  purchase_order_confirmed: "workspaceRules:triggers.purchase_order_confirmed",
  purchase_order_received: "workspaceRules:triggers.purchase_order_received",
  supplier_bill_created: "workspaceRules:triggers.supplier_bill_created",
  supplier_bill_approved: "workspaceRules:triggers.supplier_bill_approved",
  stock_document_posted: "workspaceRules:triggers.stock_document_posted",
  stock_below_minimum: "workspaceRules:triggers.stock_below_minimum",
  inspection_lot_accepted: "workspaceRules:triggers.inspection_lot_accepted",
  inspection_lot_rejected: "workspaceRules:triggers.inspection_lot_rejected",
  sales_invoice_overdue: "workspaceRules:triggers.sales_invoice_overdue",
} as const satisfies Record<TriggerType, string>;

export const ACTION_LABEL_KEYS = {
  create_task: "workspaceRules:actions.create_task",
  notify: "workspaceRules:actions.notify",
  assign_task: "workspaceRules:actions.assign_task",
  set_task_priority: "workspaceRules:actions.set_task_priority",
  set_task_due_date: "workspaceRules:actions.set_task_due_date",
  set_task_status: "workspaceRules:actions.set_task_status",
  post_to_chat: "workspaceRules:actions.post_to_chat",
  send_webhook: "workspaceRules:actions.send_webhook",
} as const satisfies Record<ActionType, string>;

/** The actions that change the record's own task. */
export const TASK_ACTIONS = new Set<ActionType>([
  "assign_task",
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
  "sales_quote_sent",
  "sales_quote_accepted",
  "sales_quote_lost",
  "sales_quote_expired",
  "sales_order_confirmed",
  "sales_order_shipped",
  "sales_order_cancelled",
  "sales_order_late",
  "service_return_authorized",
  "service_return_received",
  "service_return_closed",
  "skill_expiring",
  "time_week_submitted",
  "time_week_approved",
  "time_week_returned",
  "purchase_order_released",
  "purchase_order_confirmed",
  "purchase_order_received",
  "supplier_bill_created",
  "supplier_bill_approved",
  "stock_document_posted",
  "stock_below_minimum",
  "inspection_lot_accepted",
  "inspection_lot_rejected",
  "sales_invoice_overdue",
]);

/** Triggers that can be limited to projects. */
export function takesProjects(type: TriggerType): boolean {
  return (
    type === "quality_issue_created" ||
    type === "quality_issue_closed" ||
    type === "inspection_failed" ||
    type === "work_order_released" ||
    type === "work_order_completed" ||
    type === "work_order_cancelled" ||
    type === "work_order_late" ||
    type === "work_order_back_on_time" ||
    type === "service_job_created" ||
    type === "service_job_completed" ||
    type === "service_estimate_approved" ||
    type === "service_estimate_declined"
  );
}

export type RuleDraft = {
  name: string;
  trigger: WorkspaceRuleTrigger;
  /** A list rule's actions; ignored while flow is set. */
  actions: WorkspaceRuleAction[];
  /** The canvas; null for a list rule. */
  flow: WorkspaceRuleFlow | null;
};

export function emptyDraft(): RuleDraft {
  return {
    name: "",
    trigger: { type: "quality_issue_created" },
    actions: [],
    flow: null,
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
    case "work_order_late":
    case "work_order_back_on_time":
    case "service_job_created":
    case "service_job_completed":
    case "service_estimate_approved":
    case "service_estimate_declined":
      return projectIds?.length ? { type, projectIds } : { type };
    case "inspection_failed":
      return projectIds?.length ? { type, projectIds } : { type };
    // Triggers without options. TypeScript checks `{ type }` against the
    // trigger union only for up to 25 types at once, hence two groups.
    case "maintenance_order_created":
    case "maintenance_request_created":
    case "maintenance_order_down":
    case "maintenance_order_completed":
    case "item_method_activated":
    case "change_request_released":
    case "lot_expiring":
    case "lot_held":
    case "lot_rejected":
    case "lot_recall_opened":
    case "sales_quote_sent":
    case "sales_quote_accepted":
    case "sales_quote_lost":
    case "sales_quote_expired":
    case "sales_order_confirmed":
    case "sales_order_shipped":
    case "sales_order_cancelled":
    case "sales_order_late":
      return { type };
    case "service_return_authorized":
    case "service_return_received":
    case "service_return_closed":
    case "skill_expiring":
    case "time_week_submitted":
    case "time_week_approved":
    case "time_week_returned":
    case "purchase_order_released":
    case "purchase_order_confirmed":
    case "purchase_order_received":
    case "stock_document_posted":
    case "stock_below_minimum":
    case "inspection_lot_accepted":
    case "inspection_lot_rejected":
    case "sales_invoice_overdue":
    case "supplier_bill_created":
    case "supplier_bill_approved":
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
    case "assign_task":
      return { type, userIds: [] };
    case "set_task_priority":
      return { type, priority: "high" };
    case "set_task_due_date":
      return { type, offsetDays: 1 };
    case "set_task_status":
      return { type, columnName: "" };
    case "post_to_chat":
      return { type, integrationId: "" };
    case "send_webhook":
      return { type, webhookId: "" };
  }
}

export type DraftIssue =
  | "name"
  | "actions"
  | "project"
  | "title"
  | "recipients"
  | "assignees"
  | "column"
  | "destination"
  | "condition"
  | "flow";

/** What still blocks saving; empty when the draft can be sent. */
export function draftIssues(draft: RuleDraft): DraftIssue[] {
  const issues = new Set<DraftIssue>();
  if (!draft.name.trim()) issues.add("name");
  const actions = draft.flow ? flowActions(draft.flow) : draft.actions;
  if (actions.length === 0) issues.add("actions");
  if (draft.flow) {
    const shape = flowShapeIssues(draft.flow).filter(
      (issue) => issue !== "empty",
    );
    if (shape.length > 0) issues.add("flow");
    for (const node of draft.flow.nodes) {
      if (node.kind === "condition" && !conditionComplete(node.condition)) {
        issues.add("condition");
      }
    }
  }
  for (const action of actions) {
    if (action.type === "assign_task" && action.userIds.length === 0) {
      issues.add("assignees");
    }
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
    if (
      (action.type === "post_to_chat" && !action.integrationId) ||
      (action.type === "send_webhook" && !action.webhookId)
    ) {
      issues.add("destination");
    }
  }
  return [...issues];
}

/** One action as the API wants it: empty optional texts and lists left out. */
export function cleanAction(action: WorkspaceRuleAction): WorkspaceRuleAction {
  return cleanActions([action])[0] ?? action;
}

/** The request body: a canvas rule sends its flow, a list rule its actions. */
export function draftToInput(draft: RuleDraft): WorkspaceRuleInput {
  if (draft.flow) {
    return {
      name: draft.name.trim(),
      enabled: true,
      trigger: draft.trigger,
      flow: {
        ...draft.flow,
        nodes: draft.flow.nodes.map((node) =>
          node.kind === "action"
            ? { ...node, action: cleanAction(node.action) }
            : node,
        ),
      },
    };
  }
  return {
    name: draft.name.trim(),
    enabled: true,
    trigger: draft.trigger,
    actions: cleanActions(draft.actions),
    flow: null,
  };
}

function cleanActions(
  list: readonly WorkspaceRuleAction[],
): WorkspaceRuleAction[] {
  return list.map((action): WorkspaceRuleAction => {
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
    if (action.type === "post_to_chat" || action.type === "send_webhook") {
      const { message, ...rest } = action;
      return message?.trim() ? { ...rest, message } : rest;
    }
    return action;
  });
}
