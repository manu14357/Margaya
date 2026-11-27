import { beforeEach, describe, expect, it } from "vitest";
import { subscribeToEvent } from "../../apps/api/src/events";
import { resetTestDatabase } from "./helpers/database";
import { pageRow } from "./helpers/pages";
import {
  allowPublicPages,
  boardRow,
  json,
  type WhiteboardScene,
  whiteboardScene,
} from "./helpers/whiteboards";

// Moving a page under a private parent makes its subtree private, which
// revokes the public links of the pages (and their canvases) that turned
// private, as making a page private does. Moving it back out doesn't
// bring the links back.

type User = WhiteboardScene["admin"];
type Publication = { published: boolean; token: string | null };

const events: { name: string; data: Record<string, unknown> }[] = [];
for (const name of ["page.access_changed", "whiteboard.updated"]) {
  subscribeToEvent<Record<string, unknown>>(name, async (data) => {
    events.push({ name, data });
  });
}

let s: WhiteboardScene;

beforeEach(async () => {
  await resetTestDatabase();
  events.length = 0;
  s = await whiteboardScene();
  await allowPublicPages(s.workspaceId, true);
});

async function createPage(
  user: User,
  body: { title: string; access?: "public" | "private"; parentId?: string },
) {
  return s.ok<{ id: string; access: string }>(
    user,
    `/page/project/${s.project.id}`,
    json("POST", body),
  );
}

async function publish(user: User, pageId: string) {
  const body = await s.ok<Publication>(user, `/page/${pageId}/publish`, {
    method: "POST",
  });
  expect(body.token).toBeTruthy();
  return body.token as string;
}

const readPage = (token: string) => s.app.request(`/api/public-page/${token}`);
const readBoard = (token: string) =>
  s.app.request(`/api/public-whiteboard/${token}`);

function move(user: User, pageId: string, parentId: string | null) {
  return s.ok<{ id: string; access: string; parentId: string | null }>(
    user,
    `/page/${pageId}/position`,
    json("PUT", { parentId }),
  );
}

describe("moving a page in the tree and its public links", () => {
  it("revokes the page's link under a private parent, and moving out doesn't bring it back", async () => {
    const vault = await createPage(s.admin, {
      title: "Vault",
      access: "private",
    });
    const plan = await createPage(s.admin, { title: "Plan" });
    const token = await publish(s.admin, plan.id);
    expect((await readPage(token)).status).toBe(200);

    const moved = await move(s.admin, plan.id, vault.id);
    expect(moved.access).toBe("private");
    expect((await readPage(token)).status).toBe(404);
    expect(await pageRow(plan.id)).toMatchObject({
      access: "private",
      publicToken: null,
      publishedAt: null,
      publishedById: null,
    });
    expect(
      await s.ok<Publication>(s.admin, `/page/${plan.id}/publication`),
    ).toMatchObject({ published: false, token: null });
    const changed = events.filter((e) => e.name === "page.access_changed");
    expect(changed).toHaveLength(1);
    expect(changed[0]?.data).toMatchObject({
      access: "private",
      affectedPageIds: [plan.id],
    });

    // Back out and public again: the old link stays dead.
    await move(s.admin, plan.id, null);
    expect((await pageRow(plan.id))?.publicToken).toBeNull();
    await s.ok(
      s.admin,
      `/page/${plan.id}/access`,
      json("PUT", { access: "public" }),
    );
    expect((await readPage(token)).status).toBe(404);
    expect(
      await s.ok<Publication>(s.admin, `/page/${plan.id}/publication`),
    ).toMatchObject({ published: false });
    // A new publish issues a new link.
    const again = await publish(s.admin, plan.id);
    expect(again).not.toBe(token);
    expect((await readPage(again)).status).toBe(200);
  });

  it("revokes the links of descendants that turn private with it", async () => {
    const vault = await createPage(s.admin, {
      title: "Vault",
      access: "private",
    });
    const plan = await createPage(s.admin, { title: "Plan" });
    const child = await createPage(s.admin, {
      title: "Child",
      parentId: plan.id,
    });
    const grandchild = await createPage(s.admin, {
      title: "Grandchild",
      parentId: child.id,
    });
    const tokens = [
      await publish(s.admin, plan.id),
      await publish(s.admin, child.id),
      await publish(s.admin, grandchild.id),
    ];

    await move(s.admin, plan.id, vault.id);

    for (const token of tokens) {
      expect((await readPage(token)).status).toBe(404);
    }
    for (const id of [plan.id, child.id, grandchild.id]) {
      expect(await pageRow(id)).toMatchObject({
        access: "private",
        publicToken: null,
        publishedAt: null,
      });
    }
  });

  it("revokes a published canvas of a page that turns private, and tells open boards", async () => {
    const vault = await createPage(s.admin, {
      title: "Vault",
      access: "private",
    });
    const plan = await createPage(s.admin, { title: "Plan" });
    const child = await createPage(s.admin, {
      title: "Child",
      parentId: plan.id,
    });
    const { whiteboardId } = await s.ok<{ whiteboardId: string }>(
      s.admin,
      `/page-canvas/${child.id}`,
      { method: "POST" },
    );
    const { publicToken } = await s.ok<{ publicToken: string }>(
      s.admin,
      `/whiteboard/${whiteboardId}/publication`,
      { method: "POST" },
    );
    expect((await readBoard(publicToken)).status).toBe(200);
    events.length = 0;

    await move(s.admin, plan.id, vault.id);

    expect((await readBoard(publicToken)).status).toBe(404);
    expect(await boardRow(whiteboardId)).toMatchObject({
      publicToken: null,
      publishedAt: null,
      publishedById: null,
    });
    expect(
      events.some(
        (e) =>
          e.name === "whiteboard.updated" &&
          e.data.whiteboardId === whiteboardId &&
          e.data.change === "unpublished",
      ),
    ).toBe(true);
  });

  it("keeps the links when the new parent is public", async () => {
    const folder = await createPage(s.admin, { title: "Folder" });
    const plan = await createPage(s.admin, { title: "Plan" });
    const child = await createPage(s.admin, {
      title: "Child",
      parentId: plan.id,
    });
    const planToken = await publish(s.admin, plan.id);
    const childToken = await publish(s.admin, child.id);

    const moved = await move(s.admin, plan.id, folder.id);
    expect(moved.access).toBe("public");
    expect((await readPage(planToken)).status).toBe(200);
    expect((await readPage(childToken)).status).toBe(200);
    expect((await pageRow(plan.id))?.publicToken).toBe(planToken);
    expect((await pageRow(child.id))?.publicToken).toBe(childToken);
    expect(events.filter((e) => e.name === "page.access_changed")).toEqual([]);
  });
});
