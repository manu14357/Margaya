import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  queried: 0,
}));

vi.mock("../../../apps/api/src/database", () => {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.from = () => chain;
  chain.innerJoin = () => chain;
  chain.where = () => {
    m.queried += 1;
    return Promise.resolve(m.rows);
  };
  return { default: chain };
});

const { citedRefs, loadWhiteboards, sourcesOf } = await import(
  "../../../apps/api/src/ai-ask/retrieve"
);
const { ASK_SOURCE_KINDS } = await import(
  "../../../apps/api/src/ai-ask/response"
);

type Scope = Parameters<typeof loadWhiteboards>[0];

function scope(overrides: Partial<Scope["can"]> = {}): Scope {
  return {
    workspaceId: "w1",
    userId: "u1",
    projectIds: new Set(["p1", "p2"]),
    restrictedProjectIds: new Set(["p2"]),
    excludedProjectIds: new Set(),
    cycleProjectIds: new Set(["p1", "p2"]),
    moduleProjectIds: new Set(["p1", "p2"]),
    analyticsProjectIds: new Set(["p1", "p2"]),
    can: {
      readTasks: true,
      readPages: true,
      readLabels: true,
      readWhiteboards: true,
      ...overrides,
    },
  };
}

const UPDATED = new Date("2026-11-20T10:00:00Z");

describe("Ask over whiteboards", () => {
  beforeEach(() => {
    m.rows = [];
    m.queried = 0;
  });

  it("reads nothing without whiteboard:read", async () => {
    m.rows = [
      {
        id: "wb1",
        projectId: "p1",
        title: "Map",
        text: "",
        updatedAt: UPDATED,
      },
    ];
    expect(
      await loadWhiteboards(scope({ readWhiteboards: false }), ["wb1"]),
    ).toEqual([]);
    expect(m.queried).toBe(0);
  });

  it("cites boards as B refs, in the hit order, with their text", async () => {
    m.rows = [
      {
        id: "wb2",
        projectId: "p2",
        title: "Map",
        text: "Restricted notes",
        updatedAt: UPDATED,
      },
      {
        id: "wb1",
        projectId: "p1",
        title: "Map",
        text: "Launch checklist\nWrite the notes",
        updatedAt: UPDATED,
      },
    ];
    const items = await loadWhiteboards(scope(), ["wb1", "wb2"]);
    expect(items.map((item) => item.ref)).toEqual(["B:Map", "B:Map (2)"]);
    expect(items[0]).toMatchObject({
      kind: "whiteboard",
      id: "wb1",
      url: "/dashboard/workspace/w1/project/p1/whiteboards/wb1",
      dataTier: "private",
    });
    expect(items[0]?.text).toContain("Whiteboard: Map");
    expect(items[0]?.text).toContain("Last updated: 2026-11-20");
    expect(items[0]?.text).toContain("Launch checklist\nWrite the notes");
    // A restricted project's board keeps the restricted tier.
    expect(items[1]?.dataTier).toBe("restricted");

    const sources = sourcesOf(items);
    expect(sources.map((source) => source.kind)).toEqual([
      "whiteboard",
      "whiteboard",
    ]);
    expect(citedRefs("From [B:Map] and [B:Nope].", sources)).toEqual(["B:Map"]);
    expect(ASK_SOURCE_KINDS).toContain("whiteboard");
  });
});
