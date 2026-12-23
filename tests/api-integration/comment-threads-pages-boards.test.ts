import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  commentThreadTable,
  threadCommentReactionTable,
  threadCommentTable,
} from "../../apps/api/src/database/schema";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";
import {
  json,
  type WhiteboardScene,
  whiteboardScene,
} from "./helpers/whiteboards";

// Comment threads on pages and on whiteboards: start, answer, react, resolve,
// reopen and delete, who may do each, and what an archived target still takes.

type User = WhiteboardScene["ben"];
type Thread = {
  id: string;
  pageId: string | null;
  whiteboardId: string | null;
  anchorKind: string;
  anchor: Record<string, unknown> | null;
  quote: string | null;
  resolvedAt: string | null;
  resolvedBy: { id: string } | null;
  canDelete: boolean;
  comments: Array<{
    id: string;
    content: string;
    userId: string;
    canEdit: boolean;
    canDelete: boolean;
    reactions: Array<{ emoji: string; count: number; reacted: boolean }>;
  }>;
};
type Listed = { canComment: boolean; threads: Thread[] };

let s: WhiteboardScene;
let outsider: User;

beforeEach(async () => {
  await resetTestDatabase();
  s = await whiteboardScene();
  outsider = (await createWorkspaceMember({ role: "owner" })).user;
});

const createPage = (user: User, body: Record<string, unknown> = {}) =>
  s.ok<{ id: string }>(
    user,
    `/page/project/${s.project.id}`,
    json("POST", { title: "Plan", ...body }),
  );

const status = async (user: User, path: string, init?: RequestInit) =>
  (await s.call(user, path, init)).status;

const POST = (body: unknown) => json("POST", body);
const PATCH = (body: unknown) => json("PATCH", body);
const DELETE = { method: "DELETE" };

const threadRow = async (id: string) =>
  (
    await db
      .select()
      .from(commentThreadTable)
      .where(eq(commentThreadTable.id, id))
  )[0];

describe("comment threads on a page", () => {
  it("starts on selected text, is resolved, reopened and deleted", async () => {
    const page = await createPage(s.ben);
    const threads = `/page/${page.id}/threads`;
    const anchor = { kind: "text", start: "AAEC", end: "AAED", quote: "Q3" };
    const made = await s.ok<Thread>(
      s.ben,
      threads,
      POST({ content: "  Is this right?  ", anchor }),
    );
    expect(made).toMatchObject({
      pageId: page.id,
      whiteboardId: null,
      anchorKind: "text",
      anchor: { start: "AAEC", end: "AAED" },
      quote: "Q3",
      resolvedAt: null,
      canDelete: true,
      comments: [{ content: "Is this right?", userId: s.ben.id }],
    });
    // Whoever comments watches the page from then on.
    const watching = await db
      .select()
      .from(schema.pageSubscriberTable)
      .where(eq(schema.pageSubscriberTable.pageId, page.id));
    expect(watching.map((row) => row.userId)).toContain(s.ben.id);

    const one = `/page/${page.id}/threads/${made.id}`;
    const answered = await s.ok<Thread>(
      s.cara,
      `/page/${page.id}/threads/${made.id}/comments`,
      POST({ content: "Yes" }),
    );
    expect(answered.comments.map((comment) => comment.content)).toEqual([
      "Is this right?",
      "Yes",
    ]);
    const resolved = await s.ok<Thread>(s.cara, one, PATCH({ resolved: true }));
    expect(resolved.resolvedBy?.id).toBe(s.cara.id);
    expect((await threadRow(made.id))?.resolvedById).toBe(s.cara.id);
    await s.ok(s.ben, one, PATCH({ resolved: false }));
    expect(await threadRow(made.id)).toMatchObject({
      resolvedAt: null,
      resolvedById: null,
    });
    // An answer opens a resolved thread again.
    await s.ok(s.ben, one, PATCH({ resolved: true }));
    await s.ok(
      s.cara,
      `/page/${page.id}/threads/${made.id}/comments`,
      POST({ content: "Wait" }),
    );
    expect((await threadRow(made.id))?.resolvedAt).toBeNull();

    // Read by a viewer, who may write nothing.
    const read = await s.ok<Listed>(s.viewer, threads);
    expect(read.canComment).toBe(false);
    expect(read.threads).toMatchObject([{ id: made.id, canDelete: false }]);
    expect(await status(s.viewer, threads, POST({ content: "No" }))).toBe(403);
    expect(await status(s.viewer, one, PATCH({ resolved: true }))).toBe(403);
    expect(await status(s.viewer, one, DELETE)).toBe(403);
    // Neither the other people in the thread; only who began it, or an admin.
    expect(await status(s.cara, one, DELETE)).toBe(403);
    expect(await s.ok(s.ben, one, DELETE)).toEqual({ id: made.id });
    expect(await threadRow(made.id)).toBeUndefined();
    expect(await db.select().from(threadCommentTable)).toEqual([]);
    expect((await s.ok<Listed>(s.ben, threads)).threads).toEqual([]);
    expect(await status(s.ben, one, DELETE)).toBe(404);

    const second = await s.ok<Thread>(s.ben, threads, POST({ content: "x" }));
    expect(second.anchorKind).toBe("page");
    await s.ok(s.admin, `/page/${page.id}/threads/${second.id}`, DELETE);
    expect(await threadRow(second.id)).toBeUndefined();
  });

  it("refuses what doesn't fit, other pages' threads and pages out of sight", async () => {
    const page = await createPage(s.ben);
    const threads = `/page/${page.id}/threads`;
    for (const body of [
      { content: "  " },
      { content: "x".repeat(20_001) },
      { content: "x", anchor: { kind: "text", start: "AAEC" } },
      // A board's anchor.
      { content: "x", anchor: { kind: "point", x: 1, y: 1 } },
    ]) {
      expect(
        await status(s.ben, threads, POST(body)),
        JSON.stringify(body).slice(0, 80),
      ).toBe(400);
    }
    const made = await s.ok<Thread>(s.ben, threads, POST({ content: "Here" }));
    const other = await createPage(s.ben, { title: "Other" });
    const elsewhere = `/page/${other.id}/threads/${made.id}`;
    expect(await status(s.ben, elsewhere, PATCH({ resolved: true }))).toBe(404);
    expect(await status(s.ben, elsewhere, DELETE)).toBe(404);

    const secret = await createPage(s.ben, { access: "private" });
    for (const [user, id] of [
      [outsider, page.id],
      [s.admin, secret.id],
    ] as const) {
      expect(await status(user, `/page/${id}/threads`)).toBe(404);
      expect(
        await status(user, `/page/${id}/threads`, POST({ content: "x" })),
      ).toBe(404);
    }
    expect(await status(outsider, `${threads}/${made.id}`, DELETE)).toBe(404);
    expect(await threadRow(made.id)).toBeDefined();

    await s.ok(s.ben, `/page/${page.id}/archive`, { method: "POST" });
    expect(await status(s.ben, threads, POST({ content: "x" }))).toBe(409);
    expect(
      await status(s.ben, `${threads}/${made.id}`, PATCH({ resolved: true })),
    ).toBe(409);
    expect(await s.ok<Listed>(s.ben, threads)).toMatchObject({
      canComment: false,
      threads: [{ id: made.id }],
    });
  });
});

describe("comment threads on a whiteboard", () => {
  it("starts at a point, tells its people, and is resolved and deleted", async () => {
    const board = await s.create(s.ben, { title: "Flow" });
    const threads = `/whiteboard/${board.id}/threads`;
    const made = await s.ok<Thread>(
      s.cara,
      threads,
      POST({
        content: "Move this",
        anchor: { kind: "point", x: 12.5, y: -40 },
      }),
    );
    expect(made).toMatchObject({
      pageId: null,
      whiteboardId: board.id,
      anchorKind: "point",
      anchor: { x: 12.5, y: -40 },
    });
    // The board's maker hears of it.
    await vi.waitFor(async () => {
      const told = await db
        .select()
        .from(schema.notificationTable)
        .where(
          and(
            eq(schema.notificationTable.userId, s.ben.id),
            eq(schema.notificationTable.type, "whiteboard_comment"),
          ),
        );
      expect(told).toHaveLength(1);
      expect(told[0]?.eventData).toMatchObject({ threadId: made.id });
    });

    const one = `/whiteboard/${board.id}/threads/${made.id}`;
    const resolved = await s.ok<Thread>(s.ben, one, PATCH({ resolved: true }));
    expect(resolved.resolvedBy?.id).toBe(s.ben.id);
    await s.ok(s.ben, one, PATCH({ resolved: false }));
    expect((await threadRow(made.id))?.resolvedAt).toBeNull();

    const read = await s.ok<Listed>(s.viewer, threads);
    expect(read).toMatchObject({
      canComment: false,
      threads: [{ id: made.id, comments: [{ content: "Move this" }] }],
    });
    expect(await status(s.viewer, threads, POST({ content: "No" }))).toBe(403);
    expect(await status(s.viewer, one, PATCH({ resolved: true }))).toBe(403);
    expect(await status(s.viewer, one, DELETE)).toBe(403);
    expect(await status(s.ben, one, DELETE)).toBe(403);
    for (const [path, init] of [
      [threads, undefined],
      [threads, POST({ content: "x" })],
      [one, PATCH({ resolved: true })],
      [one, DELETE],
    ] as const) {
      expect(await status(outsider, path, init)).toBe(404);
    }
    // A page's anchor, and another board's thread.
    expect(
      await status(
        s.ben,
        threads,
        POST({ content: "x", anchor: { kind: "block", start: "AAEC" } }),
      ),
    ).toBe(400);
    const other = await s.create(s.ben, { title: "Other" });
    expect(
      await status(
        s.cara,
        `/whiteboard/${other.id}/threads/${made.id}`,
        DELETE,
      ),
    ).toBe(404);

    await s.ok(s.ben, `/whiteboard/${board.id}/archive`, { method: "POST" });
    expect(await status(s.ben, threads, POST({ content: "x" }))).toBe(409);
    // Whoever began a thread can still take it off.
    expect(await s.ok(s.cara, one, DELETE)).toEqual({ id: made.id });
    expect(await threadRow(made.id)).toBeUndefined();
  });

  it("counts each person's reaction once and takes back only their own", async () => {
    const board = await s.create(s.ben);
    const made = await s.ok<Thread>(
      s.ben,
      `/whiteboard/${board.id}/threads`,
      POST({ content: "Ship it" }),
    );
    const comment = made.comments[0]?.id ?? "";
    const heart = `/whiteboard/${board.id}/threads/${made.id}/comments/${comment}/reactions/heart`;
    const PUT = { method: "PUT" };
    await s.ok(s.ben, heart, PUT);
    await s.ok(s.ben, heart, PUT);
    const both = await s.ok<Thread>(s.cara, heart, PUT);
    expect(both.comments[0]?.reactions).toMatchObject([
      { emoji: "heart", count: 2, reacted: true },
    ]);
    const left = await s.ok<Thread>(s.ben, heart, DELETE);
    expect(left.comments[0]?.reactions).toMatchObject([
      { emoji: "heart", count: 1, reacted: false },
    ]);
    const stored = await db.select().from(threadCommentReactionTable);
    expect(stored.map((row) => row.userId)).toEqual([s.cara.id]);

    expect(await status(s.viewer, heart, PUT)).toBe(403);
    expect(await status(outsider, heart, PUT)).toBe(404);
    expect(await status(outsider, heart, DELETE)).toBe(404);
    expect(await status(s.ben, heart.replace("heart", "sparkles"), PUT)).toBe(
      400,
    );
    expect(await status(s.ben, heart.replace(comment, "nope"), PUT)).toBe(404);

    // After the archive a reaction can only be taken back.
    await s.ok(s.ben, `/whiteboard/${board.id}/archive`, { method: "POST" });
    expect(await status(s.ben, heart, PUT)).toBe(409);
    await s.ok(s.cara, heart, DELETE);
    expect(await db.select().from(threadCommentReactionTable)).toEqual([]);
  });
});
