import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The reader's query, captured: where() receives the conditions, and
// limit() resolves to the rows.
const m = vi.hoisted(() => ({
  where: null as unknown,
  rows: [] as Record<string, unknown>[],
  selected: null as Record<string, unknown> | null,
}));

vi.mock("../../../apps/api/src/database", () => {
  const chain: Record<string, unknown> = {};
  chain.select = (columns: Record<string, unknown>) => {
    m.selected = columns;
    return chain;
  };
  for (const name of ["from", "innerJoin", "leftJoin", "orderBy"]) {
    chain[name] = () => chain;
  }
  chain.where = (condition: unknown) => {
    m.where = condition;
    return chain;
  };
  chain.limit = () => Promise.resolve(m.rows);
  return { default: chain };
});

const { searchWhiteboards } = await import(
  "../../../apps/api/src/whiteboard/search-whiteboards"
);

function whereSql(): string {
  return new PgDialect().sqlToQuery(m.where as SQL).sql;
}

describe("searchWhiteboards", () => {
  beforeEach(() => {
    m.where = null;
    m.rows = [];
    m.selected = null;
  });

  it("matches only live boards of live projects with Whiteboards on", async () => {
    await searchWhiteboards({
      workspaceId: "w1",
      query: "launch",
      limit: 10,
      hidden: ["p9"],
    });
    const sql = whereSql();
    expect(sql).toContain('"whiteboard"."archived_at" is null');
    expect(sql).toContain('"whiteboard"."deleted_at" is null');
    expect(sql).toContain('"project"."deleted_at" is null');
    expect(sql).toContain("whiteboards_enabled");
    expect(sql).toContain('"whiteboard"."content_text"');
    expect(sql).toContain("to_tsvector");
    // The hidden project is excluded.
    expect(sql).toMatch(/not in|<> all|!= all|not \(/i);
  });

  it("can keep to a set of projects, and reads nothing for an empty one", async () => {
    expect(
      await searchWhiteboards({
        workspaceId: "w1",
        query: "launch",
        limit: 10,
        onlyProjects: [],
      }),
    ).toEqual([]);
    expect(m.where).toBeNull();

    await searchWhiteboards({
      workspaceId: "w1",
      query: "launch",
      limit: 10,
      onlyProjects: ["p1", "p2"],
    });
    expect(whereSql()).toContain('"whiteboard"."project_id" in');
  });

  it("returns typed results with a snippet and an untitled fallback", async () => {
    m.rows = [
      {
        id: "wb1",
        title: "",
        contentText: "Launch checklist\nWrite the notes",
        projectId: "p1",
        projectName: "Web",
        projectSlug: "web",
        workspaceId: "w1",
        workspaceName: "Acme",
        userId: null,
        userName: null,
        createdAt: new Date("2026-11-20T10:00:00Z"),
        relevanceScore: "2.4",
        headline: "Launch checklist",
      },
    ];
    const [result] = await searchWhiteboards({
      workspaceId: "w1",
      query: "launch",
      limit: 10,
    });
    expect(result).toMatchObject({
      id: "wb1",
      type: "whiteboard",
      title: "Untitled",
      content: "Launch checklist Write the notes",
      snippet: {
        text: "Launch checklist",
        highlights: [{ start: 0, end: 6 }],
      },
      projectId: "p1",
      relevanceScore: 2.4,
    });
    expect(result).not.toHaveProperty("contentText");
    expect(result).not.toHaveProperty("userId", null);
  });
});
