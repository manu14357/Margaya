import type { User } from "better-auth/types";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { wallboardTable } from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { clearScreenCache } from "../../apps/api/src/wallboard/screen";
import { createApiKey } from "./helpers/api-keys";
import { mockAnonymousSession, mockAuthenticatedSession } from "./helpers/auth";
import { json } from "./helpers/cycles";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Wallboards: managed by admins (wallboard:manage), shown on a wall screen
// through a token that reaches one wallboard's read-only screen and nothing
// else, re-checked on every request.

const DAY_MS = 86_400_000;

type Tile = { id: string; kind: string; value: number | null };
type Created = {
  wallboard: { id: string; tiles: Tile[]; link: { active: boolean } };
  token: string;
  path: string;
};

async function seed() {
  const { user: admin, workspace } = await createWorkspaceMember({
    role: "admin",
  });
  const member = await addWorkspaceMember(workspace.id, "member");
  const { project, columns } = await createProjectFixture({
    workspaceId: workspace.id,
    name: "Line 1",
    slug: "LN1",
  });
  const { project: other } = await createProjectFixture({
    workspaceId: workspace.id,
    name: "Other line",
    slug: "OTH",
  });
  let nextNumber = 900;
  const insertTask = async (
    projectId: string,
    title: string,
    values: Partial<typeof schema.taskTable.$inferInsert> = {},
  ) => {
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId,
        title,
        status: "to-do",
        number: nextNumber++,
        ...values,
      })
      .returning();
    if (!task) throw new Error("task not created");
    return task;
  };
  const late = await insertTask(project.id, "Zebra late", {
    dueDate: new Date(Date.now() - 3 * DAY_MS),
  });
  await insertTask(project.id, "Zebra done", {
    status: "done",
    dueDate: new Date(Date.now() - 3 * DAY_MS),
  });
  const otherTask = await insertTask(other.id, "Zebra other project");
  return { workspace, admin, member, project, other, columns, late, otherTask };
}

describe("wallboards", () => {
  const { app } = createApp();

  beforeEach(async () => {
    await resetTestDatabase();
    clearScreenCache();
  });

  const as = (user: User) => mockAuthenticatedSession(user);

  async function screen(path: string, init?: RequestInit) {
    mockAnonymousSession();
    return app.request(path, init);
  }

  async function create(
    user: User,
    projectId: string,
    body: Record<string, unknown>,
  ) {
    as(user);
    return app.request(
      `/api/wallboard/project/${projectId}`,
      json("POST", body),
    );
  }

  function boardBody(todoColumnId: string) {
    return {
      name: "Line 1 board",
      slides: [{ source: "board", dwellSeconds: 20 }],
      tiles: [
        {
          label: "Safety days",
          kind: "manual",
          value: 41,
          warnAt: 7,
          alertAt: 0,
        },
        { label: "To do", kind: "column", columnId: todoColumnId },
        { label: "Overdue", kind: "overdue", goodWhen: "below", alertAt: 1 },
      ],
    };
  }

  it("creates a wallboard and shows it on a screen without a session", async () => {
    const s = await seed();
    const response = await create(
      s.admin as User,
      s.project.id,
      boardBody(s.columns.todo.id),
    );
    expect(response.status).toBe(201);
    const created = (await response.json()) as Created;
    expect(created.token).toMatch(/^mgwb_/);
    expect(created.path).toBe(`/wallboard/${created.token}`);

    // The list never holds the token or its hash.
    as(s.admin as User);
    const list = await (
      await app.request(`/api/wallboard/project/${s.project.id}`)
    ).text();
    expect(list).not.toContain(created.token);
    expect(list).toContain(created.token.slice(0, 9));
    const [stored] = await db
      .select({ tokenHash: wallboardTable.tokenHash })
      .from(wallboardTable);
    expect(stored?.tokenHash).not.toContain(created.token);
    expect(list).not.toContain(stored?.tokenHash ?? "none");

    const summary = await screen(`/api/wallboard-screen/${created.token}`);
    expect(summary.status).toBe(200);
    expect(summary.headers.get("cache-control")).toBe("no-store");
    const body = (await summary.json()) as {
      name: string;
      slides: { index: number; layout: string }[];
      tiles: { label: string; value: number | null; status: string }[];
    };
    expect(body.name).toBe("Line 1 board");
    expect(body.slides).toEqual([
      expect.objectContaining({ index: 0, layout: "board", dwellSeconds: 20 }),
    ]);
    expect(body.tiles).toEqual([
      expect.objectContaining({
        label: "Safety days",
        value: 41,
        status: "good",
      }),
      expect.objectContaining({ label: "To do", value: 1 }),
      expect.objectContaining({ label: "Overdue", value: 1, status: "alert" }),
    ]);

    const slide = await screen(
      `/api/wallboard-screen/${created.token}/slides/0`,
    );
    expect(slide.status).toBe(200);
    const text = await slide.text();
    expect(text).toContain("Zebra late");
    // Only this project, and no task or person ids.
    expect(text).not.toContain("Zebra other project");
    expect(text).not.toContain(s.late.id);
    expect(text).not.toContain(s.admin.id);
  });

  it("gives the token no other API access", async () => {
    const s = await seed();
    const created = (await (
      await create(s.admin as User, s.project.id, boardBody(s.columns.todo.id))
    ).json()) as Created;
    mockAnonymousSession();
    const bearer = { headers: { Authorization: `Bearer ${created.token}` } };
    for (const path of [
      `/api/project?workspaceId=${s.workspace.id}`,
      `/api/task/${s.late.id}`,
      `/api/wallboard/project/${s.project.id}`,
      `/api/task/${s.otherTask.id}`,
    ]) {
      expect((await app.request(path, bearer)).status).toBe(401);
    }
    // The screen routes accept nothing but their own reads.
    expect([401, 404]).toContain(
      (
        await app.request(`/api/wallboard-screen/${created.token}`, {
          method: "POST",
        })
      ).status,
    );
    expect(
      (await screen(`/api/wallboard-screen/${created.token}/slides/3`)).status,
    ).toBe(404);
    expect(
      (await screen("/api/wallboard-screen/mgwb_not-a-real-token")).status,
    ).toBe(404);
    expect(
      (await screen(`/api/wallboard-screen/mgwb_${"A".repeat(43)}`)).status,
    ).toBe(404);
  });

  it("ends the link on revoke, rotate and delete", async () => {
    const s = await seed();
    const created = (await (
      await create(s.admin as User, s.project.id, boardBody(s.columns.todo.id))
    ).json()) as Created;
    const id = created.wallboard.id;
    const url = `/api/wallboard-screen/${created.token}`;
    expect((await screen(url)).status).toBe(200);

    as(s.admin as User);
    const rotated = (await (
      await app.request(`/api/wallboard/${id}/link`, { method: "POST" })
    ).json()) as Created;
    expect(rotated.token).not.toBe(created.token);
    expect((await screen(url)).status).toBe(404);
    const newUrl = `/api/wallboard-screen/${rotated.token}`;
    expect((await screen(newUrl)).status).toBe(200);

    as(s.admin as User);
    const revoked = await app.request(`/api/wallboard/${id}/link`, {
      method: "DELETE",
    });
    expect(revoked.status).toBe(200);
    expect(
      ((await revoked.json()) as { link: { active: boolean } }).link.active,
    ).toBe(false);
    expect((await screen(newUrl)).status).toBe(404);
    expect((await screen(`${newUrl}/slides/0`)).status).toBe(404);

    as(s.admin as User);
    const again = (await (
      await app.request(`/api/wallboard/${id}/link`, { method: "POST" })
    ).json()) as Created;
    const againUrl = `/api/wallboard-screen/${again.token}`;
    expect((await screen(againUrl)).status).toBe(200);
    as(s.admin as User);
    expect(
      (await app.request(`/api/wallboard/${id}`, { method: "DELETE" })).status,
    ).toBe(200);
    expect((await screen(againUrl)).status).toBe(404);
  });

  it("stops showing once the owner can't read the project", async () => {
    const s = await seed();
    const created = (await (
      await create(s.admin as User, s.project.id, boardBody(s.columns.todo.id))
    ).json()) as Created;
    const url = `/api/wallboard-screen/${created.token}`;
    expect((await screen(url)).status).toBe(200);

    // An archived project shows nothing.
    await db
      .update(schema.projectTable)
      .set({ archivedAt: new Date() })
      .where(eq(schema.projectTable.id, s.project.id));
    expect((await screen(url)).status).toBe(404);
    await db
      .update(schema.projectTable)
      .set({ archivedAt: null })
      .where(eq(schema.projectTable.id, s.project.id));
    expect((await screen(url)).status).toBe(200);

    // The owner leaves the workspace.
    await db
      .delete(schema.workspaceUserTable)
      .where(
        and(
          eq(schema.workspaceUserTable.workspaceId, s.workspace.id),
          eq(schema.workspaceUserTable.userId, s.admin.id),
        ),
      );
    expect((await screen(url)).status).toBe(404);
  });

  it("stops showing while the owner is banned", async () => {
    const s = await seed();
    const created = (await (
      await create(s.admin as User, s.project.id, boardBody(s.columns.todo.id))
    ).json()) as Created;
    const url = `/api/wallboard-screen/${created.token}`;
    expect((await screen(url)).status).toBe(200);

    const ban = (values: { banned: boolean; banExpires: Date | null }) =>
      db
        .update(schema.userTable)
        .set(values)
        .where(eq(schema.userTable.id, s.admin.id));
    await ban({ banned: true, banExpires: null });
    expect((await screen(url)).status).toBe(404);
    expect((await screen(`${url}/slides/0`)).status).toBe(404);
    await ban({ banned: true, banExpires: new Date(Date.now() + DAY_MS) });
    expect((await screen(url)).status).toBe(404);
    // A ban that has run out no longer counts.
    await ban({ banned: true, banExpires: new Date(Date.now() - 1000) });
    expect((await screen(url)).status).toBe(200);
  });

  it("hides a restricted project the owner isn't in", async () => {
    const s = await seed();
    // The screen reads as its owner; make that a member, who can't see a
    // restricted project they aren't in.
    const created = (await (
      await create(s.admin as User, s.project.id, boardBody(s.columns.todo.id))
    ).json()) as Created;
    await db
      .update(wallboardTable)
      .set({ ownerId: s.member.id })
      .where(eq(wallboardTable.id, created.wallboard.id));
    const url = `/api/wallboard-screen/${created.token}`;
    expect((await screen(url)).status).toBe(200);
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, s.project.id));
    expect((await screen(url)).status).toBe(404);
    expect((await screen(`${url}/slides/0`)).status).toBe(404);
  });

  it("keeps management to wallboard:manage and creation to sessions", async () => {
    const s = await seed();
    const created = (await (
      await create(s.admin as User, s.project.id, boardBody(s.columns.todo.id))
    ).json()) as Created;

    as(s.member as User);
    expect(
      (await app.request(`/api/wallboard/project/${s.project.id}`)).status,
    ).toBe(403);
    expect(
      (
        await create(
          s.member as User,
          s.project.id,
          boardBody(s.columns.todo.id),
        )
      ).status,
    ).toBe(403);
    as(s.member as User);
    expect(
      (
        await app.request(
          `/api/wallboard/${created.wallboard.id}`,
          json("PATCH", { name: "Mine now" }),
        )
      ).status,
    ).toBe(403);

    // A full API key of an admin still can't mint a screen link.
    const key = await createApiKey(s.admin);
    mockAnonymousSession();
    expect(
      (
        await app.request(`/api/wallboard/project/${s.project.id}`, {
          ...json("POST", boardBody(s.columns.todo.id)),
          headers: {
            ...key.headers,
            "Content-Type": "application/json",
          },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request(`/api/wallboard/${created.wallboard.id}/link`, {
          method: "POST",
          headers: key.headers,
        })
      ).status,
    ).toBe(403);

    // Someone from another workspace can't reach it.
    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    as(stranger as User);
    expect(
      [403, 404].includes(
        (
          await app.request(
            `/api/wallboard/${created.wallboard.id}`,
            json("PATCH", { name: "x" }),
          )
        ).status,
      ),
    ).toBe(true);
  });

  it("refuses private views and columns of other projects", async () => {
    const s = await seed();
    const [view] = await db
      .insert(schema.savedViewTable)
      .values({
        workspaceId: s.workspace.id,
        projectId: s.project.id,
        name: "Mine",
        access: "private",
        ownerId: s.admin.id,
      })
      .returning();
    const { columns: otherColumns } = await createProjectFixture({
      workspaceId: s.workspace.id,
      name: "Third",
      slug: "THR",
    });
    expect(
      (
        await create(s.admin as User, s.project.id, {
          name: "x",
          slides: [{ source: "view", viewId: view?.id }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await create(s.admin as User, s.project.id, {
          name: "x",
          tiles: [
            { label: "y", kind: "column", columnId: otherColumns.todo.id },
          ],
        })
      ).status,
    ).toBe(400);
    expect(
      (await create(s.admin as User, s.project.id, { name: "empty" })).status,
    ).toBe(400);

    // A shared view is fine and shows in its own layout.
    await db
      .update(schema.savedViewTable)
      .set({ access: "workspace", display: { layout: "spreadsheet" } })
      .where(eq(schema.savedViewTable.id, view?.id ?? ""));
    const created = (await (
      await create(s.admin as User, s.project.id, {
        name: "Views",
        slides: [{ source: "view", viewId: view?.id, dwellSeconds: 15 }],
      })
    ).json()) as Created;
    const summary = (await (
      await screen(`/api/wallboard-screen/${created.token}`)
    ).json()) as { slides: { name: string; layout: string }[] };
    expect(summary.slides).toEqual([
      expect.objectContaining({ name: "Mine", layout: "table" }),
    ]);
    // Made private again, the slide drops out.
    await db
      .update(schema.savedViewTable)
      .set({ access: "private" })
      .where(eq(schema.savedViewTable.id, view?.id ?? ""));
    clearScreenCache();
    expect(
      (await screen(`/api/wallboard-screen/${created.token}/slides/0`)).status,
    ).toBe(404);
  });

  it("lets a scoped API key push a manual tile's value", async () => {
    const s = await seed();
    const created = (await (
      await create(s.admin as User, s.project.id, boardBody(s.columns.todo.id))
    ).json()) as Created;
    const id = created.wallboard.id;
    const [manual, column] = created.wallboard.tiles;
    const push = (
      tileId: string,
      headers: Record<string, string>,
      value: unknown,
    ) =>
      app.request(`/api/wallboard/${id}/tiles/${tileId}/value`, {
        method: "PUT",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ value }),
      });

    const scoped = await createApiKey(s.admin, {
      "margaya:access": ["custom"],
      wallboard: ["manage", "push"],
    });
    mockAnonymousSession();
    const ok = await push(manual?.id ?? "", scoped.headers, 128);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as Tile).value).toBe(128);
    clearScreenCache();
    const summary = (await (
      await screen(`/api/wallboard-screen/${created.token}`)
    ).json()) as { tiles: { value: number | null }[] };
    expect(summary.tiles[0]?.value).toBe(128);

    // The same key finds the tile ids, as the docs tell scripts to.
    mockAnonymousSession();
    const listed = await app.request(`/api/wallboard/project/${s.project.id}`, {
      headers: scoped.headers,
    });
    expect(listed.status).toBe(200);
    expect(
      ((await listed.json()) as { tiles: { id: string }[] }[])[0]?.tiles[0]?.id,
    ).toBe(manual?.id);

    // A computed tile takes no value; an unknown tile reads as missing.
    mockAnonymousSession();
    expect((await push(column?.id ?? "", scoped.headers, 3)).status).toBe(409);
    expect((await push("nope", scoped.headers, 3)).status).toBe(404);
    expect((await push(manual?.id ?? "", scoped.headers, "x")).status).toBe(
      400,
    );

    // Keys without the Wallboards area, read-only keys and members can't.
    const tasksOnly = await createApiKey(s.admin, {
      "margaya:access": ["custom"],
      task: ["create", "read", "update", "delete", "assign"],
    });
    const readOnly = await createApiKey(s.admin, {
      "margaya:access": ["read"],
    });
    const memberKey = await createApiKey(s.member);
    for (const key of [tasksOnly, readOnly, memberKey]) {
      mockAnonymousSession();
      expect((await push(manual?.id ?? "", key.headers, 1)).status).toBe(403);
    }

    // The screen token is no credential for pushing.
    mockAnonymousSession();
    expect(
      (
        await push(
          manual?.id ?? "",
          {
            Authorization: `Bearer ${created.token}`,
          },
          1,
        )
      ).status,
    ).toBe(401);

    // A tile of another wallboard is not on this one.
    const second = (await (
      await create(s.admin as User, s.project.id, boardBody(s.columns.todo.id))
    ).json()) as Created;
    mockAnonymousSession();
    expect(
      (
        await app.request(
          `/api/wallboard/${id}/tiles/${second.wallboard.tiles[0]?.id}/value`,
          {
            method: "PUT",
            headers: { ...scoped.headers, "Content-Type": "application/json" },
            body: JSON.stringify({ value: 1 }),
          },
        )
      ).status,
    ).toBe(404);
  });

  it("keeps tile values and replaces the tile list on update", async () => {
    const s = await seed();
    const created = (await (
      await create(s.admin as User, s.project.id, boardBody(s.columns.todo.id))
    ).json()) as Created;
    const [manual] = created.wallboard.tiles;
    as(s.admin as User);
    const response = await app.request(
      `/api/wallboard/${created.wallboard.id}`,
      json("PATCH", {
        name: "Renamed",
        tiles: [
          { id: manual?.id, label: "Safety days", kind: "manual" },
          { label: "Blocked", kind: "label", labelName: "blocked" },
        ],
      }),
    );
    expect(response.status).toBe(200);
    const updated = (await response.json()) as {
      name: string;
      tiles: Tile[];
      owner: { id: string };
    };
    expect(updated.name).toBe("Renamed");
    expect(updated.tiles.map((tile) => tile.kind)).toEqual(["manual", "label"]);
    expect(updated.tiles[0]?.value).toBe(41);
    expect(updated.owner.id).toBe(s.admin.id);
    expect(
      (
        await app.request(
          `/api/wallboard/${created.wallboard.id}`,
          json("PATCH", {
            tiles: [{ id: "unknown", label: "x", kind: "manual" }],
          }),
        )
      ).status,
    ).toBe(400);
  });
});
