import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import type { Context } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Every query resolves to the next queued result; `where` and `limit` both
// end a chain, so each select takes one result.
const m = vi.hoisted(() => ({
  results: [] as unknown[][],
  queries: 0,
  caller: {
    userId: "u1",
    canRead: true,
    canCreate: true,
    canUpdate: true,
    isManager: false,
  },
}));

vi.mock("../../../apps/api/src/database", () => {
  const next = () => Promise.resolve(m.results.shift() ?? []);
  const chain: Record<string, unknown> = {};
  chain.select = () => {
    m.queries++;
    return chain;
  };
  for (const name of ["from", "innerJoin", "leftJoin"]) {
    chain[name] = () => chain;
  }
  chain.where = () => {
    const pending = next();
    return Object.assign(pending, { limit: () => pending });
  };
  return { default: chain };
});

vi.mock("../../../apps/api/src/page/controllers/shared", () => ({
  pageCallerOf: async () => m.caller,
}));

const { loadPageCards, pageCardJson } = await import(
  "../../../apps/api/src/whiteboard/page-cards"
);
const {
  canSeeCanvasBoard,
  canvasVisibleSql,
  managerVisibleCanvas,
  notPageCanvas,
  notPrivatePageCanvas,
  publicCanvasVisible,
  usersWhoCanSeeCanvas,
} = await import("../../../apps/api/src/page-canvas/visibility");

const card = {
  id: "p1",
  title: "Launch",
  logoKind: null,
  logoValue: null,
  contentText: "Goals and more",
  projectId: "proj1",
  publicToken: null,
};

const sqlOf = (condition: SQL) => new PgDialect().sqlToQuery(condition).sql;

beforeEach(() => {
  m.results = [];
  m.queries = 0;
  m.caller = { ...m.caller, userId: "u1", canRead: true, isManager: false };
});

describe("page notes on page cards", () => {
  it("adds a note's content as blocks", async () => {
    m.results = [
      [card],
      [
        {
          id: "p1",
          contentYjs: null,
          contentMarkdown: "# Goals\n\n- one\n- two",
        },
      ],
    ];
    const cards = await loadPageCards(
      { workspaceId: "w1", userId: "u1", hidden: [] },
      ["p1"],
      ["p1"],
    );
    const json = pageCardJson(cards.get("p1") as never);
    expect(json.blocks?.map((block) => block.type)).toEqual([
      "heading",
      "bulleted",
      "bulleted",
    ]);
    expect(json.blockSources).toEqual([0, 1, 1]);
    expect(json.truncated).toBe(false);
  });

  it("reads no content for plain cards or public boards", async () => {
    m.results = [[card]];
    const plain = await loadPageCards(
      { workspaceId: "w1", userId: "u1", hidden: [] },
      ["p1"],
    );
    expect(m.queries).toBe(1);
    expect(pageCardJson(plain.get("p1") as never)).not.toHaveProperty("blocks");

    m.queries = 0;
    m.results = [[{ ...card, publicToken: "tok" }]];
    await loadPageCards(
      { publicView: true, workspaceId: "w1" },
      ["p1"],
      ["p1"],
    );
    expect(m.queries).toBe(1);
  });

  it("never reads content for pages the viewer can't open", async () => {
    m.results = [[]];
    const cards = await loadPageCards(
      { workspaceId: "w1", userId: "u1", hidden: [] },
      ["p1"],
      ["p1"],
    );
    expect(cards.size).toBe(0);
    expect(m.queries).toBe(1);
  });
});

describe("page canvas visibility", () => {
  const c = {} as Context;

  it("lets anyone with board access see normal boards and public canvases", async () => {
    m.results = [[]];
    expect(await canSeeCanvasBoard(c, "b1")).toBe(true);
    m.results = [
      [{ id: "p1", access: "public", ownerId: "u2", projectId: "x" }],
    ];
    expect(await canSeeCanvasBoard(c, "b1")).toBe(true);
  });

  it("hides a private page's canvas from everyone but who sees the page", async () => {
    const page = { id: "p1", access: "private", ownerId: "u2", projectId: "x" };
    m.results = [[page]];
    expect(await canSeeCanvasBoard(c, "b1")).toBe(false);
    m.results = [[page]];
    m.caller = { ...m.caller, userId: "u2" };
    expect(await canSeeCanvasBoard(c, "b1")).toBe(true);
  });

  it("leaves canvases out of lists, and private ones out of search", () => {
    expect(sqlOf(notPageCanvas())).toMatch(
      /not exists \(select 1 from "page" where "page"\."canvas_whiteboard_id" = "whiteboard"\."id"\)/,
    );
    expect(sqlOf(notPrivatePageCanvas())).toContain(
      `"page"."access" = 'private'`,
    );
  });

  it("hides the canvas of a page in the trash, even from its owner", async () => {
    m.caller = { ...m.caller, userId: "u2" };
    m.results = [
      [
        {
          id: "p1",
          access: "public",
          ownerId: "u2",
          projectId: "x",
          deletedAt: new Date(),
        },
      ],
    ];
    expect(await canSeeCanvasBoard(c, "b1")).toBe(false);
  });

  it("keeps only who can see a private canvas as recipients", async () => {
    const page = {
      id: "p1",
      access: "private",
      ownerId: "u2",
      projectId: "x",
      deletedAt: null,
    };
    m.results = [[page]];
    expect(await usersWhoCanSeeCanvas("b1", ["u1", "u2", "u3"])).toEqual([
      "u2",
    ]);
    // Ownerless private pages fail closed.
    m.results = [[{ ...page, ownerId: null }]];
    expect(await usersWhoCanSeeCanvas("b1", ["u1", "u2"])).toEqual([]);
    m.results = [[{ ...page, access: "public" }]];
    expect(await usersWhoCanSeeCanvas("b1", ["u1", "u1", "u2"])).toEqual([
      "u1",
      "u2",
    ]);
    m.results = [[]];
    expect(await usersWhoCanSeeCanvas("b1", ["u1"])).toEqual(["u1"]);
    m.results = [[{ ...page, access: "public", deletedAt: new Date() }]];
    expect(await usersWhoCanSeeCanvas("b1", ["u1"])).toEqual([]);
  });

  it("states canvas visibility as SQL for lists, exports and public links", () => {
    const member = new PgDialect().sqlToQuery(
      canvasVisibleSql({ userId: "u1" }),
    );
    expect(member.sql).toContain(`"page"."deleted_at" is not null`);
    expect(member.sql).toContain(`"page"."owner_id" is distinct from $1`);
    expect(member.params).toEqual(["u1"]);

    const manager = sqlOf(canvasVisibleSql({ userId: "u1", isManager: true }));
    expect(manager).toContain(`"page"."owner_id" is not null and`);

    // Without page:read no private canvas shows at all.
    expect(
      sqlOf(canvasVisibleSql({ userId: "u1", canReadPages: false })),
    ).toContain(`"page"."access" = 'private' and (true)`);

    expect(sqlOf(managerVisibleCanvas())).toContain(
      `"page"."access" = 'private' and "page"."owner_id" is not null`,
    );
    expect(sqlOf(publicCanvasVisible())).toContain(
      `"page"."deleted_at" is not null or "page"."access" = 'private'`,
    );
  });
});
