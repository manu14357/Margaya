import { beforeEach, describe, expect, it, vi } from "vitest";

const broadcastToProject = vi.fn();
const broadcastToWorkspace = vi.fn(async () => {});

vi.mock("../../../apps/api/src/ws", () => ({ broadcastToProject }));
vi.mock("../../../apps/api/src/ws/workspace-hints", () => ({
  broadcastToWorkspace,
}));

const { publishEvent } = await import("../../../apps/api/src/events");
const { PROJECT_COST_EVENTS, WORKSPACE_COST_EVENTS } = await import(
  "../../../apps/api/src/costing/subscribers"
);

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("costing realtime hints (D4)", () => {
  beforeEach(() => {
    broadcastToProject.mockClear();
    broadcastToWorkspace.mockClear();
  });

  it("sends project hints with ids only, even if a payload carried more", async () => {
    for (const type of PROJECT_COST_EVENTS) {
      await publishEvent(type, {
        workspaceId: "w1",
        projectId: "p1",
        // Never published by the API; proves the hint drops whatever else
        // a payload might hold.
        amountMinor: 12345,
      });
    }
    await flush();
    expect(broadcastToProject).toHaveBeenCalledTimes(
      PROJECT_COST_EVENTS.length,
    );
    for (const [projectId, message] of broadcastToProject.mock.calls) {
      expect(projectId).toBe("p1");
      expect(message).toEqual({ type: "COSTS_CHANGED", projectId: "p1" });
    }
  });

  it("sends workspace hints with the workspace id only", async () => {
    for (const type of WORKSPACE_COST_EVENTS) {
      await publishEvent(type, {
        workspaceId: "w1",
        rateId: "r1",
        amountMinor: 1,
      });
    }
    await flush();
    for (const [workspaceId, message] of broadcastToWorkspace.mock.calls) {
      expect(workspaceId).toBe("w1");
      expect(message).toEqual({ type: "COSTING_UPDATED", workspaceId: "w1" });
    }
  });

  it("refreshes the project and lists when a project is held or resumed", async () => {
    await publishEvent("project.held", { workspaceId: "w1", projectId: "p1" });
    await publishEvent("project.resumed", {
      workspaceId: "w1",
      projectId: "p1",
    });
    await flush();
    expect(broadcastToProject).toHaveBeenCalledWith(
      "p1",
      { type: "PROJECT_UPDATED", projectId: "p1" },
      undefined,
    );
    expect(broadcastToWorkspace).toHaveBeenCalledWith("w1", {
      type: "PROJECTS_UPDATED",
      workspaceId: "w1",
    });
  });
});
