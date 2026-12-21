import { describe, expect, it } from "vitest";
import { createSnapshotIndex, ownerOf } from "./snapshots";

// A technician's service jobs stay on the device with the kept projects.

describe("service jobs offline", () => {
  const index = createSnapshotIndex();
  index.kept.set("p1", {
    key: "u1:p1",
    userId: "u1",
    projectId: "p1",
    workspaceId: "w1",
    name: "Repairs",
    pinned: true,
    openedAt: 1,
  });

  it("keeps a job with its project", () => {
    expect(
      ownerOf(
        ["service", "w1", "jobs", "one", "j1"],
        { project: { id: "p1" } },
        index,
      ),
    ).toEqual({ projectId: "p1", workspaceId: "w1" });
    expect(
      ownerOf(
        ["service", "w1", "jobs", "one", "j2"],
        { project: { id: "p9" } },
        index,
      ),
    ).toBeNull();
  });

  it("keeps one's own jobs and the parts list with the workspace", () => {
    const mine = ["service", "w1", "jobs", "list", { personId: "me" }];
    expect(ownerOf(mine, { jobs: [] }, index)).toEqual({
      projectId: null,
      workspaceId: "w1",
    });
    expect(
      ownerOf(
        ["service", "w1", "jobs", "list", { status: "all" }],
        { jobs: [] },
        index,
      ),
    ).toBeNull();
    expect(
      ownerOf(["service", "w1", "floor-parts", ""], { items: [] }, index),
    ).toEqual({
      projectId: null,
      workspaceId: "w1",
    });
    expect(
      ownerOf(["service", "w2", "floor-parts", ""], { items: [] }, index),
    ).toBeNull();
  });
});
