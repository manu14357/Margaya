import { describe, expect, it } from "vitest";
import {
  conditionsHold,
  pickedUp,
  renderTemplate,
  type TaskFacts,
  type TriggerEvent,
  triggerMatches,
} from "../../../apps/api/src/automation-rule/evaluate";
import {
  changedTo,
  crossedThreshold,
  customFieldMatches,
  fieldFamily,
  OPS_BY_FAMILY,
  orderedValue,
} from "../../../apps/api/src/automation-rule/field-compare";
import {
  nextScheduleRun,
  nextTimerRun,
  scheduleCron,
  scheduleIssues,
} from "../../../apps/api/src/automation-rule/schedule";
import {
  type AutomationConditionGroup,
  automationRuleDefinitionSchema,
  unknownTemplateVariables,
} from "../../../apps/api/src/automation-rule/vocabulary";
import {
  renameInRuleConditions,
  renameInRuleTrigger,
} from "../../../apps/api/src/custom-field/option-edits";

// Number comparisons, field-change triggers, schedules and the
// "not started within" check: the pure parts of the frontline rule
// upgrades.

const refs = {
  columnSlugs: new Map([
    ["col-triage", "triage"],
    ["col-todo", "to-do"],
    ["col-doing", "in-progress"],
    ["col-done", "done"],
  ]),
  columnGroups: new Map([
    ["triage", "triage"],
    ["to-do", "unstarted"],
    ["in-progress", "started"],
    ["done", "completed"],
  ]),
};

function task(overrides: Partial<TaskFacts> = {}): TaskFacts {
  return {
    id: "t1",
    projectId: "p1",
    number: 12,
    title: "Line 3 torque check",
    status: "to-do",
    columnId: "col-todo",
    priority: "medium",
    dueDate: null,
    estimate: null,
    estimateSet: false,
    assigneeIds: [],
    labels: [],
    customFields: { torque: "41.5", note: "" },
    createdBy: "sam",
    projectSlug: "qa",
    projectName: "Quality",
    leadId: "lee",
    ...overrides,
  };
}

/** The number comparisons' older call shape, kept short. */
const cf = (
  stored: string | null | undefined,
  op: Parameters<typeof customFieldMatches>[1]["op"],
  value: string | undefined,
  to: string | undefined,
) => customFieldMatches(stored, { op, value, to });

const group = (
  conditions: AutomationConditionGroup["conditions"],
): AutomationConditionGroup => ({ op: "and", conditions });

describe("custom field comparisons", () => {
  it("reads numbers only from number text", () => {
    expect(orderedValue("42")).toBe(42);
    expect(orderedValue(" -1.5 ")).toBe(-1.5);
    expect(orderedValue("1e3")).toBe(1000);
    expect(orderedValue("")).toBeNull();
    expect(orderedValue("12 kg")).toBeNull();
    expect(orderedValue(null)).toBeNull();
  });

  it("compares greater, less and between inclusively", () => {
    expect(cf("41.5", "gt", "40", undefined)).toBe(true);
    expect(cf("40", "gt", "40", undefined)).toBe(false);
    expect(cf("40", "gte", "40", undefined)).toBe(true);
    expect(cf("39.9", "lt", "40", undefined)).toBe(true);
    expect(cf("40", "lte", "40", undefined)).toBe(true);
    expect(cf("40", "between", "35", "40")).toBe(true);
    expect(cf("35", "between", "35", "40")).toBe(true);
    expect(cf("40.01", "between", "35", "40")).toBe(false);
    // Bounds in either order.
    expect(cf("37", "between", "40", "35")).toBe(true);
  });

  it("never matches an ordered comparison without numbers", () => {
    expect(cf("", "lt", "40", undefined)).toBe(false);
    expect(cf("abc", "gt", "1", undefined)).toBe(false);
    expect(cf("5", "gt", undefined, undefined)).toBe(false);
    expect(cf("5", "between", "1", undefined)).toBe(false);
  });

  it("checks empty and not empty", () => {
    expect(cf(undefined, "empty", undefined, undefined)).toBe(true);
    expect(cf("  ", "empty", undefined, undefined)).toBe(true);
    expect(cf("x", "not_empty", undefined, undefined)).toBe(true);
  });

  it("keeps equals and not_equals on the text", () => {
    expect(cf("41.5", "equals", "41.5", undefined)).toBe(true);
    expect(cf("41.50", "equals", "41.5", undefined)).toBe(false);
    expect(cf(undefined, "equals", "", undefined)).toBe(true);
    expect(cf("a", "not_equals", "b", undefined)).toBe(true);
  });

  it("evaluates conditions on the task, now or before the change", () => {
    const over = group([
      { field: "custom_field", fieldId: "torque", op: "gt", value: "40" },
    ]);
    expect(conditionsHold(over, task(), refs)).toBe(true);
    expect(
      conditionsHold(over, task({ customFields: { torque: "39" } }), refs),
    ).toBe(false);

    const wasInRange = group([
      {
        field: "custom_field",
        fieldId: "torque",
        op: "between",
        value: "35",
        to: "40",
        previous: true,
      },
    ]);
    const changed = task({
      change: {
        fieldId: "torque",
        fieldName: "Torque",
        from: "38",
        to: "41.5",
      },
    });
    expect(conditionsHold(wasInRange, changed, refs)).toBe(true);
    // Another field changed: "before" is the current value.
    const other = task({
      change: { fieldId: "note", fieldName: "Note", from: "", to: "x" },
    });
    expect(conditionsHold(wasInRange, other, refs)).toBe(false);
    expect(
      conditionsHold(
        group([{ field: "custom_field", fieldId: "note", op: "empty" }]),
        task(),
        refs,
      ),
    ).toBe(true);
  });
});

describe("custom field changed trigger", () => {
  const event = (from: string | null, to: string | null): TriggerEvent => ({
    projectId: "p1",
    taskId: "t1",
    type: "custom_field_changed",
    fieldId: "torque",
    from,
    to,
  });

  it("matches any field, one field, or one new value", () => {
    expect(
      triggerMatches({ type: "custom_field_changed" }, event("1", "2"), refs),
    ).toBe(true);
    expect(
      triggerMatches(
        { type: "custom_field_changed", fieldId: "other" },
        event("1", "2"),
        refs,
      ),
    ).toBe(false);
    expect(
      triggerMatches(
        { type: "custom_field_changed", fieldId: "torque", to: "2" },
        event("1", "2"),
        refs,
      ),
    ).toBe(true);
    expect(
      triggerMatches(
        { type: "custom_field_changed", to: "3" },
        event("1", "2"),
        refs,
      ),
    ).toBe(false);
  });

  it("fires on crossing a threshold, not while staying past it", () => {
    const trigger = {
      type: "custom_field_changed" as const,
      fieldId: "torque",
      crosses: { op: "gt" as const, value: 40 },
    };
    expect(triggerMatches(trigger, event("39", "41"), refs)).toBe(true);
    expect(triggerMatches(trigger, event(null, "41"), refs)).toBe(true);
    expect(triggerMatches(trigger, event("41", "45"), refs)).toBe(false);
    expect(triggerMatches(trigger, event("45", "39"), refs)).toBe(false);
    expect(crossedThreshold("10", "5", "lte", 5)).toBe(true);
    expect(crossedThreshold("5", "4", "lte", 5)).toBe(false);
  });

  it("offers old and new values to templates", () => {
    const text = renderTemplate(
      "{{change.field}}: {{change.from}} → {{change.to}} on {{task.key}} ({{today}})",
      {
        task: task({
          change: {
            fieldId: "torque",
            fieldName: "Torque",
            from: "38",
            to: "<41>",
          },
        }),
        statusName: "To do",
        ruleName: "Variance",
        today: "2026-12-04",
      },
    );
    expect(text).toBe("Torque: 38 → &lt;41&gt; on QA-12 (2026-12-04)");
  });

  it("renders a run without a task with project variables only", () => {
    expect(
      renderTemplate("Handover {{today}} · {{project.name}} {{task.key}}", {
        task: null,
        statusName: "",
        ruleName: "Shift",
        projectName: "Line 3",
        today: "2026-12-04",
      }),
    ).toBe("Handover 2026-12-04 · Line 3 ");
  });
});

describe("not started within", () => {
  it("counts a task as picked up by status, assignment or either", () => {
    const waiting = task();
    const started = task({ status: "in-progress" });
    const assigned = task({ assigneeIds: ["ana"] });
    const triage = task({ status: "triage" });
    expect(pickedUp(undefined, waiting, refs)).toBe(false);
    expect(pickedUp(undefined, started, refs)).toBe(true);
    expect(pickedUp(undefined, triage, refs)).toBe(false);
    expect(pickedUp("started", assigned, refs)).toBe(false);
    expect(pickedUp("assigned", assigned, refs)).toBe(true);
    expect(pickedUp("assigned", started, refs)).toBe(false);
    expect(pickedUp("either", started, refs)).toBe(true);
    expect(pickedUp("either", assigned, refs)).toBe(true);
    expect(pickedUp("either", waiting, refs)).toBe(false);
  });
});

describe("schedules", () => {
  it("turns schedules into clock-aligned cron patterns", () => {
    expect(scheduleCron({ type: "schedule", repeat: "daily" })).toBe(
      "0 9 * * *",
    );
    expect(
      scheduleCron({ type: "schedule", repeat: "weekdays", time: "14:00" }),
    ).toBe("0 14 * * 1-5");
    expect(
      scheduleCron({
        type: "schedule",
        repeat: "weekly",
        time: "06:30",
        days: [5, 1, 1],
      }),
    ).toBe("30 6 * * 1,5");
    expect(scheduleCron({ type: "schedule", repeat: "hours", every: 4 })).toBe(
      "0 */4 * * *",
    );
    expect(scheduleCron({ type: "schedule", repeat: "hours", every: 1 })).toBe(
      "0 * * * *",
    );
    expect(
      scheduleCron({ type: "schedule", repeat: "minutes", every: 5 }),
    ).toBe("*/5 * * * *");
  });

  it("finds the next run in the schedule's time zone", () => {
    const after = new Date("2026-12-04T10:00:00Z"); // a Friday
    // 06:00 in Berlin (UTC+1 in winter) is 05:00 UTC, so tomorrow.
    expect(
      nextScheduleRun(
        { type: "schedule", repeat: "daily", time: "06:00" },
        "Europe/Berlin",
        after,
      )?.toISOString(),
    ).toBe("2026-12-05T05:00:00.000Z");
    // Weekdays at 14:00 in Kolkata (UTC+5:30): 08:30 UTC; Friday's passed,
    // so Monday.
    expect(
      nextScheduleRun(
        { type: "schedule", repeat: "weekdays", time: "14:00" },
        "Asia/Kolkata",
        after,
      )?.toISOString(),
    ).toBe("2026-12-07T08:30:00.000Z");
    expect(
      nextScheduleRun(
        { type: "schedule", repeat: "minutes", every: 15 },
        "UTC",
        new Date("2026-12-04T10:07:00Z"),
      )?.toISOString(),
    ).toBe("2026-12-04T10:15:00.000Z");
  });

  it("prefers the schedule's own zone and checks escalations each minute", () => {
    const after = new Date("2026-12-04T10:00:00Z");
    expect(
      nextTimerRun(
        { type: "schedule", repeat: "daily", time: "11:00", timezone: "UTC" },
        "Europe/Berlin",
        after,
      )?.toISOString(),
    ).toBe("2026-12-04T11:00:00.000Z");
    expect(
      nextTimerRun(
        { type: "not_started_within", minutes: 10 },
        "UTC",
        after,
      )?.toISOString(),
    ).toBe("2026-12-04T10:01:00.000Z");
    expect(nextTimerRun({ type: "task_created" }, "UTC", after)).toBeNull();
  });

  it("explains malformed schedules", () => {
    expect(scheduleIssues({ type: "schedule", repeat: "hours" })).toEqual([
      "trigger.every: choose one of 1, 2, 3, 4, 6, 8, 12",
    ]);
    expect(
      scheduleIssues({ type: "schedule", repeat: "minutes", every: 7 }),
    ).toEqual(["trigger.every: choose one of 5, 10, 15, 20, 30"]);
    expect(scheduleIssues({ type: "schedule", repeat: "weekly" })).toEqual([
      "trigger.days: choose at least one weekday",
    ]);
    expect(
      scheduleIssues({
        type: "schedule",
        repeat: "daily",
        timezone: "Mars/Olympus",
      }),
    ).toEqual(["trigger.timezone: not an IANA time zone"]);
    expect(scheduleIssues({ type: "schedule", repeat: "daily" })).toEqual([]);
  });
});

describe("vocabulary", () => {
  it("accepts the new triggers, conditions and actions", () => {
    const parsed = automationRuleDefinitionSchema.safeParse({
      name: "Escalate unanswered line stops",
      trigger: { type: "not_started_within", minutes: 10, until: "either" },
      conditions: {
        op: "and",
        conditions: [
          { field: "custom_field", fieldId: "f1", op: "gte", value: "3" },
        ],
      },
      actions: [
        { type: "set_priority", priority: "urgent" },
        { type: "notify", workspaceRoles: ["admin"], roles: ["lead"] },
        {
          type: "create_task",
          projectId: "maintenance",
          title: "Check {{task.key}}: {{task.title}}",
          dueInDays: 1,
          labels: ["line-stop"],
          link: "blocks",
        },
      ],
    });
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it("rejects out-of-range values", () => {
    for (const trigger of [
      { type: "not_started_within", minutes: 0 },
      { type: "schedule", repeat: "daily", time: "24:00" },
      { type: "schedule", repeat: "yearly" },
    ]) {
      expect(
        automationRuleDefinitionSchema.safeParse({
          name: "x",
          trigger,
          actions: [{ type: "set_priority", priority: "high" }],
        }).success,
      ).toBe(false);
    }
  });

  it("knows the new template variables", () => {
    expect(
      unknownTemplateVariables(
        "{{change.field}} {{change.from}} {{change.to}} {{today}}",
      ),
    ).toEqual([]);
  });
});

describe("comparisons for the newer field types", () => {
  const clock = {
    now: new Date("2026-12-04T10:00:00.000Z"),
    timeZone: "Europe/Berlin",
  };

  it("offers each field type the operators it can answer", () => {
    expect(fieldFamily("multi_select")).toBe("list");
    expect(fieldFamily("person")).toBe("list");
    expect(fieldFamily("url")).toBe("text");
    expect(fieldFamily("datetime")).toBe("datetime");
    expect(fieldFamily("formula", "number")).toBe("number");
    expect(fieldFamily("formula", "date")).toBe("date");
    expect(OPS_BY_FAMILY.list).toContain("contains_all");
    expect(OPS_BY_FAMILY.list).not.toContain("equals");
    expect(OPS_BY_FAMILY.text).toContain("contains");
    expect(OPS_BY_FAMILY.datetime).toContain("within_next");
    expect(OPS_BY_FAMILY.date).toContain("before");
    expect(OPS_BY_FAMILY.number).toContain("between");
    expect(OPS_BY_FAMILY.choice).not.toContain("gt");
  });

  it("compares multi-select and people values element by element", () => {
    const stored = JSON.stringify(["Line 1", "Line 3"]);
    const list = (
      op: "contains_any" | "contains_all" | "contains_none",
      values: string[],
    ) => customFieldMatches(stored, { op, values });
    expect(list("contains_any", ["Line 3", "Line 9"])).toBe(true);
    expect(list("contains_any", ["Line 9"])).toBe(false);
    expect(list("contains_all", ["Line 1", "Line 3"])).toBe(true);
    expect(list("contains_all", ["Line 1", "Line 9"])).toBe(false);
    expect(list("contains_none", ["Line 9"])).toBe(true);
    expect(list("contains_none", ["Line 1"])).toBe(false);
    // Not a substring match on the JSON text.
    expect(list("contains_any", ["Line"])).toBe(false);
    expect(customFieldMatches("", { op: "contains_none", values: ["x"] })).toBe(
      true,
    );
    expect(customFieldMatches("", { op: "contains_any", values: ["x"] })).toBe(
      false,
    );
  });

  it("looks for text in url and text fields, ignoring case", () => {
    const url = "https://wiki.example.com/SOP/line-3";
    expect(customFieldMatches(url, { op: "contains", value: "sop" })).toBe(
      true,
    );
    expect(customFieldMatches(url, { op: "not_contains", value: "sop" })).toBe(
      false,
    );
    expect(customFieldMatches(url, { op: "contains", value: "" })).toBe(false);
  });

  it("compares dates by day and date-times by instant", () => {
    expect(
      customFieldMatches("2026-12-01", { op: "before", value: "2026-12-02" }),
    ).toBe(true);
    expect(
      customFieldMatches("2026-12-02", { op: "after", value: "2026-12-02" }),
    ).toBe(false);
    expect(
      customFieldMatches("2026-12-04T09:00:00.000Z", {
        op: "before",
        value: "2026-12-04T11:00:00+01:00",
      }),
    ).toBe(true);
    expect(
      customFieldMatches("2026-12-04T11:00:00.000Z", {
        op: "after",
        value: "2026-12-04T11:00:00+01:00",
      }),
    ).toBe(true);
    // A date against a date-time bound compares with the bound's day; a
    // date-time against a plain date never matches; nothing never does.
    expect(
      customFieldMatches("2026-12-04", {
        op: "before",
        value: "2026-12-05T00:00:00Z",
      }),
    ).toBe(true);
    expect(
      customFieldMatches("2026-12-04T08:00:00.000Z", {
        op: "before",
        value: "2026-12-05",
      }),
    ).toBe(false);
    expect(customFieldMatches("", { op: "before", value: "2026-12-05" })).toBe(
      false,
    );
  });

  it("checks windows in hours and days against the clock", () => {
    const within = (
      stored: string,
      op: "within_next" | "within_last",
      amount: number,
      unit: "hours" | "days",
    ) => customFieldMatches(stored, { op, amount, unit }, clock);
    expect(within("2026-12-04T13:00:00.000Z", "within_next", 4, "hours")).toBe(
      true,
    );
    expect(within("2026-12-04T15:00:00.000Z", "within_next", 4, "hours")).toBe(
      false,
    );
    expect(within("2026-12-04T08:00:00.000Z", "within_last", 4, "hours")).toBe(
      true,
    );
    expect(within("2026-12-04T13:00:00.000Z", "within_last", 4, "hours")).toBe(
      false,
    );
    // Dates count days on the workspace's calendar, today included.
    expect(within("2026-12-04", "within_next", 2, "days")).toBe(true);
    expect(within("2026-12-06", "within_next", 2, "days")).toBe(true);
    expect(within("2026-12-07", "within_next", 2, "days")).toBe(false);
    expect(within("2026-12-01", "within_last", 3, "days")).toBe(true);
    expect(within("2026-12-05", "within_last", 3, "days")).toBe(false);
    // Hours make no sense for a date; without a clock nothing matches.
    expect(within("2026-12-04", "within_next", 2, "hours")).toBe(false);
    expect(
      customFieldMatches("2026-12-04", {
        op: "within_next",
        amount: 1,
        unit: "days",
      }),
    ).toBe(false);
  });

  it("reads conditions with the engine's clock and the task's zone", () => {
    const soon = group([
      {
        field: "custom_field",
        fieldId: "due_at",
        op: "within_next",
        amount: 2,
        unit: "hours",
      },
    ]);
    const facts = task({
      customFields: { due_at: "2026-12-04T11:00:00.000Z" },
      timezone: "UTC",
    });
    expect(conditionsHold(soon, facts, { ...refs, now: clock.now })).toBe(true);
    expect(
      conditionsHold(soon, facts, {
        ...refs,
        now: new Date("2026-12-04T12:00:00.000Z"),
      }),
    ).toBe(false);
  });

  it("fires a list field's change trigger when the element is added", () => {
    expect(changedTo('["A"]', '["A","B"]', "B")).toBe(true);
    expect(changedTo('["B"]', '["A","B"]', "B")).toBe(false);
    expect(changedTo(null, "Open", "Open")).toBe(true);
    expect(changedTo(null, "Closed", "Open")).toBe(false);
    const event: TriggerEvent = {
      type: "custom_field_changed",
      projectId: "p1",
      taskId: "t1",
      fieldId: "lines",
      from: '["Line 1"]',
      to: '["Line 1","Line 3"]',
    };
    expect(
      triggerMatches(
        { type: "custom_field_changed", fieldId: "lines", to: "Line 3" },
        event,
        refs,
      ),
    ).toBe(true);
    expect(
      triggerMatches(
        { type: "custom_field_changed", fieldId: "lines", to: "Line 1" },
        event,
        refs,
      ),
    ).toBe(false);
  });

  it("matches approval outcomes", () => {
    const event: TriggerEvent = {
      type: "approval_resolved",
      projectId: "p1",
      taskId: "t1",
      outcome: "rejected",
    };
    expect(triggerMatches({ type: "approval_resolved" }, event, refs)).toBe(
      true,
    );
    expect(
      triggerMatches(
        {
          type: "approval_resolved",
          outcomes: ["rejected", "changes_requested"],
        },
        event,
        refs,
      ),
    ).toBe(true);
    expect(
      triggerMatches(
        { type: "approval_resolved", outcomes: ["approved"] },
        event,
        refs,
      ),
    ).toBe(false);
  });

  it("accepts the new operators in rule definitions", () => {
    const parsed = automationRuleDefinitionSchema.safeParse({
      name: "Late QA sign-off",
      trigger: { type: "approval_resolved", outcomes: ["rejected"] },
      conditions: group([
        {
          field: "custom_field",
          fieldId: "lines",
          op: "contains_any",
          values: ["Line 3"],
        },
        {
          field: "custom_field",
          fieldId: "due_at",
          op: "within_last",
          amount: 6,
          unit: "hours",
        },
      ]),
      actions: [{ type: "set_priority", priority: "urgent" }],
    });
    expect(parsed.success).toBe(true);
    expect(
      automationRuleDefinitionSchema.safeParse({
        name: "x",
        trigger: { type: "approval_resolved", outcomes: ["maybe"] },
        actions: [{ type: "set_priority", priority: "urgent" }],
      }).success,
    ).toBe(false);
  });
});

describe("renamed options in rules", () => {
  const renames = new Map([["Line 3", "Line 3 (north)"]]);

  it("renames list elements in conditions", () => {
    const conditions = {
      op: "and",
      conditions: [
        {
          field: "custom_field",
          fieldId: "lines",
          op: "contains_any",
          values: ["Line 1", "Line 3"],
        },
        {
          field: "custom_field",
          fieldId: "other",
          op: "equals",
          value: "Line 3",
        },
      ],
    };
    expect(renameInRuleConditions(conditions, "lines", renames)).toEqual({
      op: "and",
      conditions: [
        {
          field: "custom_field",
          fieldId: "lines",
          op: "contains_any",
          values: ["Line 1", "Line 3 (north)"],
        },
        conditions.conditions[1],
      ],
    });
    expect(
      renameInRuleConditions(conditions, "lines", new Map([["x", "y"]])),
    ).toBeNull();
  });

  it("renames the option a field-change trigger waits for", () => {
    expect(
      renameInRuleTrigger(
        { type: "custom_field_changed", fieldId: "lines", to: "Line 3" },
        "lines",
        renames,
      ),
    ).toEqual({
      type: "custom_field_changed",
      fieldId: "lines",
      to: "Line 3 (north)",
    });
    expect(
      renameInRuleTrigger(
        { type: "custom_field_changed", fieldId: "other", to: "Line 3" },
        "lines",
        renames,
      ),
    ).toBeNull();
    expect(
      renameInRuleTrigger({ type: "task_created" }, "lines", renames),
    ).toBeNull();
  });
});
