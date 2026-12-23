import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const {
  fillTemplate,
  unknownWorkspaceVariables,
  workspaceRuleDefinitionSchema,
} = await import("../../../apps/api/src/workspace-rule/vocabulary");
const { triggerFits } = await import(
  "../../../apps/api/src/workspace-rule/engine"
);

type Hit = Parameters<typeof triggerFits>[1];

function hit(overrides: Partial<Hit> = {}): Hit {
  return {
    type: "quality_issue_created",
    workspaceId: "w1",
    recordType: "quality_issue",
    recordId: "r1",
    projectId: "p1",
    taskId: "t1",
    ...overrides,
  };
}

describe("workspace rule language", () => {
  it("accepts a rule with a trigger and actions", () => {
    const parsed = workspaceRuleDefinitionSchema.safeParse({
      name: "Plan a fix",
      trigger: { type: "quality_issue_created", projectIds: ["p1"] },
      actions: [
        {
          type: "create_task",
          projectId: "p2",
          title: "Fix {{record.number}}",
        },
        { type: "notify", workspaceRoles: ["admin"] },
        { type: "set_task_priority", priority: "urgent" },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it("refuses unknown triggers, extra fields and empty notifies", () => {
    const base = {
      name: "x",
      actions: [{ type: "set_task_due_date", offsetDays: 1 }],
    };
    expect(
      workspaceRuleDefinitionSchema.safeParse({
        ...base,
        trigger: { type: "task_created" },
      }).success,
    ).toBe(false);
    expect(
      workspaceRuleDefinitionSchema.safeParse({
        ...base,
        trigger: { type: "maintenance_order_down", projectIds: ["p1"] },
      }).success,
    ).toBe(false);
    expect(
      workspaceRuleDefinitionSchema.safeParse({
        name: "x",
        trigger: { type: "item_method_activated" },
        actions: [{ type: "notify" }],
      }).success,
    ).toBe(false);
  });

  // A list rule keeps five actions (its request body checks that); the stored
  // definition also holds a canvas rule's actions, at most 20.
  it("stores at most 20 actions", () => {
    const action = { type: "set_task_due_date", offsetDays: 1 };
    const parse = (length: number) =>
      workspaceRuleDefinitionSchema.safeParse({
        name: "x",
        trigger: { type: "change_request_released" },
        actions: Array.from({ length }, () => action),
      }).success;
    expect(parse(20)).toBe(true);
    expect(parse(21)).toBe(false);
  });

  it("finds unknown variables and fills known ones", () => {
    expect(
      unknownWorkspaceVariables("{{record.number}} {{task.title}} {{ today }}"),
    ).toEqual(["task.title"]);
    expect(
      fillTemplate("{{record.number}}: {{record.title}} ({{other}})", {
        "record.number": "NCR-7",
        "record.title": "Burr on flange",
      }),
    ).toBe("NCR-7: Burr on flange ({{other}})");
  });
});

describe("workspace rule trigger filters", () => {
  it("matches the trigger type", () => {
    expect(triggerFits({ type: "quality_issue_created" }, hit())).toBe(true);
    expect(triggerFits({ type: "quality_issue_closed" }, hit())).toBe(false);
  });

  it("limits to projects when the rule names some", () => {
    const trigger = {
      type: "quality_issue_created",
      projectIds: ["p2"],
    } as const;
    expect(triggerFits(trigger, hit())).toBe(false);
    expect(triggerFits(trigger, hit({ projectId: "p2" }))).toBe(true);
    expect(triggerFits(trigger, hit({ projectId: null }))).toBe(false);
    expect(
      triggerFits({ type: "quality_issue_created", projectIds: [] }, hit()),
    ).toBe(true);
  });

  it("fires critical-only inspection rules on critical failures only", () => {
    const trigger = { type: "inspection_failed", criticalOnly: true } as const;
    const failed = hit({
      type: "inspection_failed",
      recordType: "inspection_run",
    });
    expect(triggerFits(trigger, { ...failed, criticalFailed: false })).toBe(
      false,
    );
    expect(triggerFits(trigger, { ...failed, criticalFailed: true })).toBe(
      true,
    );
  });
});
