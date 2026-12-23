import {
  changedTo,
  crossedThreshold,
  customFieldMatches,
} from "./field-compare";
import type {
  AutomationCondition,
  AutomationConditionGroup,
  AutomationTrigger,
} from "./vocabulary";

// Pure rule logic: does an event match a trigger, do a task's facts meet
// the conditions, and what does a template say. No database, no clock.

/** What happened, as the engine's subscribers read it from an event. */
export type TriggerEvent = { projectId: string; taskId: string } & (
  | { type: "task_created"; fromIntake: boolean }
  | { type: "status_changed"; from: string | null; to: string }
  | { type: "assignee_added" | "assignee_removed"; userId: string }
  | { type: "label_added" | "label_removed"; label: string }
  | { type: "priority_changed"; to: string }
  | { type: "due_date_set" | "due_date_passed" | "comment_added" }
  | { type: "moved_to_cycle"; cycleId: string }
  | { type: "moved_to_module"; moduleId: string }
  | {
      type: "custom_field_changed";
      fieldId: string;
      from: string | null;
      to: string | null;
    }
  | { type: "approval_resolved"; outcome: string }
  | { type: "inspection_failed"; checklistId: string; criticalFailed: boolean }
  | { type: "change_request_stage_changed"; stage: string }
  /** Timed triggers name the one rule the timer job fires. */
  | { type: "schedule" | "not_started_within"; ruleId: string }
);

/** A custom field change, as conditions and templates see it. */
export type FieldChange = {
  fieldId: string;
  fieldName: string;
  from: string | null;
  to: string | null;
  /** How templates show the values (lists joined, people by name). */
  fromText?: string;
  toText?: string;
};

/** One task as conditions and templates see it. */
export type TaskFacts = {
  id: string;
  projectId: string;
  number: number | null;
  title: string;
  /** The status slug. */
  status: string;
  columnId: string | null;
  priority: string;
  dueDate: Date | null;
  /** Points of the task's estimate, when numeric. */
  estimate: number | null;
  estimateSet: boolean;
  assigneeIds: readonly string[];
  labels: readonly string[];
  customFields: Readonly<Record<string, string | null>>;
  createdBy: string | null;
  projectSlug: string;
  projectName: string;
  leadId: string | null;
  /** Set while a custom_field_changed rule runs. */
  change?: FieldChange | null;
  /** The workspace's time zone, for relative date conditions. */
  timezone?: string;
};

/**
 * Column id to slug, so ids in rules compare with task statuses, and
 * status slug to its column group.
 */
export type RuleRefs = {
  columnSlugs: ReadonlyMap<string, string>;
  columnGroups?: ReadonlyMap<string, string>;
  /** The clock for relative date conditions (within_next/within_last). */
  now?: Date;
};

/** Column groups where work has not started yet. */
const NOT_STARTED_GROUPS = new Set(["triage", "backlog", "unstarted"]);

/**
 * Whether someone picked the task up, for not_started_within: it left its
 * not-started columns, someone is assigned, or either.
 */
export function pickedUp(
  until: "started" | "assigned" | "either" | undefined,
  task: Pick<TaskFacts, "status" | "assigneeIds">,
  refs: RuleRefs,
): boolean {
  const group = refs.columnGroups?.get(task.status);
  const started = group !== undefined && !NOT_STARTED_GROUPS.has(group);
  const assigned = task.assigneeIds.length > 0;
  switch (until ?? "started") {
    case "assigned":
      return assigned;
    case "either":
      return started || assigned;
    default:
      return started;
  }
}

const sameLabel = (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;

function inList(list: readonly string[] | undefined, value: string): boolean {
  return !list || list.length === 0 || list.includes(value);
}

function statusIn(
  columnIds: readonly string[] | undefined,
  slug: string | null,
  refs: RuleRefs,
): boolean {
  if (!columnIds || columnIds.length === 0) return true;
  if (!slug) return false;
  return columnIds.some((id) => refs.columnSlugs.get(id) === slug);
}

/** Whether an event fires a rule's trigger (before conditions). */
export function triggerMatches(
  trigger: AutomationTrigger,
  event: TriggerEvent,
  refs: RuleRefs,
): boolean {
  if (trigger.type !== event.type) return false;
  switch (event.type) {
    case "task_created":
      return trigger.type === "task_created" && trigger.fromIntake
        ? event.fromIntake
        : true;
    case "status_changed":
      return (
        trigger.type === "status_changed" &&
        statusIn(trigger.from, event.from, refs) &&
        statusIn(trigger.to, event.to, refs)
      );
    case "assignee_added":
    case "assignee_removed":
      return (
        (trigger.type === "assignee_added" ||
          trigger.type === "assignee_removed") &&
        inList(trigger.userIds, event.userId)
      );
    case "label_added":
    case "label_removed": {
      if (trigger.type !== "label_added" && trigger.type !== "label_removed") {
        return false;
      }
      const labels = trigger.labels ?? [];
      return (
        labels.length === 0 ||
        labels.some((label) => sameLabel(label, event.label))
      );
    }
    case "priority_changed":
      return (
        trigger.type === "priority_changed" &&
        inList(trigger.to as string[] | undefined, event.to)
      );
    case "moved_to_cycle":
      return (
        trigger.type === "moved_to_cycle" &&
        inList(trigger.cycleIds, event.cycleId)
      );
    case "moved_to_module":
      return (
        trigger.type === "moved_to_module" &&
        inList(trigger.moduleIds, event.moduleId)
      );
    case "approval_resolved":
      return (
        trigger.type === "approval_resolved" &&
        inList(trigger.outcomes, event.outcome)
      );
    case "inspection_failed":
      return (
        trigger.type === "inspection_failed" &&
        inList(trigger.checklistIds, event.checklistId) &&
        (!trigger.criticalOnly || event.criticalFailed)
      );
    case "change_request_stage_changed":
      return (
        trigger.type === "change_request_stage_changed" &&
        inList(trigger.stages, event.stage)
      );
    case "custom_field_changed": {
      if (trigger.type !== "custom_field_changed") return false;
      if (trigger.fieldId && trigger.fieldId !== event.fieldId) return false;
      if (
        trigger.to !== undefined &&
        !changedTo(event.from, event.to, trigger.to)
      ) {
        return false;
      }
      return (
        !trigger.crosses ||
        crossedThreshold(
          event.from,
          event.to,
          trigger.crosses.op,
          trigger.crosses.value,
        )
      );
    }
    default:
      return true;
  }
}

function conditionHolds(
  condition: AutomationCondition,
  task: TaskFacts,
  refs: RuleRefs,
): boolean {
  switch (condition.field) {
    case "status": {
      const hit =
        (task.columnId !== null &&
          condition.columnIds.includes(task.columnId)) ||
        statusIn(condition.columnIds, task.status, refs);
      return condition.op === "is" ? hit : !hit;
    }
    case "labels": {
      const hit = condition.labels.some((wanted) =>
        task.labels.some((label) => sameLabel(label, wanted)),
      );
      return condition.op === "contains" ? hit : !hit;
    }
    case "priority": {
      const hit = (condition.values as readonly string[]).includes(
        task.priority,
      );
      return condition.op === "is" ? hit : !hit;
    }
    case "assignee": {
      if (condition.op === "empty") return task.assigneeIds.length === 0;
      if (condition.op === "not_empty") return task.assigneeIds.length > 0;
      const wanted = condition.userIds ?? [];
      const hit = wanted.some((userId) => task.assigneeIds.includes(userId));
      return condition.op === "is" ? hit : !hit;
    }
    case "due_date":
      return condition.op === "set"
        ? task.dueDate !== null
        : task.dueDate === null;
    case "estimate": {
      if (condition.op === "set") return task.estimateSet;
      if (condition.op === "not_set") return !task.estimateSet;
      if (task.estimate === null || condition.value === undefined) {
        return false;
      }
      return condition.op === "gte"
        ? task.estimate >= condition.value
        : task.estimate <= condition.value;
    }
    case "title": {
      const hit = task.title
        .toLocaleLowerCase()
        .includes(condition.value.toLocaleLowerCase());
      return condition.op === "contains" ? hit : !hit;
    }
    case "custom_field": {
      // The value before the change, when this field is the one that
      // changed; any other field did not change, so now is before.
      const stored =
        condition.previous && task.change?.fieldId === condition.fieldId
          ? task.change.from
          : task.customFields[condition.fieldId];
      return customFieldMatches(
        stored,
        condition,
        refs.now
          ? { now: refs.now, timeZone: task.timezone ?? "UTC" }
          : undefined,
      );
    }
  }
}

type GroupItem = AutomationConditionGroup["conditions"][number];

function itemHolds(item: GroupItem, task: TaskFacts, refs: RuleRefs) {
  return "field" in item
    ? conditionHolds(item, task, refs)
    : groupHolds(item as AutomationConditionGroup, task, refs);
}

function groupHolds(
  group: AutomationConditionGroup,
  task: TaskFacts,
  refs: RuleRefs,
): boolean {
  return group.op === "and"
    ? group.conditions.every((item) => itemHolds(item, task, refs))
    : group.conditions.some((item) => itemHolds(item, task, refs));
}

/** Whether the task meets the rule's conditions; none always do. */
export function conditionsHold(
  conditions: AutomationConditionGroup | null | undefined,
  task: TaskFacts,
  refs: RuleRefs,
): boolean {
  if (!conditions) return true;
  return groupHolds(conditions, task, refs);
}

// Template values are inserted into Markdown that is rendered as HTML;
// angle brackets and ampersands are escaped so a title can't add markup.
function escapeValue(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export type TemplateValues = {
  /** Null for a scheduled run without a task: task variables go empty. */
  task: TaskFacts | null;
  statusName: string;
  ruleName: string;
  /** The project's name when there is no task. */
  projectName?: string;
  /** The day the rule runs (YYYY-MM-DD, workspace time zone). */
  today?: string;
};

/** A template with its {{variables}} filled in; unknown ones go empty. */
export function renderTemplate(
  text: string,
  { task, statusName, ruleName, projectName, today }: TemplateValues,
  options: { escape?: boolean } = {},
): string {
  const values: Record<string, string> = {
    "project.name": task?.projectName ?? projectName ?? "",
    "rule.name": ruleName,
    today: today ?? "",
  };
  if (task) {
    // The same key format as formatTaskKey (task-activity/task-snapshot.ts).
    values["task.title"] = task.title;
    values["task.key"] =
      `${task.projectSlug.toUpperCase()}-${task.number ?? 0}`;
    values["task.status"] = statusName;
    values["task.priority"] = task.priority;
    values["task.dueDate"] = task.dueDate
      ? task.dueDate.toISOString().slice(0, 10)
      : "";
    if (task.change) {
      values["change.field"] = task.change.fieldName;
      values["change.from"] = task.change.fromText ?? task.change.from ?? "";
      values["change.to"] = task.change.toText ?? task.change.to ?? "";
    }
  }
  const shouldEscape = options.escape ?? true;
  return text.replace(/\{\{\s*([^}]*?)\s*\}\}/g, (_match, name: string) => {
    const value = values[name] ?? "";
    return shouldEscape ? escapeValue(value) : value;
  });
}
