import { describe, expect, it } from "vitest";
import { arrangeActivities } from "@/components/activity/activity-feed-options";
import { withoutAgents } from "@/components/ai/agents/use-agent-ids";
import { agentViaOf, changeDiff, runErrorKey } from "./agents";

const labels = {
  priority: (value: string) => `P:${value}`,
  status: (value: string) => `S:${value}`,
};

describe("changeDiff", () => {
  it("shows each changed field of a task update, before and after", () => {
    const diff = changeDiff(
      {
        op: "update_task",
        taskLabel: "WEB-1 Fix login",
        before: { priority: "low", title: "Old" },
        after: { priority: "high", title: "New" },
      },
      labels,
    );
    expect(diff.taskLabel).toBe("WEB-1 Fix login");
    expect(diff.lines).toEqual([
      {
        labelKey: "ai:agents.change.fields.priority",
        before: "P:low",
        after: "P:high",
      },
      {
        labelKey: "ai:agents.change.fields.title",
        before: "Old",
        after: "New",
      },
    ]);
  });

  it("lists every task of a bulk move and nothing for unknown ops", () => {
    const diff = changeDiff(
      {
        op: "bulk_set_status",
        items: [
          { taskLabel: "A", before: "to-do", after: "done" },
          { taskLabel: "B", before: "in-progress", after: "done" },
        ],
      },
      labels,
    );
    expect(diff.lines.map((line) => line.labelValues)).toEqual([
      { task: "A" },
      { task: "B" },
    ]);
    expect(diff.lines[1]).toMatchObject({
      before: "S:in-progress",
      after: "S:done",
    });
    expect(changeDiff({ op: "something_new" }, labels).lines).toEqual([]);
    expect(changeDiff(null, labels).lines).toEqual([]);
  });

  it("shows a comment as an addition only", () => {
    expect(
      changeDiff({ op: "comment", content: "On it" }, labels).lines,
    ).toEqual([
      {
        labelKey: "ai:agents.change.fields.comment",
        before: null,
        after: "On it",
      },
    ]);
  });

  it("shows a page edit: a renamed title and the new content or added section", () => {
    const replaced = changeDiff(
      {
        op: "update_page",
        taskLabel: "Login spec",
        mode: "replace",
        before: { title: "Login spec", content: "Old" },
        after: { title: "Login page specification", content: "New" },
      },
      labels,
    );
    expect(replaced.taskLabel).toBe("Login spec");
    expect(replaced.lines).toEqual([
      {
        labelKey: "ai:agents.change.fields.title",
        before: "Login spec",
        after: "Login page specification",
      },
      {
        labelKey: "ai:agents.change.fields.pageContent",
        before: null,
        after: "New",
      },
    ]);
    const appended = changeDiff(
      {
        op: "update_page",
        taskLabel: "Login spec",
        mode: "append",
        before: { content: "Old" },
        after: { content: "Old\n\n## Risks" },
        appended: "## Risks",
      },
      labels,
    );
    expect(appended.lines).toEqual([
      {
        labelKey: "ai:agents.change.fields.pageSection",
        before: null,
        after: "## Risks",
      },
    ]);
  });

  it("previews planning changes: new task, cycle, modules and custom field", () => {
    expect(
      changeDiff(
        {
          op: "create_task",
          taskLabel: "Website",
          taskId: null,
          title: "Write release notes",
          status: "to-do",
        },
        labels,
      ).lines,
    ).toEqual([
      {
        labelKey: "ai:agents.change.fields.task",
        before: null,
        after: "Write release notes",
      },
      {
        labelKey: "ai:agents.change.fields.status",
        before: null,
        after: "S:to-do",
      },
    ]);
    expect(
      changeDiff(
        {
          op: "set_cycle",
          before: { cycleId: null, cycleName: null },
          after: { cycleId: "c1", cycleName: "Sprint 4" },
        },
        labels,
      ).lines,
    ).toEqual([
      {
        labelKey: "ai:agents.change.fields.cycle",
        before: null,
        after: "Sprint 4",
      },
    ]);
    expect(
      changeDiff(
        {
          op: "set_modules",
          added: [{ id: "m1", name: "Billing" }],
          removed: [],
        },
        labels,
      ).lines,
    ).toEqual([
      {
        labelKey: "ai:agents.change.fields.modulesAdded",
        before: null,
        after: "Billing",
      },
    ]);
    expect(
      changeDiff(
        {
          op: "set_custom_field",
          fieldName: "Effort",
          before: { value: "3" },
          after: { value: null },
        },
        labels,
      ).lines,
    ).toEqual([
      {
        labelKey: "ai:agents.change.fields.customField",
        labelValues: { field: "Effort" },
        before: "3",
        after: null,
      },
    ]);
  });
});

describe("agent attribution", () => {
  it("reads the via block of an agent's activity", () => {
    const via = {
      agentId: "a",
      agentUserId: "u",
      agentName: "Bot",
      onBehalfOf: "p",
      onBehalfOfName: "Mia",
      runId: "r",
    };
    expect(agentViaOf({ via, newStatus: "done" })).toEqual(via);
    expect(agentViaOf({ newStatus: "done" })).toBeNull();
    expect(agentViaOf(null)).toBeNull();
  });

  it("filters the activity feed to agent work", () => {
    const items = [
      { type: "comment", content: "hi", createdAt: "2026-01-01T00:00:00Z" },
      {
        type: "status_changed",
        content: null,
        createdAt: "2026-01-02T00:00:00Z",
        eventData: { via: { agentName: "Bot", runId: "r" } },
      },
    ];
    expect(
      arrangeActivities(items, "agents", "newest").map((item) => item.type),
    ).toEqual(["status_changed"]);
  });

  it("keeps agents out of people-only lists", () => {
    const members = [{ userId: "human" }, { userId: "bot" }];
    expect(withoutAgents(members, new Set(["bot"]), (m) => m.userId)).toEqual([
      { userId: "human" },
    ]);
    expect(
      withoutAgents(undefined, new Set(), (m: { userId: string }) => m.userId),
    ).toEqual([]);
  });
});

describe("runErrorKey", () => {
  it("maps gateway codes to AI errors and run codes to agent errors", () => {
    expect(runErrorKey("AI_BUDGET_EXCEEDED")).toBe(
      "ai:errors.AI_BUDGET_EXCEEDED",
    );
    expect(runErrorKey("PRINCIPAL_LEFT")).toBe(
      "ai:agents.runErrors.PRINCIPAL_LEFT",
    );
    expect(runErrorKey("WHATEVER")).toBe("ai:agents.runErrors.INTERNAL");
    expect(runErrorKey(null)).toBeNull();
  });
});

describe("changes to records of the apps", () => {
  const recordLabels = { ...labels, instant: (value: string) => `I:${value}` };

  it("shows a draft with its fields and lines, choices by their label", () => {
    const { lines, taskLabel } = changeDiff(
      {
        op: "create_record",
        recordType: "quality_issue",
        taskLabel: "Bent bracket",
        fields: [
          { name: "title", value: "Bent bracket" },
          { name: "severity", value: "major" },
          { name: "priority", value: "high" },
          { name: "something_new", value: "x" },
        ],
        lines: [
          [
            { name: "item", value: "PLATE-1 Steel plate" },
            { name: "quantity", value: "3" },
            { name: "required_date", value: "2027-01-05" },
          ],
          [{ name: "description", value: "Freight" }],
        ],
      },
      recordLabels,
    );
    expect(taskLabel).toBe("Bent bracket");
    expect(lines).toEqual([
      {
        labelKey: "ai:agents.change.fields.draft",
        before: null,
        after: "ai:agents.change.records.quality_issue",
        valuesAreKeys: true,
      },
      {
        labelKey: "ai:agents.change.fields.title",
        before: null,
        after: "Bent bracket",
      },
      {
        labelKey: "ai:agents.change.fields.severity",
        before: null,
        after: "ai:agents.change.values.major",
        valuesAreKeys: true,
      },
      {
        labelKey: "ai:agents.change.fields.priority",
        before: null,
        after: "P:high",
      },
      {
        labelKey: "ai:agents.change.fields.otherField",
        labelValues: { field: "something_new" },
        before: null,
        after: "x",
      },
      {
        labelKey: "ai:agents.change.fields.line",
        labelValues: { number: 1 },
        before: null,
        after: "PLATE-1 Steel plate × 3 · 2027-01-05",
      },
      {
        labelKey: "ai:agents.change.fields.line",
        labelValues: { number: 2 },
        before: null,
        after: "Freight",
      },
    ]);
  });

  it("shows both sides of an edit, people by name and an empty value", () => {
    const { lines } = changeDiff(
      {
        op: "update_record",
        recordType: "work_order",
        before: {
          due_date: { value: null },
          owner: { value: "u1", label: "Mia" },
          planned_start: { value: "2027-01-05T08:00:00.000Z" },
        },
        after: {
          due_date: { value: "2027-01-09" },
          owner: { value: "u2", label: "Ada" },
          planned_start: { value: null },
        },
      },
      recordLabels,
    );
    expect(lines.map(({ before, after }) => [before, after])).toEqual([
      ["", "2027-01-09"],
      ["Mia", "Ada"],
      ["I:2027-01-05T08:00:00.000Z", ""],
    ]);
  });

  it("shows added lines, a comment and a linked task", () => {
    const shown = (change: Record<string, unknown>) =>
      changeDiff(change, recordLabels).lines.map((line) => line.after);
    expect(
      shown({
        op: "add_record_lines",
        lines: [
          [
            { name: "item", value: "BOLT" },
            { name: "quantity", value: "8" },
          ],
        ],
      }),
    ).toEqual(["BOLT × 8"]);
    expect(shown({ op: "comment_record", content: "On its way" })).toEqual([
      "On its way",
    ]);
    expect(
      shown({ op: "link_record_task", linkedTaskLabel: "WEB-1 Buy steel" }),
    ).toEqual(["WEB-1 Buy steel"]);
  });
});
