import { describe, expect, it } from "vitest";
import {
  boardTask,
  createSnapshotIndex,
  keptProjects,
  learnFrom,
  ownerOf,
  SNAPSHOT_LIMITS,
  snapshotsToEvict,
} from "./snapshots";
import type { KeptProject, QuerySnapshot } from "./store";

function kept(
  projectId: string,
  overrides: Partial<KeptProject> = {},
): KeptProject {
  return {
    key: `u1:${projectId}`,
    userId: "u1",
    projectId,
    workspaceId: "w1",
    name: projectId,
    pinned: true,
    openedAt: 1,
    ...overrides,
  };
}

const board = {
  columns: [{ id: "to-do", tasks: [{ id: "t1", projectId: "p1" }] }],
  plannedTasks: [{ id: "t2", projectId: "p1" }],
  archivedTasks: [],
};

describe("ownerOf", () => {
  it("keeps a kept project's board, columns, people, tasks and inspections", () => {
    const index = createSnapshotIndex();
    index.kept.set("p1", kept("p1"));
    learnFrom(["tasks", "p1"], board, index);
    learnFrom(["inspections", "task", "t1"], { runs: [{ id: "r1" }] }, index);

    const project = { projectId: "p1", workspaceId: "w1" };
    const workspace = { projectId: null, workspaceId: "w1" };
    expect(ownerOf(["tasks", "p1"], board, index)).toEqual(project);
    expect(ownerOf(["columns", "p1"], [], index)).toEqual(project);
    expect(ownerOf(["custom-fields", "p1"], [], index)).toEqual(project);
    expect(ownerOf(["projects", "w1", "p1"], {}, index)).toEqual(project);
    expect(ownerOf(["projects", "w1"], [], index)).toEqual(workspace);
    expect(ownerOf(["labels", "w1"], [], index)).toEqual(workspace);
    expect(ownerOf(["active-workspace-users", "w1"], [], index)).toEqual(
      workspace,
    );
    expect(ownerOf(["task", "t1"], {}, index)).toEqual(project);
    expect(ownerOf(["activities", "t2"], [], index)).toEqual(project);
    expect(
      ownerOf(["inspections", "checklists", "p1", false], [], index),
    ).toEqual(project);
    expect(ownerOf(["inspections", "run", "r1"], {}, index)).toEqual(project);
    expect(
      ownerOf(["inspections", "run", "r9"], { projectId: "p1" }, index),
    ).toEqual(project);
  });

  it("keeps nothing of other projects, workspaces or unrelated queries", () => {
    const index = createSnapshotIndex();
    index.kept.set("p1", kept("p1"));
    expect(ownerOf(["tasks", "p2"], board, index)).toBeNull();
    expect(ownerOf(["labels", "w2"], [], index)).toBeNull();
    expect(ownerOf(["task", "unknown"], {}, index)).toBeNull();
    expect(ownerOf(["notifications"], [], index)).toBeNull();
    expect(ownerOf(["workspace-capabilities", "w1", "u1"], {}, index)).toBe(
      null,
    );
  });

  it("finds a task row on a board", () => {
    expect(boardTask(board, "t2")).toEqual({ id: "t2", projectId: "p1" });
    expect(boardTask(board, "t3")).toBeUndefined();
  });
});

describe("keptProjects", () => {
  it("keeps every pinned project and only the most recent others", () => {
    const list = [
      kept("a", { pinned: false, openedAt: 1 }),
      kept("b", { pinned: false, openedAt: 5 }),
      kept("c", { pinned: false, openedAt: 4 }),
      kept("d", { pinned: false, openedAt: 3 }),
      kept("e", { pinned: false, openedAt: 2 }),
      kept("pinned", { openedAt: 0 }),
    ];
    expect(keptProjects(list).map((project) => project.projectId)).toEqual([
      "pinned",
      "b",
      "c",
      "d",
    ]);
  });
});

describe("snapshotsToEvict", () => {
  const snapshot = (
    key: string,
    overrides: Partial<QuerySnapshot> = {},
  ): QuerySnapshot => ({
    key,
    userId: "u1",
    projectId: "p1",
    workspaceId: "w1",
    queryKey: [key],
    data: null,
    bytes: 10,
    savedAt: 1_000,
    ...overrides,
  });

  it("drops another person's copies, unkept projects and stale ones", () => {
    const doomed = snapshotsToEvict(
      [
        snapshot("mine"),
        snapshot("theirs", { userId: "u2" }),
        snapshot("unkept", { projectId: "p9" }),
        snapshot("stale", { savedAt: 0 }),
        snapshot("workspace", { projectId: null }),
        snapshot("other-workspace", { projectId: null, workspaceId: "w9" }),
      ],
      "u1",
      [kept("p1")],
      SNAPSHOT_LIMITS.maxAgeMs + 500,
    );
    expect(doomed.sort()).toEqual(
      ["other-workspace", "stale", "theirs", "unkept"].sort(),
    );
  });

  it("bounds each project and the total, recent projects first", () => {
    const limits = {
      ...SNAPSHOT_LIMITS,
      maxProjectBytes: 25,
      maxTotalBytes: 25,
    };
    const doomed = snapshotsToEvict(
      [
        snapshot("p1-old", { savedAt: 1 }),
        snapshot("p1-mid", { savedAt: 2 }),
        snapshot("p1-new", { savedAt: 3 }),
        snapshot("p2-a", { projectId: "p2", savedAt: 9 }),
      ],
      "u1",
      [kept("p1"), kept("p2", { pinned: false })],
      10,
      limits,
    );
    // p1 is over its own bound: its oldest goes. Then the total: the recent
    // (unpinned) project goes before the pinned one.
    expect(doomed.sort()).toEqual(["p1-old", "p2-a"].sort());
  });
});
