import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  searchWhiteboards: vi.fn(),
  hidden: [] as string[],
}));

vi.mock("../../../apps/api/src/database", () => {
  const chain = {
    select: () => chain,
    from: () => chain,
    where: () => Promise.resolve([{ workspaceId: "w1" }]),
  };
  return { default: chain };
});

vi.mock("../../../apps/api/src/project/visibility", () => ({
  hiddenForCurrentRequest: async () => m.hidden,
  hiddenTasksForCurrentRequest: async () => m.hidden,
  notHiddenProject: () => undefined,
}));

vi.mock("../../../apps/api/src/page/search-pages", () => ({
  searchPages: async () => [],
}));

vi.mock("../../../apps/api/src/whiteboard/search-whiteboards", () => ({
  searchWhiteboards: m.searchWhiteboards,
}));

vi.mock("../../../apps/api/src/search/sources", () => ({
  computedScore: () => ({ match: undefined, score: undefined }),
  findTaskByKey: async () => [],
  findTasks: async () => [],
  findComments: async () => [],
  findActivities: async () => [],
}));

const { default: globalSearch } = await import(
  "../../../apps/api/src/search/controllers/global-search"
);

const board = {
  id: "wb1",
  type: "whiteboard" as const,
  title: "Launch map",
  content: "Launch checklist",
  projectId: "p1",
  projectName: "Web",
  workspaceId: "w1",
  createdAt: new Date("2026-11-20T10:00:00Z"),
  relevanceScore: 3.2,
};

describe("global search over whiteboards", () => {
  beforeEach(() => {
    m.searchWhiteboards.mockReset();
    m.searchWhiteboards.mockResolvedValue([board]);
    m.hidden = [];
  });

  it("returns boards for a caller with whiteboard:read", async () => {
    m.hidden = ["restricted"];
    const { results } = await globalSearch({
      query: "launch",
      userId: "u1",
      workspaceId: "w1",
      type: "whiteboards",
      canReadWhiteboards: true,
      whiteboardCappedProjects: ["capped"],
    });
    expect(results).toEqual([board]);
    // Hidden projects and those whose project role withholds
    // whiteboard:read are both left out.
    expect(m.searchWhiteboards).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "w1",
        hidden: ["restricted", "capped"],
        limit: 20,
      }),
    );
  });

  it("leaves boards out without whiteboard:read", async () => {
    const { results } = await globalSearch({
      query: "launch",
      userId: "u1",
      workspaceId: "w1",
      type: "whiteboards",
      canReadWhiteboards: false,
    });
    expect(results).toEqual([]);
    expect(m.searchWhiteboards).not.toHaveBeenCalled();
  });

  it("only reads boards when the type asks for them", async () => {
    await globalSearch({
      query: "launch",
      userId: "u1",
      workspaceId: "w1",
      type: "pages",
      canReadWhiteboards: true,
    });
    expect(m.searchWhiteboards).not.toHaveBeenCalled();
  });
});
