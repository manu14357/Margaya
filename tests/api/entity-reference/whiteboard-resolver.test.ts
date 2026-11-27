import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  where: undefined as unknown,
}));

vi.mock("../../../apps/api/src/database", () => {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.from = () => chain;
  chain.innerJoin = () => chain;
  chain.leftJoin = () => chain;
  chain.where = (condition: unknown) => {
    m.where = condition;
    return Promise.resolve(m.rows);
  };
  return { default: chain };
});

const { resolveWhiteboards } = await import(
  "../../../apps/api/src/entity-reference/resolvers/whiteboard"
);
const { FAVORITE_ENTITY_TYPES, RECENT_VISIT_ENTITY_TYPES } = await import(
  "../../../apps/api/src/entity-reference/types"
);
const { isEntityTypeSupported } = await import(
  "../../../apps/api/src/entity-reference/registry"
);

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: "wb1",
    title: "Launch map",
    icon: "🗺️",
    archivedAt: null,
    deletedAt: null,
    projectId: "p1",
    projectName: "Web",
    projectArchivedAt: null,
    projectDeletedAt: null,
    ...overrides,
  };
}

describe("whiteboard favorites and recent visits", () => {
  beforeEach(() => {
    m.rows = [];
  });

  it("is a favorite and recent-visit type with a resolver", () => {
    expect(FAVORITE_ENTITY_TYPES).toContain("whiteboard");
    expect(RECENT_VISIT_ENTITY_TYPES).toContain("whiteboard");
    expect(isEntityTypeSupported("whiteboard")).toBe(true);
  });

  it("describes a board with its project, icon and the Whiteboards gate", async () => {
    m.rows = [row()];
    const found = await resolveWhiteboards(
      { workspaceId: "w1", userId: "u1" },
      ["wb1"],
    );
    expect(found.get("wb1")).toEqual({
      type: "whiteboard",
      id: "wb1",
      name: "Launch map",
      key: null,
      icon: "🗺️",
      projectId: "p1",
      projectName: "Web",
      isArchived: false,
      feature: "whiteboards",
      details: null,
    });
  });

  it("reads archived and trashed boards, and those of archived or trashed projects", async () => {
    m.rows = [
      row({ id: "a", title: "", archivedAt: new Date() }),
      row({ id: "b", projectArchivedAt: new Date() }),
      row({ id: "c", deletedAt: new Date() }),
      row({ id: "d", projectDeletedAt: new Date() }),
    ];
    const found = await resolveWhiteboards(
      { workspaceId: "w1", userId: "u1" },
      ["a", "b", "c", "d"],
    );
    expect(found.get("a")).toMatchObject({
      name: "Untitled",
      isArchived: true,
    });
    expect(found.get("b")).toMatchObject({ isArchived: true });
    expect(found.get("c")).toMatchObject({ trashed: true });
    expect(found.get("d")).toMatchObject({ trashed: true });
    expect(found.get("a")).not.toHaveProperty("trashed");
  });

  it("leaves out other people's private page canvases, and trashes a trashed page's", async () => {
    m.rows = [row({ id: "e", pageDeletedAt: new Date() })];
    const found = await resolveWhiteboards(
      { workspaceId: "w1", userId: "u1" },
      ["e"],
    );
    expect(found.get("e")).toMatchObject({ trashed: true });
    const query = new PgDialect().sqlToQuery(m.where as SQL);
    expect(query.sql).toContain('"page"."id" is null');
    expect(query.sql).toContain('"page"."access" = $');
    expect(query.sql).toContain('"page"."owner_id" = $');
    expect(query.params).toContain("public");
    expect(query.params).toContain("u1");
  });
});
