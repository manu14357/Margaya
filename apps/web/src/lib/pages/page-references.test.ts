import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/generate-link", () => ({
  generateLink: (path: string) => `https://margaya.test${path}`,
}));

const { referenceItems, referenceNode } = await import("./page-references");

const base = {
  workspaceId: "w1",
  canCreatePage: true,
  untitled: "Untitled",
};

const members = [
  { id: "u1", label: "Ann Lee" },
  { id: "u2", label: "Bo Chen" },
];
const projectPages = [
  { id: "p-self", title: "This page" },
  { id: "p1", title: "Roadmap" },
  { id: "p2", title: "Release notes", archivedAt: "2026-01-01" },
  { id: "p3", title: "" },
];
const searchResults = [
  { id: "p1", type: "page", title: "Roadmap" },
  {
    id: "p9",
    type: "page",
    title: "Roadmap (other project)",
    projectName: "Ops",
  },
  {
    id: "t1",
    type: "task",
    title: "Fix road signs",
    projectId: "pr1",
    projectSlug: "web",
    taskNumber: 12,
  },
  { id: "c1", type: "comment", title: "Road" },
];

describe("referenceItems", () => {
  it("lists members, then project pages, with nothing typed", () => {
    const items = referenceItems({
      ...base,
      query: "",
      kinds: ["member", "page", "task"],
      members,
      projectPages,
      currentPageId: "p-self",
    });
    expect(items.map((item) => [item.kind, "id" in item && item.id])).toEqual([
      ["member", "u1"],
      ["member", "u2"],
      ["page", "p1"],
      ["page", "p3"],
    ]);
  });

  it("merges search results without duplicates and offers to create", () => {
    const items = referenceItems({
      ...base,
      query: "road",
      kinds: ["page", "task"],
      projectPages,
      searchResults,
    });
    expect(items).toEqual([
      {
        kind: "page",
        id: "p1",
        title: "Roadmap",
        logoKind: null,
        logoValue: null,
      },
      {
        kind: "page",
        id: "p9",
        title: "Roadmap (other project)",
        projectName: "Ops",
      },
      {
        kind: "task",
        id: "t1",
        title: "Fix road signs",
        key: "WEB-12",
        workspaceId: "w1",
        projectId: "pr1",
        projectName: undefined,
      },
      { kind: "create", title: "road" },
    ]);
  });

  it("offers no create without permission or for an exact title", () => {
    const query = { ...base, kinds: ["page"] as const, projectPages };
    expect(
      referenceItems({ ...query, query: "Roadmap" }).some(
        (item) => item.kind === "create",
      ),
    ).toBe(false);
    expect(
      referenceItems({ ...query, query: "New", canCreatePage: false }),
    ).toEqual([]);
  });

  it("matches untitled pages by their shown name", () => {
    const items = referenceItems({
      ...base,
      query: "untit",
      kinds: ["page"],
      projectPages,
      canCreatePage: false,
    });
    expect(items.map((item) => "id" in item && item.id)).toEqual(["p3"]);
  });
});

describe("referenceNode", () => {
  it("makes mentions, page links and task links", () => {
    expect(referenceNode({ kind: "member", id: "u1", label: "Ann" })).toEqual({
      type: "margayaMention",
      attrs: { id: "u1", label: "Ann" },
    });
    expect(referenceNode({ kind: "page", id: "p1", title: "Roadmap" })).toEqual(
      { type: "margayaPageLink", attrs: { pageId: "p1", title: "Roadmap" } },
    );
    expect(
      referenceNode({
        kind: "task",
        id: "t1",
        title: "Fix",
        key: "WEB-12",
        workspaceId: "w1",
        projectId: "pr1",
      }),
    ).toEqual({
      type: "margayaIssueLink",
      attrs: {
        url: "https://margaya.test/dashboard/workspace/w1/project/pr1/task/t1",
        issueKey: "WEB-12",
        taskId: "t1",
      },
    });
  });
});
