import type {
  AutomationAction,
  AutomationCondition,
  AutomationConditions,
  AutomationRuleInput,
  AutomationTrigger,
} from "@/fetchers/automation-rule/automation-rules";

// The "When → If → Then" rule as the editor holds it, with the building
// blocks the builder rows offer and the starting templates.

export type RuleDraft = {
  name: string;
  trigger: AutomationTrigger;
  conditions: AutomationConditions | null;
  actions: AutomationAction[];
};

export const TRIGGER_TYPES = [
  "task_created",
  "status_changed",
  "assignee_added",
  "assignee_removed",
  "label_added",
  "label_removed",
  "priority_changed",
  "due_date_set",
  "due_date_passed",
  "comment_added",
  "moved_to_cycle",
  "moved_to_module",
  "custom_field_changed",
  "schedule",
  "not_started_within",
  "approval_resolved",
  // Its label is settings:automationRules.triggers.inspection_failed.
  "inspection_failed",
  // The task's change request (Items module) moves to another stage.
  "change_request_stage_changed",
] as const satisfies readonly AutomationTrigger["type"][];
export type TriggerType = (typeof TRIGGER_TYPES)[number];

export const CONDITION_FIELDS = [
  "status",
  "labels",
  "priority",
  "assignee",
  "due_date",
  "estimate",
  "title",
  "custom_field",
] as const satisfies readonly AutomationCondition["field"][];
export type ConditionField = (typeof CONDITION_FIELDS)[number];

export const ACTION_TYPES = [
  "set_status",
  "assign",
  "unassign",
  "add_label",
  "remove_label",
  "set_priority",
  "set_due_date",
  "add_comment",
  "move_to_cycle",
  "move_to_module",
  "create_subtask",
  "notify",
  "run_agent",
  "create_task",
] as const satisfies readonly AutomationAction["type"][];
export type ActionType = (typeof ACTION_TYPES)[number];

export const PRIORITIES = [
  "no-priority",
  "low",
  "medium",
  "high",
  "urgent",
] as const;

export const NOTIFY_ROLES = ["assignees", "creator", "lead"] as const;

export const TEMPLATE_VARIABLES = [
  "task.title",
  "task.key",
  "task.status",
  "task.priority",
  "task.dueDate",
  "project.name",
  "rule.name",
  "change.field",
  "change.from",
  "change.to",
  "today",
] as const;

/** Number comparisons (custom number fields and thresholds). */
export const NUMBER_OPS = ["gt", "gte", "lt", "lte"] as const;
export type NumberOp = (typeof NUMBER_OPS)[number];

export const LIST_OPS = [
  "contains_any",
  "contains_all",
  "contains_none",
] as const;
export const TIME_OPS = [
  "before",
  "after",
  "within_next",
  "within_last",
] as const;
export const TIME_UNITS = ["hours", "days"] as const;
export const APPROVAL_OUTCOMES = [
  "approved",
  "rejected",
  "changes_requested",
] as const;

/** The stages a change request moves to (mirrors the API's vocabulary). */
export const CHANGE_REQUEST_STAGES = [
  "draft",
  "in_review",
  "approved",
  "released",
  "cancelled",
] as const;

/** How a field's values compare (mirrors the API's field-compare.ts). */
export type FieldFamily =
  | "number"
  | "date"
  | "datetime"
  | "list"
  | "text"
  | "choice"
  | "other";

type FieldLike = { type?: string; formulaResult?: string } | undefined;

export function fieldFamily(field: FieldLike): FieldFamily {
  switch (field?.type) {
    case "number":
      return "number";
    case "formula":
      return field.formulaResult === "date" ? "date" : "number";
    case "date":
      return "date";
    case "datetime":
      return "datetime";
    case "multi_select":
    case "person":
      return "list";
    case "text":
    case "url":
      return "text";
    case "dropdown":
    case "boolean":
      return "choice";
    default:
      return "other";
  }
}

const PRESENCE_OPS = ["empty", "not_empty"] as const;
const EQUALITY_OPS = ["equals", "not_equals", ...PRESENCE_OPS] as const;
const NUMBER_FIELD_OPS = [
  "equals",
  "not_equals",
  ...NUMBER_OPS,
  "between",
  "empty",
  "not_empty",
] as const;

/** The operators a condition on a field of this family offers. */
const OPS_BY_FAMILY: Record<FieldFamily, readonly string[]> = {
  number: NUMBER_FIELD_OPS,
  date: [...EQUALITY_OPS, ...TIME_OPS],
  datetime: [...PRESENCE_OPS, ...TIME_OPS],
  list: [...PRESENCE_OPS, ...LIST_OPS],
  text: [...EQUALITY_OPS, "contains", "not_contains"],
  choice: EQUALITY_OPS,
  other: EQUALITY_OPS,
};

/** Field types whose values compare in order (numbers, number formulas). */
export function isOrderedFieldType(field: FieldLike): boolean {
  return fieldFamily(field) === "number";
}

export function customFieldOps(field: FieldLike): readonly string[] {
  return OPS_BY_FAMILY[fieldFamily(field)];
}

export function isOrderedOp(op: string): boolean {
  return op === "between" || (NUMBER_OPS as readonly string[]).includes(op);
}

export function isListOp(op: string): boolean {
  return (LIST_OPS as readonly string[]).includes(op);
}

export function isRelativeTimeOp(op: string): boolean {
  return op === "within_next" || op === "within_last";
}

/** What kind of value input an operator takes. */
function valueKind(op: string) {
  if (op === "empty" || op === "not_empty") return "none";
  if (isOrderedOp(op)) return "number";
  if (isListOp(op)) return "list";
  if (isRelativeTimeOp(op)) return "window";
  if (op === "before" || op === "after") return "moment";
  return "text";
}

export const SCHEDULE_REPEATS = [
  "daily",
  "weekdays",
  "weekly",
  "hours",
  "minutes",
] as const;
export const SCHEDULE_HOUR_STEPS = [1, 2, 3, 4, 6, 8, 12] as const;
export const SCHEDULE_MINUTE_STEPS = [5, 10, 15, 20, 30] as const;
/** Sunday first, as the API counts them (0-6). */
export const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
export const ACKNOWLEDGE_WHEN = ["started", "assigned", "either"] as const;
export const CREATE_TASK_LINKS = [
  "related",
  "blocks",
  "blocked_by",
  "none",
] as const;

export const OPS_OF: Record<ConditionField, readonly string[]> = {
  status: ["is", "is_not"],
  labels: ["contains", "not_contains"],
  priority: ["is", "is_not"],
  assignee: ["is", "is_not", "empty", "not_empty"],
  due_date: ["set", "not_set"],
  estimate: ["set", "not_set", "gte", "lte"],
  title: ["contains", "not_contains"],
  custom_field: NUMBER_FIELD_OPS,
};

export function emptyTrigger(type: TriggerType): AutomationTrigger {
  switch (type) {
    case "schedule":
      return { type, repeat: "daily", time: "09:00" };
    case "not_started_within":
      return { type, minutes: 15 };
    default:
      return { type } as AutomationTrigger;
  }
}

export function emptyCondition(field: ConditionField): AutomationCondition {
  switch (field) {
    case "status":
      return { field, op: "is", columnIds: [] };
    case "labels":
      return { field, op: "contains", labels: [] };
    case "priority":
      return { field, op: "is", values: [] };
    case "assignee":
      return { field, op: "empty" };
    case "due_date":
      return { field, op: "set" };
    case "estimate":
      return { field, op: "set" };
    case "title":
      return { field, op: "contains", value: "" };
    case "custom_field":
      return { field, fieldId: "", op: "equals", value: "" };
  }
}

/** A custom field condition moved to another operator. */
export function withCustomFieldOp(
  condition: Extract<AutomationCondition, { field: "custom_field" }>,
  op: string,
): AutomationCondition {
  const {
    value: _value,
    to: _to,
    values: _values,
    amount: _amount,
    unit: _unit,
    ...rest
  } = condition;
  const kind = valueKind(op);
  const same = kind === valueKind(condition.op);
  switch (kind) {
    case "none":
      return { ...rest, op } as AutomationCondition;
    case "list":
      return {
        ...rest,
        op,
        values: same ? (condition.values ?? []) : [],
      } as AutomationCondition;
    case "window":
      return {
        ...rest,
        op,
        amount: same ? (condition.amount ?? 1) : 1,
        unit: same ? (condition.unit ?? "days") : "days",
      } as AutomationCondition;
    default:
      return {
        ...rest,
        op,
        value: same ? (condition.value ?? "") : "",
        ...(op === "between"
          ? { to: condition.op === "between" ? (condition.to ?? "") : "" }
          : {}),
      } as AutomationCondition;
  }
}

export function emptyAction(type: ActionType): AutomationAction {
  switch (type) {
    case "set_status":
      return { type, columnId: "" };
    case "assign":
      return { type, userIds: [] };
    case "unassign":
      return { type, userIds: [] };
    case "add_label":
    case "remove_label":
      return { type, label: "" };
    case "set_priority":
      return { type, priority: "high" };
    case "set_due_date":
      return { type, offsetDays: 1 };
    case "add_comment":
      return { type, template: "" };
    case "move_to_cycle":
      return { type, cycleId: "" };
    case "move_to_module":
      return { type, moduleId: "" };
    case "create_subtask":
      return { type, title: "" };
    case "notify":
      return { type, roles: ["assignees"] };
    case "run_agent":
      return { type, agentId: "", prompt: "" };
    case "create_task":
      return { type, title: "" };
  }
}

export function emptyDraft(): RuleDraft {
  return {
    name: "",
    trigger: emptyTrigger("status_changed"),
    conditions: null,
    actions: [emptyAction("assign")],
  };
}

type TemplateColumns = { id: string; name: string; slug: string }[];

/** A column whose name or slug mentions one of the words. */
function columnLike(columns: TemplateColumns, words: string[]) {
  return columns.find((column) =>
    words.some(
      (word) =>
        column.slug.includes(word) || column.name.toLowerCase().includes(word),
    ),
  );
}

export const TEMPLATE_IDS = ["reviewer", "intakeBugs", "overdue"] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

/** A ready-made rule; names come from i18n, ids from the project. */
export function templateDraft(
  id: TemplateId,
  { columns, name }: { columns: TemplateColumns; name: string },
): RuleDraft {
  switch (id) {
    case "reviewer": {
      const review = columnLike(columns, ["review"]);
      return {
        name,
        trigger: {
          type: "status_changed",
          ...(review ? { to: [review.id] } : {}),
        },
        conditions: null,
        actions: [{ type: "assign", userIds: [] }],
      };
    }
    case "intakeBugs":
      return {
        name,
        trigger: { type: "task_created", fromIntake: true },
        conditions: {
          op: "or",
          conditions: [
            { field: "title", op: "contains", value: "bug" },
            { field: "title", op: "contains", value: "error" },
          ],
        },
        actions: [{ type: "add_label", label: "bug" }],
      };
    case "overdue":
      return {
        name,
        trigger: { type: "due_date_passed" },
        conditions: null,
        actions: [
          { type: "set_priority", priority: "urgent" },
          { type: "notify", roles: ["assignees"] },
        ],
      };
  }
}

/** The body the API takes, from a draft. */
export function draftToInput(draft: RuleDraft): AutomationRuleInput {
  return {
    name: draft.name.trim(),
    trigger: draft.trigger,
    conditions:
      draft.conditions && draft.conditions.conditions.length > 0
        ? draft.conditions
        : null,
    actions: draft.actions,
  } as AutomationRuleInput;
}

const isNumber = (value: string | undefined) =>
  value !== undefined && value.trim() !== "" && Number.isFinite(Number(value));

/**
 * What still keeps the draft from saving, as i18n key suffixes under
 * `settings:automationRules.issues`; empty when it can be saved.
 */
export function draftIssues(draft: RuleDraft): string[] {
  const issues = new Set<string>();
  if (!draft.name.trim()) issues.add("name");
  const trigger = draft.trigger;
  if (trigger.type === "schedule") {
    if (
      (trigger.repeat === "hours" || trigger.repeat === "minutes") &&
      trigger.every === undefined
    ) {
      issues.add("scheduleEvery");
    }
    if (trigger.repeat === "weekly" && !trigger.days?.length) {
      issues.add("scheduleDays");
    }
    if (trigger.target === "project") {
      if (draft.actions.some((action) => action.type !== "create_task")) {
        issues.add("projectScheduleActions");
      }
      if (draft.conditions?.conditions.length) {
        issues.add("projectScheduleConditions");
      }
    }
  }
  if (
    trigger.type === "not_started_within" &&
    (!Number.isInteger(trigger.minutes) ||
      trigger.minutes < 1 ||
      trigger.minutes > 10_080)
  ) {
    issues.add("minutes");
  }
  if (trigger.type === "custom_field_changed" && trigger.crosses) {
    if (!trigger.fieldId) issues.add("thresholdField");
    if (!Number.isFinite(trigger.crosses.value)) issues.add("numberNeeded");
  }
  const walk = (items: NonNullable<RuleDraft["conditions"]>["conditions"]) => {
    for (const item of items) {
      if (!("field" in item)) {
        walk(item.conditions as typeof items);
        continue;
      }
      if (
        item.field === "custom_field" &&
        item.fieldId &&
        isOrderedOp(item.op) &&
        (!isNumber(item.value) || (item.op === "between" && !isNumber(item.to)))
      ) {
        issues.add("numberNeeded");
      }
    }
  };
  walk(draft.conditions?.conditions ?? []);
  if (!draftComplete(draft)) {
    issues.add("incomplete");
  }
  if (issues.size > 1) issues.delete("incomplete");
  return [...issues];
}

/** Whether the draft has every required value filled in. */
export function draftComplete(draft: RuleDraft): boolean {
  if (!draft.name.trim() || draft.actions.length === 0) return false;
  const conditionsOk = (draft.conditions?.conditions ?? []).every((item) => {
    if (!("field" in item)) return true;
    switch (item.field) {
      case "status":
        return item.columnIds.length > 0;
      case "labels":
        return item.labels.length > 0;
      case "priority":
        return item.values.length > 0;
      case "assignee":
        return (
          item.op === "empty" ||
          item.op === "not_empty" ||
          (item.userIds?.length ?? 0) > 0
        );
      case "estimate":
        return (
          item.op === "set" || item.op === "not_set" || item.value !== undefined
        );
      case "title":
        return item.value.trim().length > 0;
      case "custom_field":
        if (!item.fieldId) return false;
        if (item.op === "empty" || item.op === "not_empty") return true;
        if (isListOp(item.op)) return (item.values?.length ?? 0) > 0;
        if (isRelativeTimeOp(item.op)) {
          return Boolean(item.amount && item.amount >= 1 && item.unit);
        }
        if (item.op === "before" || item.op === "after") {
          return Boolean(item.value);
        }
        if (item.op === "contains" || item.op === "not_contains") {
          return Boolean(item.value?.trim());
        }
        if (isOrderedOp(item.op)) {
          return (
            isNumber(item.value) && (item.op !== "between" || isNumber(item.to))
          );
        }
        return item.value !== undefined;
      default:
        return true;
    }
  });
  const actionsOk = draft.actions.every((action) => {
    switch (action.type) {
      case "set_status":
        return Boolean(action.columnId);
      case "assign":
        return action.userIds.length > 0;
      case "add_label":
      case "remove_label":
        return action.label.trim().length > 0;
      case "add_comment":
        return action.template.trim().length > 0;
      case "create_subtask":
        return action.title.trim().length > 0;
      case "move_to_cycle":
        return Boolean(action.cycleId);
      case "move_to_module":
        return Boolean(action.moduleId);
      case "notify":
        return (
          (action.userIds?.length ?? 0) > 0 ||
          (action.roles?.length ?? 0) > 0 ||
          (action.workspaceRoles?.length ?? 0) > 0
        );
      case "run_agent":
        return Boolean(action.agentId) && action.prompt.trim().length > 0;
      case "create_task":
        return action.title.trim().length > 0;
      default:
        return true;
    }
  });
  const trigger = draft.trigger;
  const triggerOk =
    trigger.type === "schedule"
      ? (trigger.repeat !== "hours" && trigger.repeat !== "minutes") ||
        trigger.every !== undefined
      : trigger.type === "not_started_within"
        ? Number.isInteger(trigger.minutes) &&
          trigger.minutes >= 1 &&
          trigger.minutes <= 10_080
        : true;
  return conditionsOk && actionsOk && triggerOk;
}
