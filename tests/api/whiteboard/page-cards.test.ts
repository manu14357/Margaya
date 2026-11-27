import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The loader's query, captured: where() receives the conditions and
// resolves to the rows.
const m = vi.hoisted(() => ({
  where: null as unknown,
  rows: [] as Record<string, unknown>[],
  queries: 0,
}));

vi.mock("../../../apps/api/src/database", () => {
  const chain: Record<string, unknown> = {};
  chain.select = () => {
    m.queries++;
    return chain;
  };
  for (const name of ["from", "innerJoin", "leftJoin"]) {
    chain[name] = () => chain;
  }
  chain.where = (condition: unknown) => {
    m.where = condition;
    return Promise.resolve(m.rows);
  };
  return { default: chain };
});

const { loadPageCards, parsePageCardIds, pageCardJson } = await import(
  "../../../apps/api/src/whiteboard/page-cards"
);

function whereSql(): { sql: string; params: unknown[] } {
  const query = new PgDialect().sqlToQuery(m.where as SQL);
  return { sql: query.sql, params: query.params };
}

const row = {
  id: "p1",
  title: "Launch plan",
  logoKind: "emoji",
  logoValue: "🚀",
  contentText: `Goals\n\n${"word ".repeat(100)}`,
  projectId: "proj1",
  publicToken: "tok_1",
};

describe("loadPageCards", () => {
  beforeEach(() => {
    m.where = null;
    m.rows = [];
    m.queries = 0;
  });

  it("reads nothing without page ids", async () => {
    const cards = await loadPageCards(
      { workspaceId: "w1", userId: "u1", hidden: [] },
      [],
    );
    expect(cards.size).toBe(0);
    expect(m.queries).toBe(0);
  });

  it("resolves only live, visible pages of the workspace for the caller", async () => {
    m.rows = [row];
    const cards = await loadPageCards(
      { workspaceId: "w1", userId: "u1", hidden: ["secret"] },
      ["p1", "p1", "p2"],
    );
    const { sql, params } = whereSql();
    expect(sql).toContain('"page"."workspace_id" = ');
    expect(sql).toContain('"page"."archived_at" is null');
    expect(sql).toContain('"page"."deleted_at" is null');
    expect(sql).toContain('"project"."deleted_at" is null');
    expect(sql).toContain("pages_enabled");
    expect(sql).toContain('"page"."owner_id" = ');
    expect(sql).toMatch(/not in|<> all/i);
    expect(params).toContain("u1");
    expect(params).toContain("secret");

    const card = cards.get("p1");
    expect(card).toMatchObject({
      pageId: "p1",
      projectId: "proj1",
      title: "Launch plan",
      icon: "🚀",
    });
    // A bounded, single-line excerpt; no public token for signed-in viewers.
    expect(card?.excerpt.startsWith("Goals word")).toBe(true);
    expect(card?.excerpt.length).toBeLessThanOrEqual(241);
    expect(card?.excerpt.endsWith("…")).toBe(true);
    expect(card).not.toHaveProperty("publicToken");
    expect(pageCardJson(card as never)).toEqual({
      pageId: "p1",
      projectId: "proj1",
      title: "Launch plan",
      icon: "🚀",
      excerpt: card?.excerpt,
    });
  });

  it("shows only published pages to the public, without their text", async () => {
    m.rows = [{ ...row, logoKind: "icon", logoValue: "rocket" }];
    const cards = await loadPageCards({ publicView: true, workspaceId: "w1" }, [
      "p1",
    ]);
    const { sql } = whereSql();
    expect(sql).toContain('"page"."public_token" is not null');
    expect(sql).toContain('"page"."access" = ');
    expect(sql).not.toContain('"page"."owner_id"');
    expect(cards.get("p1")).toMatchObject({
      excerpt: "",
      icon: null,
      publicToken: "tok_1",
    });
  });
});

describe("parsePageCardIds", () => {
  it("splits, trims and bounds the ids", () => {
    expect(parsePageCardIds(" a, b,,c ")).toEqual(["a", "b", "c"]);
    expect(parsePageCardIds(`${"x".repeat(65)},ok`)).toEqual(["ok"]);
    expect(
      parsePageCardIds(
        Array.from({ length: 250 }, (_, i) => `p${i}`).join(","),
      ),
    ).toHaveLength(200);
  });
});
