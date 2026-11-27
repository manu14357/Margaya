import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { resolveWhiteboards } from "../../apps/api/src/entity-reference/resolvers/whiteboard";
import { subscribeToEvent } from "../../apps/api/src/events";
import createNotification from "../../apps/api/src/notification/controllers/create-notification";
import { canReceiveResourceNotification } from "../../apps/api/src/notification/resource-access";
import { resetTestDatabase } from "./helpers/database";
import {
  allowPublicPages,
  boardRow,
  json,
  type WhiteboardScene,
  whiteboardScene,
} from "./helpers/whiteboards";

// A page's canvas (page-canvas/) is as private as its page: a private
// page's canvas is invisible to everyone but the page's owner (admins
// included), wherever boards show up.

type User = WhiteboardScene["admin"];

const purged: Record<string, unknown>[] = [];
subscribeToEvent<Record<string, unknown>>("whiteboard.purged", async (data) => {
  purged.push(data);
});

let s: WhiteboardScene;

beforeEach(async () => {
  await resetTestDatabase();
  purged.length = 0;
  s = await whiteboardScene();
});

async function createPage(user: User, access: "public" | "private") {
  return s.ok<{ id: string }>(
    user,
    `/page/project/${s.project.id}`,
    json("POST", { title: "Salary plan", access }),
  );
}

/** A page of `user` with its canvas, opened through the API. */
async function pageWithCanvas(user: User, access: "public" | "private") {
  const page = await createPage(user, access);
  const canvas = await s.ok<{ whiteboardId: string; created: boolean }>(
    user,
    `/page-canvas/${page.id}`,
    { method: "POST" },
  );
  expect(canvas.created).toBe(true);
  return { pageId: page.id, boardId: canvas.whiteboardId };
}

async function favorite(user: User, boardId: string) {
  await db.insert(schema.favoriteTable).values({
    userId: user.id,
    workspaceId: s.workspaceId,
    projectId: s.project.id,
    entityType: "whiteboard",
    entityId: boardId,
  });
}

async function favoritesOf(user: User, boardId: string) {
  return db
    .select({ id: schema.favoriteTable.id })
    .from(schema.favoriteTable)
    .where(
      and(
        eq(schema.favoriteTable.userId, user.id),
        eq(schema.favoriteTable.entityId, boardId),
      ),
    );
}

describe("a private page's canvas", () => {
  it("never reaches notifications or favorites of people who can't see the page", async () => {
    const { boardId } = await pageWithCanvas(s.ben, "private");

    expect((await s.call(s.admin, `/whiteboard/${boardId}`)).status).toBe(404);
    expect((await s.call(s.ben, `/whiteboard/${boardId}`)).status).toBe(200);

    expect(
      await canReceiveResourceNotification(s.admin.id, boardId, "whiteboard"),
    ).toBe(false);
    expect(
      await canReceiveResourceNotification(s.owner.id, boardId, "whiteboard"),
    ).toBe(false);
    expect(
      await canReceiveResourceNotification(s.ben.id, boardId, "whiteboard"),
    ).toBe(true);

    await createNotification({
      userId: s.admin.id,
      type: "whiteboard_comment",
      resourceType: "whiteboard",
      resourceId: boardId,
      actorId: s.ben.id,
      eventData: { whiteboardTitle: "Salary plan", commentPreview: "Secret" },
    });
    const rows = await db
      .select({ id: schema.notificationTable.id })
      .from(schema.notificationTable)
      .where(eq(schema.notificationTable.userId, s.admin.id));
    expect(rows).toEqual([]);

    const forAdmin = await resolveWhiteboards(
      { workspaceId: s.workspaceId, userId: s.admin.id },
      [boardId],
    );
    expect(forAdmin.size).toBe(0);
    const forOwner = await resolveWhiteboards(
      { workspaceId: s.workspaceId, userId: s.ben.id },
      [boardId],
    );
    expect(forOwner.get(boardId)?.name).toBe("Salary plan");
  });

  it("fails closed for notifications of an ownerless private page's canvas", async () => {
    const { pageId, boardId } = await pageWithCanvas(s.ben, "private");
    await db
      .update(schema.pageTable)
      .set({ ownerId: null })
      .where(eq(schema.pageTable.id, pageId));
    for (const user of [s.owner, s.admin, s.ben]) {
      expect(
        await canReceiveResourceNotification(user.id, boardId, "whiteboard"),
      ).toBe(false);
    }
  });

  it("loses its public link, others' favorites and publishing when the page turns private", async () => {
    await allowPublicPages(s.workspaceId, true);
    const { pageId, boardId } = await pageWithCanvas(s.admin, "public");
    const { publicToken } = await s.ok<{ publicToken: string }>(
      s.admin,
      `/whiteboard/${boardId}/publication`,
      { method: "POST" },
    );
    expect(
      (await s.app.request(`/api/public-whiteboard/${publicToken}`)).status,
    ).toBe(200);
    await favorite(s.ben, boardId);
    await favorite(s.admin, boardId);

    await s.ok(
      s.admin,
      `/page/${pageId}/access`,
      json("PUT", { access: "private" }),
    );

    const board = await boardRow(boardId);
    expect(board).toMatchObject({
      publicToken: null,
      publishedAt: null,
      publishedById: null,
    });
    expect(
      (await s.app.request(`/api/public-whiteboard/${publicToken}`)).status,
    ).toBe(404);
    expect(await favoritesOf(s.ben, boardId)).toEqual([]);
    expect(await favoritesOf(s.admin, boardId)).toHaveLength(1);

    const refused = await s.call(
      s.admin,
      `/whiteboard/${boardId}/publication`,
      {
        method: "POST",
      },
    );
    expect(refused.status).toBe(409);
    expect((await boardRow(boardId))?.publicToken).toBeNull();

    // A token left on the board (older data) still answers 404.
    await db
      .update(schema.whiteboardTable)
      .set({ publicToken: publicToken, publishedAt: new Date() })
      .where(eq(schema.whiteboardTable.id, boardId));
    expect(
      (await s.app.request(`/api/public-whiteboard/${publicToken}`)).status,
    ).toBe(404);
  });

  it("stays out of other people's board trash", async () => {
    const { boardId } = await pageWithCanvas(s.ben, "private");
    await db
      .update(schema.whiteboardTable)
      .set({ deletedAt: new Date(), deletedById: s.ben.id })
      .where(eq(schema.whiteboardTable.id, boardId));

    const ids = async (user: User) =>
      (
        await s.ok<{ items: { id: string }[] }>(
          user,
          `/trash/project/${s.project.id}/whiteboards`,
        )
      ).items.map((item) => item.id);
    expect(await ids(s.owner)).not.toContain(boardId);
    expect(await ids(s.ben)).toContain(boardId);
    expect(
      (
        await s.call(s.owner, `/trash/whiteboard/${boardId}/restore`, {
          method: "POST",
        })
      ).status,
    ).toBe(404);
  });

  it("goes with its page when the page is deleted for good, without its title", async () => {
    const { pageId, boardId } = await pageWithCanvas(s.ben, "private");
    await s.ok(s.ben, `/page/${pageId}/archive`, { method: "POST" });
    await s.ok(s.ben, `/page/${pageId}`, { method: "DELETE" });
    // A trashed page's canvas is hidden, even from its owner.
    expect((await s.call(s.ben, `/whiteboard/${boardId}`)).status).toBe(404);

    await s.ok(s.ben, `/trash/page/${pageId}`, { method: "DELETE" });

    expect(await boardRow(boardId)).toBeUndefined();
    const event = purged.find((data) => data.whiteboardId === boardId);
    expect(event).toMatchObject({ privateCanvas: true });
    expect(event).not.toHaveProperty("title");
  });
});
