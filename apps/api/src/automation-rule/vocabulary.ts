import { z } from "../openapi";
import { VALID_PRIORITIES } from "../task/validate-task-fields";

// The "When → If → Then" rule language: one trigger, optional conditions
// (AND/OR groups, two levels deep) and up to ten actions on the triggering
// task (a schedule with target "project" has no task: it only creates one). Everything here is plain data checked with Zod; the engine
// (engine.ts) evaluates it without a model. The rule compiler emits rules
// in exactly this schema (ai-rule/vocabulary.ts).
//
// References: columns, users, cycles, modules and custom fields by id;
// labels by name, because a label on a task is a copy of the workspace
// label with the same name.

const id = z.string().min(1).max(64);
const ids = (description: string) =>
  z.array(id).max(50).openapi({ description });
const labelName = z.string().trim().min(1).max(50);
const priority = z.enum(VALID_PRIORITIES);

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
  // A completed (or amended) inspection's outcome became fail.
  "inspection_failed",
  // A change request (the task's engineering change) moved to a stage.
  "change_request_stage_changed",
] as const;
export type TriggerType = (typeof TRIGGER_TYPES)[number];

/** Triggers the per-minute timer job fires (jobs.ts), not a change. */
export const TIMED_TRIGGER_TYPES = ["schedule", "not_started_within"] as const;
export type TimedTriggerType = (typeof TIMED_TRIGGER_TYPES)[number];

export function isTimedTrigger(type: string): type is TimedTriggerType {
  return (TIMED_TRIGGER_TYPES as readonly string[]).includes(type);
}

/** Number comparisons a condition or a threshold may use. */
export const NUMBER_OPS = ["gt", "gte", "lt", "lte"] as const;
export type NumberOp = (typeof NUMBER_OPS)[number];

/** List fields (multi-select, people): compared element by element. */
export const LIST_OPS = [
  "contains_any",
  "contains_all",
  "contains_none",
] as const;
/** Date and date-time fields: before/after a moment, or within a window. */
export const TIME_OPS = [
  "before",
  "after",
  "within_next",
  "within_last",
] as const;
export const TIME_UNITS = ["hours", "days"] as const;
/** How an approval request ended (task-approval/state.ts). */
export const APPROVAL_OUTCOMES = [
  "approved",
  "rejected",
  "changes_requested",
] as const;

/**
 * Custom field condition operators. Which ones a field accepts depends on
 * its type (field-compare.ts, opsForFieldFamily): equals/not_equals compare
 * the stored text; gt..between compare numbers; contains/not_contains look
 * for text; contains_any/all/none compare list elements; before..within_last
 * compare dates and date-times; empty/not_empty check whether a value is set.
 */
export const CUSTOM_FIELD_OPS = [
  "equals",
  "not_equals",
  ...NUMBER_OPS,
  "between",
  "empty",
  "not_empty",
  "contains",
  "not_contains",
  ...LIST_OPS,
  ...TIME_OPS,
] as const;
export type CustomFieldOp = (typeof CUSTOM_FIELD_OPS)[number];

/** Schedule repeats; "hours" and "minutes" take `every`. */
export const SCHEDULE_REPEATS = [
  "daily",
  "weekdays",
  "weekly",
  "hours",
  "minutes",
] as const;
/** Steps that divide a day or an hour evenly, so runs stay on the clock. */
export const SCHEDULE_HOUR_STEPS = [1, 2, 3, 4, 6, 8, 12] as const;
export const SCHEDULE_MINUTE_STEPS = [5, 10, 15, 20, 30] as const;

/** When a task counts as picked up for not_started_within. */
export const ACKNOWLEDGE_WHEN = ["started", "assigned", "either"] as const;

const ANY = "Empty or left out: any.";

export const automationTriggerSchema = z
  .discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("task_created"),
      fromIntake: z.boolean().optional().openapi({
        description: "Only tasks created by accepting an intake request.",
      }),
    }),
    z.strictObject({
      type: z.literal("status_changed"),
      from: ids(`Column ids the task left. ${ANY}`).optional(),
      to: ids(`Column ids the task entered. ${ANY}`).optional(),
    }),
    z.strictObject({
      type: z.literal("assignee_added"),
      userIds: ids(`Only when one of these people is added. ${ANY}`).optional(),
    }),
    z.strictObject({
      type: z.literal("assignee_removed"),
      userIds: ids(
        `Only when one of these people is removed. ${ANY}`,
      ).optional(),
    }),
    z.strictObject({
      type: z.literal("label_added"),
      labels: z
        .array(labelName)
        .max(20)
        .optional()
        .openapi({
          description: `Label names. ${ANY}`,
        }),
    }),
    z.strictObject({
      type: z.literal("label_removed"),
      labels: z
        .array(labelName)
        .max(20)
        .optional()
        .openapi({
          description: `Label names. ${ANY}`,
        }),
    }),
    z.strictObject({
      type: z.literal("priority_changed"),
      to: z
        .array(priority)
        .max(5)
        .optional()
        .openapi({
          description: `The new priority. ${ANY}`,
        }),
    }),
    z.strictObject({ type: z.literal("due_date_set") }),
    z.strictObject({ type: z.literal("due_date_passed") }),
    z.strictObject({ type: z.literal("comment_added") }),
    z.strictObject({
      type: z.literal("moved_to_cycle"),
      cycleIds: ids(`Cycle ids. ${ANY}`).optional(),
    }),
    z.strictObject({
      type: z.literal("moved_to_module"),
      moduleIds: ids(`Module ids. ${ANY}`).optional(),
    }),
    z.strictObject({
      type: z.literal("custom_field_changed"),
      fieldId: id.optional().openapi({
        description: `Only this custom field. ${ANY}`,
      }),
      to: z.string().max(500).optional().openapi({
        description:
          "Only when the new value is exactly this text. For multi-select and people fields: only when this element was added.",
      }),
      crosses: z
        .strictObject({
          op: z.enum(NUMBER_OPS),
          value: z.number().min(-1e12).max(1e12),
        })
        .optional()
        .openapi({
          description:
            "Number fields and number formulas (needs fieldId): only when the new value meets `op value` and the old value did not (an empty old value never does).",
        }),
    }),
    z.strictObject({
      type: z.literal("schedule"),
      repeat: z.enum(SCHEDULE_REPEATS),
      time: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
        .optional()
        .openapi({
          description:
            "HH:MM for daily, weekdays and weekly (default 09:00), in the time zone.",
        }),
      days: z
        .array(z.number().int().min(0).max(6))
        .min(1)
        .max(7)
        .optional()
        .openapi({ description: "weekly: the weekdays, 0 = Sunday." }),
      every: z.number().int().min(1).max(30).optional().openapi({
        description:
          "hours: 1, 2, 3, 4, 6, 8 or 12; minutes: 5, 10, 15, 20 or 30. Runs stay on the clock (every 4 hours: 00:00, 04:00, ...).",
      }),
      timezone: z.string().min(1).max(64).optional().openapi({
        description: "An IANA time zone. Left out: the workspace's.",
      }),
      target: z.enum(["tasks", "project"]).optional().openapi({
        description:
          "tasks (default): the actions run on every open task of the project that meets the conditions (at most 500 a run). project: the actions run once per run without a task; only create_task is allowed then.",
      }),
    }),
    z.strictObject({
      type: z.literal("not_started_within"),
      minutes: z.number().int().min(1).max(10_080).openapi({
        description:
          "Minutes after the task was created. Checked every minute; fires once per task.",
      }),
      until: z.enum(ACKNOWLEDGE_WHEN).optional().openapi({
        description:
          "What counts as picked up: started (default; the task left its not-started columns), assigned (someone is assigned) or either.",
      }),
    }),
    z.strictObject({
      type: z.literal("approval_resolved"),
      outcomes: z
        .array(z.enum(APPROVAL_OUTCOMES))
        .min(1)
        .max(3)
        .optional()
        .openapi({ description: `How the approval ended. ${ANY}` }),
    }),
    z.strictObject({
      type: z.literal("inspection_failed"),
      checklistIds: ids(`Checklist ids. ${ANY}`).optional(),
      criticalOnly: z.boolean().optional().openapi({
        description:
          "Only when a critical item failed. Left out or false: any failed inspection.",
      }),
    }),
    z.strictObject({
      type: z.literal("change_request_stage_changed"),
      stages: z
        .array(
          z.enum(["draft", "in_review", "approved", "released", "cancelled"]),
        )
        .min(1)
        .max(5)
        .optional()
        .openapi({ description: `The stage it moved to. ${ANY}` }),
    }),
  ])
  .openapi("AutomationTrigger", {
    description:
      "When the rule runs. due_date_passed is checked hourly and fires once per task and due date, for open tasks whose due date passed in the last two days. custom_field_changed fires when someone sets one task's custom field, or a formula's value changes because one task's inputs changed. approval_resolved fires when a task's approval request is approved, rejected or sent back for changes. inspection_failed fires when an inspection on the task completes as failed, or an amendment turns it to failed. change_request_stage_changed fires when the change request on the task moves to another stage (released included). schedule runs at set times. not_started_within is checked every minute and fires once per open task that nobody picked up within the minutes; it covers tasks whose deadline falls after the rule was last saved, at most a day back.",
  });
export type AutomationTrigger = z.infer<typeof automationTriggerSchema>;

export const automationConditionSchema = z
  .discriminatedUnion("field", [
    z.strictObject({
      field: z.literal("status"),
      op: z.enum(["is", "is_not"]),
      columnIds: z.array(id).min(1).max(50),
    }),
    z.strictObject({
      field: z.literal("labels"),
      op: z.enum(["contains", "not_contains"]).openapi({
        description:
          "contains: the task has one of the labels; not_contains: none of them.",
      }),
      labels: z.array(labelName).min(1).max(20),
    }),
    z.strictObject({
      field: z.literal("priority"),
      op: z.enum(["is", "is_not"]),
      values: z.array(priority).min(1).max(5),
    }),
    z.strictObject({
      field: z.literal("assignee"),
      op: z.enum(["is", "is_not", "empty", "not_empty"]).openapi({
        description:
          "is: one of the people is assigned; is_not: none of them is; empty and not_empty ignore userIds.",
      }),
      userIds: z.array(id).max(50).optional(),
    }),
    z.strictObject({
      field: z.literal("due_date"),
      op: z.enum(["set", "not_set"]),
    }),
    z.strictObject({
      field: z.literal("estimate"),
      op: z.enum(["set", "not_set", "gte", "lte"]),
      value: z.number().min(0).max(100_000).optional().openapi({
        description: "The points to compare with, for gte and lte.",
      }),
    }),
    z.strictObject({
      field: z.literal("title"),
      op: z.enum(["contains", "not_contains"]),
      value: z.string().trim().min(1).max(200).openapi({
        description: "Compared case-insensitively.",
      }),
    }),
    z.strictObject({
      field: z.literal("custom_field"),
      fieldId: id,
      op: z.enum(CUSTOM_FIELD_OPS).openapi({
        description:
          "equals/not_equals compare the text (text, url, dropdown, yes/no, number and date fields); gt, gte, lt, lte and between (inclusive) compare number fields and number formulas; contains/not_contains look for text in text and url fields (case-insensitive); contains_any/contains_all/contains_none compare the elements of multi-select and people fields with `values`; before/after compare date, date-time and date formula fields with `value`; within_next/within_last check that the value falls in the next or last `amount` `unit` (date fields: days only); empty/not_empty check whether a value is set.",
      }),
      value: z.string().max(500).optional().openapi({
        description:
          "The value to compare with: text, a number as text (the lower bound for between), a date (YYYY-MM-DD) for date fields, or a date-time with an offset for date-time fields. Not used by empty/not_empty, the list operators or within_next/within_last.",
      }),
      to: z.string().max(500).optional().openapi({
        description: "between: the upper bound.",
      }),
      values: z
        .array(z.string().trim().min(1).max(200))
        .min(1)
        .max(50)
        .optional()
        .openapi({
          description:
            "contains_any/contains_all/contains_none: option names (multi-select) or user ids (people).",
        }),
      amount: z.number().int().min(1).max(3650).optional().openapi({
        description: "within_next/within_last: how many units.",
      }),
      unit: z.enum(TIME_UNITS).optional().openapi({
        description:
          "within_next/within_last: hours (date-time fields only) or days.",
      }),
      previous: z.boolean().optional().openapi({
        description:
          "Check the value before the change instead of now. Only with the custom_field_changed trigger, for the field that changed.",
      }),
    }),
  ])
  .openapi("AutomationCondition");
export type AutomationCondition = z.infer<typeof automationConditionSchema>;

const leafGroupSchema = z.strictObject({
  op: z.enum(["and", "or"]),
  conditions: z.array(automationConditionSchema).min(1).max(20),
});

export const automationConditionGroupSchema = z
  .strictObject({
    op: z.enum(["and", "or"]),
    conditions: z
      .array(z.union([automationConditionSchema, leafGroupSchema]))
      .min(1)
      .max(20),
  })
  .openapi("AutomationConditionGroup", {
    description:
      "All (and) or any (or) of the conditions; an item may itself be a group of conditions.",
  });
export type AutomationConditionGroup = z.infer<
  typeof automationConditionGroupSchema
>;

/** The variables comment, subtask and notification templates may use. */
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

const template = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .openapi({
      description: `Text; may use ${TEMPLATE_VARIABLES.map((name) => `{{${name}}}`).join(", ")}.`,
    });

export const NOTIFY_ROLES = ["assignees", "creator", "lead"] as const;

/** How a created task links back to the task that triggered the rule. */
export const CREATE_TASK_LINKS = [
  "related",
  "blocks",
  "blocked_by",
  "none",
] as const;

export const automationActionSchema = z
  .discriminatedUnion("type", [
    z.strictObject({ type: z.literal("set_status"), columnId: id }),
    z.strictObject({
      type: z.literal("assign"),
      userIds: z.array(id).min(1).max(10),
    }),
    z.strictObject({
      type: z.literal("unassign"),
      userIds: z.array(id).max(10).openapi({
        description: "Empty: unassign everyone.",
      }),
    }),
    z.strictObject({ type: z.literal("add_label"), label: labelName }),
    z.strictObject({ type: z.literal("remove_label"), label: labelName }),
    z.strictObject({ type: z.literal("set_priority"), priority }),
    z.strictObject({
      type: z.literal("set_due_date"),
      offsetDays: z.number().int().min(0).max(365).openapi({
        description:
          "Days after the day the rule runs, in the workspace's time zone (0: today).",
      }),
    }),
    z.strictObject({
      type: z.literal("add_comment"),
      template: template(2000),
    }),
    z.strictObject({ type: z.literal("move_to_cycle"), cycleId: id }),
    z.strictObject({ type: z.literal("move_to_module"), moduleId: id }),
    z.strictObject({
      type: z.literal("create_subtask"),
      title: template(200),
    }),
    z.strictObject({
      type: z.literal("run_agent"),
      agentId: id.openapi({
        description: "The agent (agent id, not user id).",
      }),
      prompt: template(2000).openapi({
        description: `What the agent should do with the task. May use ${TEMPLATE_VARIABLES.map((name) => `{{${name}}}`).join(", ")}. The run acts for the person who last saved the rule (they need ai:use) and never starts for changes an agent made.`,
      }),
    }),
    z.strictObject({
      type: z.literal("notify"),
      userIds: z.array(id).max(20).optional(),
      roles: z.array(z.enum(NOTIFY_ROLES)).max(3).optional().openapi({
        description:
          "assignees: the task's assignees; creator: who created it; lead: the project lead.",
      }),
      workspaceRoles: z
        .array(z.string().trim().min(1).max(64))
        .max(10)
        .optional()
        .openapi({
          description:
            "Workspace role names (owner, admin, member or a custom role): everyone with one of them who can see the project, at most 50 people.",
        }),
      message: template(500).optional(),
    }),
    z.strictObject({
      type: z.literal("create_task"),
      projectId: id.optional().openapi({
        description:
          "Another project of the same workspace. Left out: this project. The person who saves the rule must be able to create tasks there, and every run checks it again.",
      }),
      title: template(200),
      description: template(5000).optional(),
      columnId: id.optional().openapi({
        description:
          "A column of the target project (not triage). Left out: its first open column.",
      }),
      priority: priority.optional(),
      assigneeIds: z.array(id).max(10).optional().openapi({
        description:
          "People to assign; they must see the target project, others are left out.",
      }),
      dueInDays: z.number().int().min(0).max(365).optional().openapi({
        description:
          "Due this many days after the day the rule runs, in the workspace's time zone.",
      }),
      labels: z.array(labelName).max(10).optional(),
      link: z.enum(CREATE_TASK_LINKS).optional().openapi({
        description:
          "How the new task links to the task that triggered the rule: related (default), blocks, blocked_by or none.",
      }),
    }),
  ])
  .openapi("AutomationAction");
export type AutomationAction = z.infer<typeof automationActionSchema>;
export type AutomationActionType = AutomationAction["type"];

export const automationRuleDefinitionSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  trigger: automationTriggerSchema,
  conditions: automationConditionGroupSchema.nullable().optional(),
  actions: z.array(automationActionSchema).min(1).max(10),
});
export type AutomationRuleDefinition = z.infer<
  typeof automationRuleDefinitionSchema
>;

/** Template variables a text uses that do not exist. */
export function unknownTemplateVariables(text: string): string[] {
  const known = new Set<string>(TEMPLATE_VARIABLES);
  const unknown = new Set<string>();
  for (const match of text.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)) {
    const name = match[1] ?? "";
    if (!known.has(name)) unknown.add(name);
  }
  return [...unknown];
}
