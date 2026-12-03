import { describe, expect, it, vi } from "vitest";
import type { Change } from "../../../apps/api/src/ai-agent/changes";
import type { PlanFacts } from "../../../apps/api/src/ai-chat-build/facts";
import type { ChatBuildAction } from "../../../apps/api/src/ai-chat-build/schema";

// The pure rules of "hold changes that reach another project".
vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const { changeReach, projectsOutsideHome } = await import(
  "../../../apps/api/src/ai-agent/cross-project"
);
const { planStaysInProject } = await import(
  "../../../apps/api/src/ai-chat-build/cross-project"
);

const task = { taskId: "t1", projectId: "home", taskLabel: "WEB-1 Login" };

describe("what an agent change reaches", () => {
  it("is the project it writes in", () => {
    const comment: Change = { ...task, op: "comment", content: "Hi" };
    expect(changeReach(comment)).toEqual(["home"]);
    expect(projectsOutsideHome(comment, "home")).toEqual([]);
    expect(projectsOutsideHome(comment, "other")).toEqual(["home"]);
  });

  it("includes the other task's project of a link", () => {
    const link: Change = {
      ...task,
      op: "link_tasks",
      targetTaskId: "t2",
      targetLabel: "API-4 Tokens",
      targetProjectId: "api",
      relationType: "related",
    };
    expect(changeReach(link)).toEqual(["home", "api"]);
    expect(projectsOutsideHome(link, "home")).toEqual(["api"]);
    expect(
      projectsOutsideHome({ ...link, targetProjectId: "home" }, "home"),
    ).toEqual([]);
  });

  it("includes every task's project of a bulk move", () => {
    const bulk: Change = {
      op: "bulk_set_status",
      projectId: "home",
      items: [
        { ...task, before: "to-do", after: "done" },
        { ...task, taskId: "t9", projectId: "api", before: "a", after: "b" },
      ],
    };
    expect(projectsOutsideHome(bulk, "home")).toEqual(["api"]);
  });

  it("treats every change as outside when the run has no home project", () => {
    const comment: Change = { ...task, op: "comment", content: "Hi" };
    expect(projectsOutsideHome(comment, null)).toEqual(["home"]);
  });
});

describe("a chat plan that Autopilot may apply unreviewed", () => {
  const facts: Pick<PlanFacts, "tasks" | "cycles" | "modules"> = {
    tasks: [
      { id: "t-web", projectId: "home", key: "WEB-1", title: "A", status: "s" },
      { id: "t-api", projectId: "api", key: "API-1", title: "B", status: "s" },
    ],
    cycles: [
      {
        id: "c-web",
        projectId: "home",
        name: "S1",
        startDate: null,
        endDate: null,
      },
      {
        id: "c-api",
        projectId: "api",
        name: "S2",
        startDate: null,
        endDate: null,
      },
    ],
    modules: [{ id: "m-api", projectId: "api", name: "Auth" }],
  };
  const action = (op: string, params: Record<string, unknown>) =>
    ({ id: "a1", title: op, risk: "write", op, params }) as ChatBuildAction;

  it("stays home when every target is in the chat's project", () => {
    expect(
      planStaysInProject(
        [
          action("create_task", { projectId: "home", title: "New" }),
          action("add_comment", { taskId: "t-web", content: "Hi" }),
          action("update_task", { taskRef: "t1", fields: { title: "X" } }),
          action("add_to_cycle", { cycleId: "c-web", taskIds: ["t-web"] }),
        ],
        facts,
        "home",
      ),
    ).toBe(true);
  });

  it("leaves home for another project's task, cycle, module or link", () => {
    for (const leaving of [
      action("create_task", { projectId: "api", title: "New" }),
      action("add_comment", { taskId: "t-api", content: "Hi" }),
      action("link_tasks", { taskId: "t-web", targetTaskId: "t-api" }),
      action("create_task", { projectId: "home", parentTaskId: "t-api" }),
      action("add_to_cycle", { cycleId: "c-api", taskRefs: ["t1"] }),
      action("add_to_module", { moduleId: "m-api", taskIds: ["t-api"] }),
      action("run_agent", { taskId: "t-api", agentId: "ag", prompt: "Go" }),
      action("add_comment", { taskId: "unknown", content: "Hi" }),
    ]) {
      expect(planStaysInProject([leaving], facts, "home"), leaving.op).toBe(
        false,
      );
    }
  });

  it("never treats workspace-level actions or a new project as home", () => {
    expect(
      planStaysInProject(
        [action("create_label", { name: "x", color: "red" })],
        facts,
        "home",
      ),
    ).toBe(false);
    expect(
      planStaysInProject(
        [
          action("create_project", { name: "New" }),
          action("create_task", { projectRef: "p1", title: "T" }),
        ],
        facts,
        "home",
      ),
    ).toBe(false);
    expect(
      planStaysInProject(
        [action("create_task", { projectRef: "p1", title: "T" })],
        facts,
        "home",
      ),
    ).toBe(false);
  });

  it("has no home without a chat project", () => {
    const plan = [action("add_comment", { taskId: "t-web", content: "Hi" })];
    expect(planStaysInProject(plan, facts, null)).toBe(false);
    expect(planStaysInProject(plan, facts, undefined)).toBe(false);
  });
});
