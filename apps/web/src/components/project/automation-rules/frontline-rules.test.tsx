import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AutomationRuleEditor from "./automation-rule-editor";
import {
  customFieldOps,
  draftComplete,
  draftIssues,
  emptyAction,
  emptyTrigger,
  type RuleDraft,
  withCustomFieldOp,
} from "./rule-model";
import type { RuleOptions } from "./use-rule-options";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { count?: number }) =>
      options?.count === undefined ? key : `${key}:${options.count}`,
    i18n: { resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/queries/column/use-get-columns", () => ({
  useGetColumns: (projectId: string) => ({
    data: projectId
      ? [
          {
            id: "m-new",
            name: "Reported",
            slug: "reported",
            group: "unstarted",
          },
          { id: "m-triage", name: "Triage", slug: "triage", group: "triage" },
        ]
      : undefined,
  }),
}));

const K = "settings:automationRules";

const options: RuleOptions = {
  projectId: "p1",
  columns: [
    { id: "c-todo", name: "To do", slug: "to-do", group: "unstarted" },
    { id: "c-done", name: "Done", slug: "done", group: "completed" },
  ],
  people: [{ id: "u1", name: "Priya" }],
  labels: ["andon"],
  cycles: [],
  modules: [],
  fields: [
    { id: "f-torque", name: "Torque", type: "number" },
    { id: "f-shift", name: "Shift", type: "dropdown" },
  ],
  projects: [
    { id: "p1", name: "Line 3" },
    { id: "p2", name: "Maintenance" },
  ],
  workspaceRoles: ["owner", "admin", "supervisor"],
};

const draft = (patch: Partial<RuleDraft>): RuleDraft => ({
  name: "Rule",
  trigger: { type: "task_created" },
  conditions: null,
  actions: [{ type: "set_priority", priority: "high" }],
  ...patch,
});

afterEach(cleanup);

describe("frontline rule model", () => {
  it("offers number comparisons only on number fields", () => {
    expect(customFieldOps({ type: "number" })).toContain("between");
    expect(customFieldOps({ type: "number" })).toContain("gt");
    expect(customFieldOps({ type: "dropdown" })).not.toContain("gt");
    expect(customFieldOps({ type: "dropdown" })).toContain("empty");
    // A formula compares like its result.
    expect(
      customFieldOps({ type: "formula", formulaResult: "number" }),
    ).toContain("gt");
    expect(
      customFieldOps({ type: "formula", formulaResult: "date" }),
    ).toContain("within_next");
  });

  it("resets values when the comparison changes kind", () => {
    const condition = {
      field: "custom_field" as const,
      fieldId: "f-torque",
      op: "equals" as const,
      value: "abc",
    };
    expect(withCustomFieldOp(condition, "between")).toEqual({
      field: "custom_field",
      fieldId: "f-torque",
      op: "between",
      value: "",
      to: "",
    });
    expect(withCustomFieldOp(condition, "not_empty")).toEqual({
      field: "custom_field",
      fieldId: "f-torque",
      op: "not_empty",
    });
    expect(withCustomFieldOp(condition, "not_equals")).toMatchObject({
      value: "abc",
    });
  });

  it("explains what keeps a rule from saving", () => {
    expect(draftIssues(draft({}))).toEqual([]);
    expect(draftIssues(draft({ name: " " }))).toEqual(["name"]);
    expect(
      draftIssues(
        draft({
          conditions: {
            op: "and",
            conditions: [
              {
                field: "custom_field",
                fieldId: "f-torque",
                op: "between",
                value: "1",
                to: "",
              },
            ],
          },
        }),
      ),
    ).toEqual(["numberNeeded"]);
    expect(
      draftIssues(
        draft({
          trigger: { type: "schedule", repeat: "weekly", time: "06:00" },
        }),
      ),
    ).toEqual(["scheduleDays"]);
    expect(
      draftIssues(
        draft({
          trigger: { type: "schedule", repeat: "daily", target: "project" },
        }),
      ),
    ).toEqual(["projectScheduleActions"]);
    expect(
      draftIssues(
        draft({ trigger: { type: "not_started_within", minutes: 0 } }),
      ),
    ).toEqual(["minutes"]);
    expect(
      draftIssues(draft({ actions: [emptyAction("create_task")] })),
    ).toEqual(["incomplete"]);
  });

  it("completes a create task action once it has a title", () => {
    expect(
      draftComplete(
        draft({
          trigger: emptyTrigger("not_started_within"),
          actions: [{ type: "create_task", title: "Follow up" }],
        }),
      ),
    ).toBe(true);
    expect(emptyTrigger("schedule")).toEqual({
      type: "schedule",
      repeat: "daily",
      time: "09:00",
    });
  });
});

describe("frontline rule editor", () => {
  it("shows number comparisons with two bounds and the before-change switch", () => {
    render(
      <AutomationRuleEditor
        draft={draft({
          trigger: { type: "custom_field_changed", fieldId: "f-torque" },
          conditions: {
            op: "and",
            conditions: [
              {
                field: "custom_field",
                fieldId: "f-torque",
                op: "between",
                value: "35",
                to: "40",
              },
            ],
          },
        })}
        options={options}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByLabelText(`${K}.editor.lowest`)).toBeTruthy();
    expect(
      (screen.getByLabelText(`${K}.editor.highest`) as HTMLInputElement).value,
    ).toBe("40");
    expect(screen.getByLabelText(`${K}.editor.previous`)).toBeTruthy();
    // A number field offers a threshold.
    expect(screen.getByLabelText(`${K}.editor.crosses`)).toBeTruthy();
  });

  it("edits a schedule's time and weekdays", () => {
    const onChange = vi.fn();
    render(
      <AutomationRuleEditor
        draft={draft({
          trigger: {
            type: "schedule",
            repeat: "weekly",
            time: "06:00",
            days: [1],
          },
        })}
        options={options}
        onChange={onChange}
      />,
    );
    fireEvent.change(screen.getByLabelText(`${K}.schedule.time`), {
      target: { value: "14:00" },
    });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        trigger: {
          type: "schedule",
          repeat: "weekly",
          time: "14:00",
          days: [1],
        },
      }),
    );
    fireEvent.click(screen.getByLabelText(`${K}.schedule.weekday.5`));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        trigger: expect.objectContaining({ days: [1, 5] }),
      }),
    );
  });

  it("edits the minutes of a not-started escalation", () => {
    const onChange = vi.fn();
    render(
      <AutomationRuleEditor
        draft={draft({ trigger: { type: "not_started_within", minutes: 15 } })}
        options={options}
        onChange={onChange}
      />,
    );
    fireEvent.change(screen.getByLabelText(`${K}.escalation.minutes`), {
      target: { value: "5" },
    });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        trigger: { type: "not_started_within", minutes: 5 },
      }),
    );
    expect(screen.getByText(`${K}.escalation.hint`)).toBeTruthy();
  });

  it("builds a create task action with title, due days and the issue list", () => {
    const onChange = vi.fn();
    render(
      <AutomationRuleEditor
        draft={draft({ actions: [{ type: "create_task", title: "" }] })}
        options={options}
        onChange={onChange}
      />,
    );
    expect(screen.getByText(`${K}.issues.incomplete`)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(`${K}.createTask.title`), {
      target: { value: "Fix {{task.key}}" },
    });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        actions: [{ type: "create_task", title: "Fix {{task.key}}" }],
      }),
    );
    fireEvent.change(screen.getByLabelText(`${K}.createTask.dueInDays`), {
      target: { value: "2" },
    });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        actions: [{ type: "create_task", title: "", dueInDays: 2 }],
      }),
    );
  });
});

describe("rules on the newer field types", () => {
  const typed: RuleOptions = {
    ...options,
    fields: [
      ...options.fields,
      {
        id: "f-lines",
        name: "Lines",
        type: "multi_select",
        choices: ["Line 1", "Line 3"],
      },
      { id: "f-owner", name: "Owners", type: "person" },
      { id: "f-sop", name: "SOP", type: "url" },
      { id: "f-due", name: "Due at", type: "datetime" },
      {
        id: "f-calc",
        name: "Ready by",
        type: "formula",
        formulaResult: "date",
      },
    ],
  };
  const fieldCondition = (patch: Record<string, unknown>) =>
    draft({
      conditions: {
        op: "and",
        conditions: [
          {
            field: "custom_field",
            fieldId: "f-lines",
            op: "contains_any",
            ...patch,
          },
        ] as never,
      },
    });

  it("offers element, text and time operators by field type", () => {
    expect(customFieldOps({ type: "multi_select" })).toEqual([
      "empty",
      "not_empty",
      "contains_any",
      "contains_all",
      "contains_none",
    ]);
    expect(customFieldOps({ type: "url" })).toContain("contains");
    expect(customFieldOps({ type: "datetime" })).toContain("before");
    expect(customFieldOps({ type: "datetime" })).not.toContain("equals");
  });

  it("starts list and window operators with their own values", () => {
    const condition = {
      field: "custom_field" as const,
      fieldId: "f-due",
      op: "equals" as const,
      value: "x",
    };
    expect(withCustomFieldOp(condition, "contains_all")).toEqual({
      field: "custom_field",
      fieldId: "f-due",
      op: "contains_all",
      values: [],
    });
    expect(withCustomFieldOp(condition, "within_next")).toEqual({
      field: "custom_field",
      fieldId: "f-due",
      op: "within_next",
      amount: 1,
      unit: "days",
    });
  });

  it("needs values, a window or a date before saving", () => {
    expect(draftComplete(fieldCondition({ values: [] }))).toBe(false);
    expect(draftComplete(fieldCondition({ values: ["Line 3"] }))).toBe(true);
    expect(
      draftComplete(
        fieldCondition({ fieldId: "f-due", op: "within_next", amount: 4 }),
      ),
    ).toBe(false);
    expect(
      draftComplete(
        fieldCondition({
          fieldId: "f-due",
          op: "within_next",
          amount: 4,
          unit: "hours",
        }),
      ),
    ).toBe(true);
    expect(
      draftComplete(fieldCondition({ fieldId: "f-calc", op: "before" })),
    ).toBe(false);
  });

  it("picks multi-select options as chips", () => {
    render(
      <AutomationRuleEditor
        draft={fieldCondition({ values: ["Line 3"] })}
        options={typed}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByText("Line 3")).toBeTruthy();
    expect(screen.getByLabelText(`${K}.editor.values`)).toBeTruthy();
  });

  it("asks for hours or days on a date-time window, days only on a date", () => {
    const { unmount } = render(
      <AutomationRuleEditor
        draft={fieldCondition({
          fieldId: "f-due",
          op: "within_next",
          amount: 4,
          unit: "hours",
        })}
        options={typed}
        onChange={vi.fn()}
      />,
    );
    expect(
      (screen.getByLabelText(`${K}.editor.amount`) as HTMLInputElement).value,
    ).toBe("4");
    expect(screen.getByLabelText(`${K}.editor.unit`)).toBeTruthy();
    unmount();
    render(
      <AutomationRuleEditor
        draft={fieldCondition({ fieldId: "f-calc", op: "before", value: "" })}
        options={typed}
        onChange={vi.fn()}
      />,
    );
    expect(
      (screen.getByLabelText(`${K}.editor.day`) as HTMLInputElement).type,
    ).toBe("date");
  });

  it("offers the approval trigger with any outcome", () => {
    expect(emptyTrigger("approval_resolved")).toEqual({
      type: "approval_resolved",
    });
    render(
      <AutomationRuleEditor
        draft={draft({ trigger: { type: "approval_resolved" } })}
        options={typed}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByText(`${K}.approval.any`)).toBeTruthy();
  });
});
