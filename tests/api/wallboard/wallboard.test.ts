import { describe, expect, it } from "vitest";
import type { TaskQueryRow } from "../../../apps/api/src/task-query/hydrate";
import type { TaskQueryMeta } from "../../../apps/api/src/task-query/meta";
import {
  groupName,
  screenTask,
  slideQuery,
} from "../../../apps/api/src/wallboard/screen";
import { tileStatus } from "../../../apps/api/src/wallboard/tiles";
import {
  generateWallboardToken,
  hashWallboardToken,
  isWallboardTokenShape,
  wallboardScreenPath,
  wallboardTokenStart,
} from "../../../apps/api/src/wallboard/token";

const meta: TaskQueryMeta = {
  users: [{ id: "u1", name: "Ada", image: null }],
  projects: [],
  columns: [
    {
      projectId: "p1",
      slug: "to-do",
      name: "To do",
      icon: null,
      group: "unstarted",
      position: 0,
      isFinal: false,
    },
  ],
  labels: [
    {
      key: "name:blocked",
      name: "blocked",
      color: "#f00",
      workspaceLabelId: null,
    },
  ],
  cycles: [],
  modules: [],
  estimatePoints: [],
  customFields: [],
};

function row(values: Partial<TaskQueryRow> = {}): TaskQueryRow {
  return {
    id: "t1",
    projectId: "p1",
    number: 7,
    key: "LN1-7",
    title: "Fix the conveyor",
    status: "to-do",
    columnId: "c1",
    group: "unstarted",
    priority: "high",
    startDate: null,
    dueDate: new Date("2026-12-01T10:00:00Z"),
    createdAt: new Date(),
    updatedAt: new Date(),
    completedAt: null,
    archivedAt: null,
    createdBy: "u1",
    userId: null,
    position: 0,
    isRecurring: false,
    assigneeIds: ["u1", "gone"],
    labels: [{ name: "blocked", color: "#f00" }],
    ...values,
  };
}

describe("wallboard tokens", () => {
  it("are random, prefixed and only their hash is stable", () => {
    const a = generateWallboardToken();
    const b = generateWallboardToken();
    expect(a).not.toBe(b);
    expect(isWallboardTokenShape(a)).toBe(true);
    expect(hashWallboardToken(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashWallboardToken(a)).not.toContain(a.slice(5));
    expect(wallboardTokenStart(a)).toBe(a.slice(0, 9));
    expect(wallboardScreenPath(a)).toBe(`/wallboard/${a}`);
  });

  it("rejects other shapes before any lookup", () => {
    for (const value of [
      "",
      "mgwb_short",
      `mgcal_${"a".repeat(43)}`,
      `mgwb_${"a".repeat(42)}!`,
      `mgwb_${"a".repeat(44)}`,
    ]) {
      expect(isWallboardTokenShape(value)).toBe(false);
    }
  });
});

describe("tile status", () => {
  it("is neutral without a value or thresholds", () => {
    expect(tileStatus(null, { goodWhen: "above", warnAt: 1, alertAt: 0 })).toBe(
      "neutral",
    );
    expect(
      tileStatus(5, { goodWhen: "above", warnAt: null, alertAt: null }),
    ).toBe("neutral");
  });

  it("treats higher as better by default", () => {
    const t = { goodWhen: "above" as const, warnAt: 7, alertAt: 0 };
    expect(tileStatus(128, t)).toBe("good");
    expect(tileStatus(7, t)).toBe("warn");
    expect(tileStatus(0, t)).toBe("alert");
  });

  it("mirrors the thresholds when lower is better", () => {
    const t = { goodWhen: "below" as const, warnAt: 3, alertAt: 10 };
    expect(tileStatus(0, t)).toBe("good");
    expect(tileStatus(3, t)).toBe("warn");
    expect(tileStatus(12, t)).toBe("alert");
  });
});

describe("slide content", () => {
  it("shows only the fields the view shows, with names not ids", () => {
    const full = screenTask(
      row(),
      ["key", "status", "priority", "assignee", "labels", "dueDate"],
      meta,
      "2026-12-04",
      "UTC",
    );
    expect(full).toEqual({
      key: "LN1-7",
      title: "Fix the conveyor",
      status: "To do",
      statusGroup: "unstarted",
      priority: "high",
      dueDate: new Date("2026-12-01T10:00:00Z"),
      overdue: true,
      assignees: ["Ada"],
      labels: [{ name: "blocked", color: "#f00" }],
    });
    const bare = screenTask(row(), [], meta, "2026-12-04", "UTC");
    expect(bare).toEqual({
      title: "Fix the conveyor",
      statusGroup: "unstarted",
      overdue: true,
    });
    expect(JSON.stringify(bare)).not.toContain("t1");
    expect(
      screenTask(row({ group: "completed" }), [], meta, "2026-12-04", "UTC")
        .overdue,
    ).toBe(false);
  });

  it("names groups from the meta, leaving translated ones to the screen", () => {
    expect(groupName("status", "to-do", meta)).toEqual({
      name: "To do",
      color: null,
    });
    expect(groupName("status", "planned", meta).name).toBeNull();
    expect(groupName("assignee", "u1", meta).name).toBe("Ada");
    expect(groupName("label", "name:blocked", meta)).toEqual({
      name: "blocked",
      color: "#f00",
    });
    expect(groupName("priority", "high", meta).name).toBeNull();
    expect(groupName("assignee", "none", meta).name).toBeNull();
    expect(groupName(null, "all", meta).name).toBeNull();
  });

  it("queries the board by column and a calendar by its 14-day window", () => {
    const board = slideQuery(
      "w1",
      "p1",
      null,
      "board",
      ["key"],
      "UTC",
      "2026-12-04",
    );
    expect(board.scope).toEqual({ projectIds: ["p1"] });
    expect(board.display?.groupBy).toBe("status");
    expect(board.filters).toBeNull();
    expect(board.include).toEqual([]);

    const view = {
      name: "Due",
      filters: {
        version: 1 as const,
        root: { key: "priority", operator: "in", values: ["high"] },
        archived: "exclude" as const,
      },
      display: {
        layout: "calendar" as const,
        groupBy: null,
        subGroupBy: null,
        orderBy: { field: "manual" as const, direction: "asc" as const },
        showSubTasks: true,
        showEmptyGroups: false,
      },
      properties: {} as never,
    };
    const calendar = slideQuery(
      "w1",
      "p1",
      view,
      "calendar",
      ["labels", "assignee"],
      "UTC",
      "2026-12-04",
    );
    expect(calendar.filters).toEqual({
      op: "and",
      children: [
        { key: "priority", operator: "in", values: ["high"] },
        {
          key: "dueDate",
          operator: "between",
          from: "2026-12-04",
          to: "2026-12-17",
        },
      ],
    });
    expect(calendar.display?.groupBy).toBeNull();
    expect(calendar.include).toEqual(["labels", "assignees"]);
    expect(
      slideQuery("w1", "p1", view, "calendar", [], "UTC", "2026-12-04", false)
        .filters,
    ).toEqual(view.filters.root);
  });
});
