import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import { pageViewPreferenceTable } from "../../apps/api/src/database/schema";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";
import { json, type PageScene, pageRow, pageScene } from "./helpers/pages";

// Tagging a page with the workspace's tags, and how each person last viewed a
// page (as the page or as its canvas).

type User = PageScene["ben"];

let s: PageScene;

beforeEach(async () => {
  await resetTestDatabase();
  s = await pageScene();
});

async function send(user: User, method: string, path: string, body?: unknown) {
  // `call` puts /api/page in front; these routes are its neighbours.
  mockAuthenticatedSession(user);
  const response = await s.app.request(
    `/api${path}`,
    body === undefined ? { method } : json(method, body),
  );
  const text = await response.text();
  return {
    status: response.status,
    text,
    json: text.startsWith("{") ? JSON.parse(text) : null,
  };
}

const newTag = async (user: User, workspaceId: string, name: string) => {
  const made = await send(user, "POST", `/page-tag/workspace/${workspaceId}`, {
    name,
    color: "green",
  });
  expect(made.status, made.text).toBe(200);
  return made.json.id as string;
};

const tagsOf = async (pageId: string) => (await pageRow(pageId))?.tagIds;

describe("tags on a page", () => {
  it("puts one on and takes it off, once each", async () => {
    const page = await s.create(s.ben, { title: "Runbook" });
    const ops = await newTag(s.ben, s.workspaceId, "Ops");
    const old = await newTag(s.ben, s.workspaceId, "Old");
    const put = (user: User, tagId: string) =>
      send(user, "PUT", `/page-tag/page/${page.id}/${tagId}`);
    const remove = (user: User, tagId: string) =>
      send(user, "DELETE", `/page-tag/page/${page.id}/${tagId}`);

    expect((await put(s.ben, ops)).json).toEqual({
      pageId: page.id,
      tagIds: [ops],
    });
    await put(s.ben, ops);
    await put(s.cara, old);
    expect(await tagsOf(page.id)).toEqual([ops, old]);

    // Reading a page isn't enough, and a tag must be this workspace's.
    expect((await put(s.viewer, ops)).status).toBe(403);
    expect((await remove(s.viewer, ops)).status).toBe(403);
    const { user: outsider, workspace } = await createWorkspaceMember({
      role: "owner",
    });
    const foreign = await newTag(outsider, workspace.id, "Theirs");
    expect((await put(s.ben, foreign)).status).toBe(404);
    expect((await put(outsider, foreign)).status).toBe(404);
    expect((await remove(outsider, ops)).status).toBe(404);
    expect(await tagsOf(page.id)).toEqual([ops, old]);

    expect((await remove(s.ben, ops)).json.tagIds).toEqual([old]);
    expect((await remove(s.ben, ops)).json.tagIds).toEqual([old]);
    expect(await tagsOf(page.id)).toEqual([old]);

    await s.ok(s.ben, `/${page.id}/lock`, { method: "POST" });
    expect((await put(s.ben, ops)).status).toBe(409);
    expect((await remove(s.ben, old)).status).toBe(409);
    expect(await tagsOf(page.id)).toEqual([old]);
  });

  it("stops at 20 tags", async () => {
    const page = await s.create(s.ben);
    const statuses: number[] = [];
    for (let index = 0; index < 21; index++) {
      const tagId = await newTag(s.ben, s.workspaceId, `Tag ${index}`);
      const put = await send(
        s.ben,
        "PUT",
        `/page-tag/page/${page.id}/${tagId}`,
      );
      statuses.push(put.status);
    }
    expect(statuses.slice(0, 20).every((status) => status === 200)).toBe(true);
    expect(statuses[20]).toBe(409);
    expect(await tagsOf(page.id)).toHaveLength(20);
  });
});

describe("how a page is viewed", () => {
  it("is kept per person, and only for a page they can see", async () => {
    const page = await s.create(s.ben);
    const secret = await s.create(s.ben, { access: "private" });
    const set = (user: User, pageId: string, body: unknown) =>
      send(user, "PUT", `/page-canvas/${pageId}/mode`, body);
    const mode = async (user: User) =>
      (await send(user, "GET", `/page-canvas/${page.id}`)).json.mode;

    // A viewer's own choice needs no right to change the page.
    expect((await set(s.viewer, page.id, { mode: "canvas" })).json).toEqual({
      mode: "canvas",
    });
    expect(await mode(s.viewer)).toBe("canvas");
    expect(await mode(s.ben)).toBe("page");
    await set(s.viewer, page.id, { mode: "page" });
    expect(await mode(s.viewer)).toBe("page");
    expect(
      await db
        .select()
        .from(pageViewPreferenceTable)
        .where(eq(pageViewPreferenceTable.pageId, page.id)),
    ).toHaveLength(1);

    const { user: outsider } = await createWorkspaceMember({ role: "owner" });
    expect((await set(outsider, page.id, { mode: "canvas" })).status).toBe(404);
    expect((await set(s.admin, secret.id, { mode: "canvas" })).status).toBe(
      404,
    );
    expect((await set(s.ben, page.id, { mode: "wall" })).status).toBe(400);
    expect(await db.select().from(pageViewPreferenceTable)).toHaveLength(1);
  });
});
