import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import { pageCollectionTable } from "../../apps/api/src/database/schema";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";
import {
  json,
  type PageScene,
  pageRow,
  pageScene,
  setPagesEnabled,
} from "./helpers/pages";

// A person's own page collections (a saved list of pages) and their daily
// journal: both are theirs alone, and neither shows a page they can't open.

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
    json: /^[[{]/.test(text) ? JSON.parse(text) : null,
  };
}

describe("page collections", () => {
  it("are made, listed, changed and deleted by the person they belong to", async () => {
    const all = `/page-collection/workspace/${s.workspaceId}`;
    const made = await send(s.viewer, "POST", all, {
      name: "  Runbooks ",
      rules: { createdByIds: [s.ben.id, s.ben.id], tagIds: [] },
    });
    expect(made.status, made.text).toBe(200);
    // Kept without spaces, repeats and empty rules.
    expect(made.json).toMatchObject({
      name: "Runbooks",
      ownerId: s.viewer.id,
      workspaceId: s.workspaceId,
      rules: { createdByIds: [s.ben.id] },
      includedPageIds: [],
      excludedPageIds: [],
    });
    const one = `/page-collection/${made.json.id}`;
    const names = async (user: User) =>
      (await send(user, "GET", all)).json.map(
        (row: { name: string }) => row.name,
      );
    expect(await names(s.viewer)).toEqual(["Runbooks"]);
    // Not even the owner of the workspace sees someone's own list.
    expect(await names(s.owner)).toEqual([]);

    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    expect([403, 404]).toContain((await send(stranger, "GET", all)).status);
    expect([403, 404]).toContain(
      (await send(stranger, "POST", all, { name: "Mine" })).status,
    );
    for (const user of [s.owner, stranger]) {
      expect((await send(user, "GET", `${one}/pages`)).status).toBe(404);
      expect((await send(user, "PATCH", one, { name: "Mine" })).status).toBe(
        404,
      );
      expect((await send(user, "DELETE", one)).status).toBe(404);
    }

    for (const body of [{}, { name: " " }, { rules: { owner: "x" } }]) {
      expect((await send(s.viewer, "PATCH", one, body)).status).toBe(400);
    }
    const changed = await send(s.viewer, "PATCH", one, {
      name: "Guides",
      rules: {},
    });
    expect(changed.json).toMatchObject({ name: "Guides", rules: {} });
    expect(await names(s.viewer)).toEqual(["Guides"]);

    expect((await send(s.viewer, "DELETE", one)).json).toEqual({
      id: made.json.id,
    });
    expect(await names(s.viewer)).toEqual([]);
    expect((await send(s.viewer, "DELETE", one)).status).toBe(404);
  });

  it("hold what the rules match and what was added by hand, if the person may open it", async () => {
    const guide = await s.create(s.ben, { title: "Guide" });
    const other = await s.create(s.ben, { title: "Other" });
    const added = await s.create(s.cara, { title: "Added" });
    const secret = await s.create(s.ben, {
      title: "Secret",
      access: "private",
    });
    const made = await send(
      s.cara,
      "POST",
      `/page-collection/workspace/${s.workspaceId}`,
      {
        name: "From Ben",
        rules: { createdByIds: [s.ben.id] },
        includedPageIds: [added.id, secret.id],
        excludedPageIds: [other.id],
      },
    );
    expect(made.status, made.text).toBe(200);
    const pages = async () => {
      const read = await send(
        s.cara,
        "GET",
        `/page-collection/${made.json.id}/pages`,
      );
      expect(read.status, read.text).toBe(200);
      expect(read.text).not.toContain("Secret");
      return Object.fromEntries(
        read.json.pages.map((page: { title: string; manual: boolean }) => [
          page.title,
          page.manual,
        ]),
      );
    };
    expect(await pages()).toEqual({ Guide: false, Added: true });

    await s.ok(s.ben, `/${guide.id}/archive`, { method: "POST" });
    expect(await pages()).toEqual({ Added: true });
    await setPagesEnabled(s.project.id, false);
    expect(await pages()).toEqual({});
  });

  it("stop at a hundred for one person", async () => {
    await db.insert(pageCollectionTable).values(
      Array.from({ length: 100 }, (_, index) => ({
        workspaceId: s.workspaceId,
        ownerId: s.ben.id,
        name: `List ${index}`,
        position: index,
      })),
    );
    const add = (user: User) =>
      send(user, "POST", `/page-collection/workspace/${s.workspaceId}`, {
        name: "One more",
      });
    expect((await add(s.ben)).status).toBe(409);
    expect((await add(s.cara)).status).toBe(200);
    expect(
      await db
        .select()
        .from(pageCollectionTable)
        .where(eq(pageCollectionTable.ownerId, s.ben.id)),
    ).toHaveLength(100);
  });
});

describe("the journal", () => {
  const open = (user: User, body: unknown, projectId = s.project.id) =>
    send(user, "POST", `/page-journal/project/${projectId}`, body);

  it("opens one private page a day for each person", async () => {
    const first = await open(s.ben, { date: "2026-03-02", title: "Monday" });
    expect(first.status, first.text).toBe(200);
    expect(first.json).toMatchObject({
      created: true,
      page: { title: "Monday", access: "private", ownerId: s.ben.id },
    });
    const id = first.json.page.id as string;
    expect(await pageRow(id)).toMatchObject({
      journalDate: "2026-03-02",
      projectId: s.project.id,
      parentId: null,
    });

    const again = await open(s.ben, { date: "2026-03-02", title: "Other" });
    expect(again.json).toMatchObject({
      created: false,
      page: { id, title: "Monday" },
    });
    const next = await open(s.ben, { date: "2026-03-03" });
    expect(next.json).toMatchObject({
      created: true,
      page: { title: "2026-03-03" },
    });
    // The same day is another page for another person, who can't open Ben's.
    const cara = await open(s.cara, { date: "2026-03-02" });
    expect(cara.json.created).toBe(true);
    expect(cara.json.page.id).not.toBe(id);
    expect((await s.call(s.cara, `/${id}`)).status).toBe(404);
  });

  it("refuses people who may not write pages, days that don't exist and Pages turned off", async () => {
    const day = { date: "2026-03-02" };
    expect((await open(s.viewer, day)).status).toBe(403);
    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    expect([403, 404]).toContain((await open(stranger, day)).status);
    expect((await open(s.ben, day, "nope")).status).toBe(404);
    for (const date of ["2026-02-30", "02.03.2026", ""]) {
      expect((await open(s.ben, { date })).status, date).toBe(400);
    }
    await setPagesEnabled(s.project.id, false);
    expect((await open(s.ben, day)).status).toBe(403);
    await setPagesEnabled(s.project.id, true);
    expect(await s.list(s.ben)).toEqual([]);
  });
});
