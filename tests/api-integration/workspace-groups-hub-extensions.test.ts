import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  workspaceAppTable,
  workspaceExtensionTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { verifyExtensionToken } from "../../apps/api/src/workspace-extension/token";
import { createApiKey } from "./helpers/api-keys";
import { auditRows } from "./helpers/audit-log";
import { mockAnonymousSession, mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Workspace groups, the Get started checklist and extensions:
// who may read and change each, reverse states, hidden projects and the
// extension context token.

type User = typeof schema.userTable.$inferSelect;
type Group = { id: string; name: string; memberIds: string[] };
type Hub = {
  kind: string;
  sections: {
    key: string;
    appKey: string | null;
    steps: { key: string; done: boolean; manual: boolean }[];
  }[];
  done: number;
  total: number;
};
type Extension = {
  id: string;
  name: string;
  url: string;
  placement: string;
  permission: string | null;
  enabled: boolean;
  secretLast4: string;
};

beforeEach(async () => {
  await resetTestDatabase();
});

async function json<T>(response: Response, status = 200): Promise<T> {
  expect(response.status, await response.clone().text()).toBe(status);
  return (await response.json()) as T;
}

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const admin = await addWorkspaceMember(workspace.id, "admin");
  const member = await addWorkspaceMember(workspace.id, "member");
  const viewer = await addWorkspaceMember(workspace.id, "viewer");
  const guest = await addWorkspaceMember(workspace.id, "guest");
  const { user: stranger, workspace: other } = await createWorkspaceMember({
    role: "owner",
  });
  const { project } = await createProjectFixture({ workspaceId: workspace.id });
  const [task] = await db
    .insert(schema.taskTable)
    .values({
      projectId: project.id,
      title: "XN task",
      status: "to-do",
      priority: "medium",
      number: 1,
      position: 1,
    })
    .returning();
  if (!task) throw new Error("task");
  const { app } = createApp();
  const call = (as: User, method: string, path: string, body?: unknown) => {
    mockAuthenticatedSession(as);
    return app.request(`/api${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  const ws = `/workspace/${workspace.id}`;
  return {
    owner,
    admin,
    member,
    viewer,
    guest,
    stranger,
    other,
    workspace,
    project,
    task,
    app,
    call,
    ws,
  };
}

describe("workspace groups", () => {
  it("lets admins manage groups and everyone in the workspace read them", async () => {
    const s = await scene();
    const created = await json<Group>(
      await s.call(s.admin, "POST", `${s.ws}/groups`, {
        name: "XN Night shift",
        memberIds: [s.member.id, s.viewer.id],
      }),
    );
    expect(created.memberIds).toEqual([s.member.id, s.viewer.id]);

    for (const reader of [s.owner, s.member, s.viewer]) {
      const list = await json<{ groups: Group[] }>(
        await s.call(reader, "GET", `${s.ws}/groups`),
      );
      expect(list.groups.map((group) => group.name)).toEqual([
        "XN Night shift",
      ]);
    }
    expect((await s.call(s.guest, "GET", `${s.ws}/groups`)).status).toBe(404);
    expect(
      [403, 404].includes(
        (await s.call(s.stranger, "GET", `${s.ws}/groups`)).status,
      ),
    ).toBe(true);

    // Members and viewers can't change groups.
    for (const writer of [s.member, s.viewer]) {
      expect(
        (await s.call(writer, "POST", `${s.ws}/groups`, { name: "XN Nope" }))
          .status,
      ).toBe(403);
      expect(
        (
          await s.call(writer, "PATCH", `${s.ws}/groups/${created.id}`, {
            name: "XN Nope",
          })
        ).status,
      ).toBe(403);
      expect(
        (await s.call(writer, "DELETE", `${s.ws}/groups/${created.id}`)).status,
      ).toBe(403);
    }
  });

  it("renames, replaces people, refuses outsiders and duplicates, and deletes", async () => {
    const s = await scene();
    const group = await json<Group>(
      await s.call(s.owner, "POST", `${s.ws}/groups`, { name: "XN Crew" }),
    );
    expect(
      (await s.call(s.owner, "POST", `${s.ws}/groups`, { name: "xn crew" }))
        .status,
    ).toBe(409);

    const renamed = await json<Group>(
      await s.call(s.owner, "PATCH", `${s.ws}/groups/${group.id}`, {
        name: "XN Day crew",
      }),
    );
    expect(renamed.name).toBe("XN Day crew");

    const filled = await json<Group>(
      await s.call(s.owner, "PUT", `${s.ws}/groups/${group.id}/members`, {
        memberIds: [s.admin.id, s.member.id],
      }),
    );
    expect(filled.memberIds).toEqual([s.admin.id, s.member.id]);
    const emptied = await json<Group>(
      await s.call(s.owner, "PUT", `${s.ws}/groups/${group.id}/members`, {
        memberIds: [],
      }),
    );
    expect(emptied.memberIds).toEqual([]);

    // Someone from another workspace can't be put in a group.
    expect(
      (
        await s.call(s.owner, "PUT", `${s.ws}/groups/${group.id}/members`, {
          memberIds: [s.stranger.id],
        })
      ).status,
    ).toBe(400);

    // A group of another workspace is not found here.
    const otherGroup = await json<Group>(
      await s.call(s.stranger, "POST", `/workspace/${s.other.id}/groups`, {
        name: "XN Theirs",
      }),
    );
    expect(
      (
        await s.call(s.owner, "PATCH", `${s.ws}/groups/${otherGroup.id}`, {
          name: "XN Mine",
        })
      ).status,
    ).toBe(404);

    await json(await s.call(s.owner, "DELETE", `${s.ws}/groups/${group.id}`));
    const list = await json<{ groups: Group[] }>(
      await s.call(s.owner, "GET", `${s.ws}/groups`),
    );
    expect(list.groups).toEqual([]);
    const actions = (await auditRows(s.workspace.id)).map((row) => row.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "group.created",
        "group.renamed",
        "group.members_changed",
        "group.deleted",
      ]),
    );
  });

  it("drops people who left the workspace from the list", async () => {
    const s = await scene();
    const group = await json<Group>(
      await s.call(s.owner, "POST", `${s.ws}/groups`, {
        name: "XN Leavers",
        memberIds: [s.member.id, s.viewer.id],
      }),
    );
    await db
      .delete(schema.workspaceUserTable)
      .where(eq(schema.workspaceUserTable.userId, s.viewer.id));
    const list = await json<{ groups: Group[] }>(
      await s.call(s.owner, "GET", `${s.ws}/groups`),
    );
    expect(list.groups.find((row) => row.id === group.id)?.memberIds).toEqual([
      s.member.id,
    ]);
  });
});

describe("implementation hub", () => {
  it("ticks steps from the workspace's own data and lets admins tick manual ones", async () => {
    const s = await scene();
    const hub = await json<Hub>(
      await s.call(s.viewer, "GET", `${s.ws}/implementation`),
    );
    const step = (data: Hub, key: string) =>
      data.sections
        .flatMap((section) => section.steps)
        .find((row) => row.key === key);
    expect(step(hub, "invitePeople")?.done).toBe(true);
    expect(step(hub, "firstProject")?.done).toBe(true);
    expect(step(hub, "firstTask")?.done).toBe(true);
    expect(step(hub, "goLive")).toMatchObject({ done: false, manual: true });
    expect(hub.total).toBeGreaterThan(0);

    // Viewers and members can't tick; admins can, and untick.
    for (const reader of [s.viewer, s.member]) {
      expect(
        (
          await s.call(reader, "PUT", `${s.ws}/implementation/steps/goLive`, {
            done: true,
          })
        ).status,
      ).toBe(403);
    }
    const ticked = await json<Hub>(
      await s.call(s.admin, "PUT", `${s.ws}/implementation/steps/goLive`, {
        done: true,
      }),
    );
    expect(step(ticked, "goLive")?.done).toBe(true);
    expect(ticked.done).toBe(hub.done + 1);
    const unticked = await json<Hub>(
      await s.call(s.admin, "PUT", `${s.ws}/implementation/steps/goLive`, {
        done: false,
      }),
    );
    expect(step(unticked, "goLive")?.done).toBe(false);

    // Automatic steps can't be ticked by hand; guests can't read it.
    expect(
      (
        await s.call(s.admin, "PUT", `${s.ws}/implementation/steps/firstTask`, {
          done: true,
        })
      ).status,
    ).toBe(400);
    expect(
      (await s.call(s.guest, "GET", `${s.ws}/implementation`)).status,
    ).toBe(404);
  });

  it("adds module sections for apps that are on and readable", async () => {
    const s = await scene();
    await db
      .update(schema.workspaceTable)
      .set({ kind: "both" })
      .where(eq(schema.workspaceTable.id, s.workspace.id));
    await db.insert(workspaceAppTable).values({
      workspaceId: s.workspace.id,
      appKey: "quality",
      enabled: true,
      enabledBy: s.owner.id,
    });
    const hub = await json<Hub>(
      await s.call(s.owner, "GET", `${s.ws}/implementation`),
    );
    const keys = hub.sections.map((section) => section.key);
    expect(keys).toEqual([
      "workspace",
      "work",
      "plant",
      "app:quality",
      "golive",
    ]);
    const plant = hub.sections.find((section) => section.key === "plant");
    expect(plant?.steps.find((row) => row.key === "apps")?.done).toBe(true);
  });
});

describe("extensions", () => {
  const body = {
    name: "XN Handover",
    url: "https://apps.example.test/handover",
    placement: "project_tab",
    permission: null,
  };

  it("lets only admins manage extensions and shows the secret once", async () => {
    const s = await scene();
    for (const writer of [s.member, s.viewer]) {
      expect(
        (await s.call(writer, "POST", `${s.ws}/extensions`, body)).status,
      ).toBe(403);
      expect((await s.call(writer, "GET", `${s.ws}/extensions`)).status).toBe(
        403,
      );
    }
    const created = await json<{ extension: Extension; secret: string }>(
      await s.call(s.admin, "POST", `${s.ws}/extensions`, body),
    );
    expect(created.secret.startsWith("mgyx_")).toBe(true);
    expect(created.extension.secretLast4).toBe(created.secret.slice(-4));
    const list = await json<{ extensions: Extension[] }>(
      await s.call(s.admin, "GET", `${s.ws}/extensions`),
    );
    expect(JSON.stringify(list)).not.toContain(created.secret);

    // Stored sealed, never in the clear.
    const [row] = await db
      .select()
      .from(workspaceExtensionTable)
      .where(eq(workspaceExtensionTable.id, created.extension.id));
    expect(row?.secretCiphertext).not.toContain(created.secret);

    // Bad addresses and permissions are refused.
    for (const url of [
      "http://apps.example.test/",
      "javascript:alert(1)",
      "https://user:pw@apps.example.test/",
    ]) {
      expect(
        (await s.call(s.admin, "POST", `${s.ws}/extensions`, { ...body, url }))
          .status,
      ).toBe(400);
    }
    expect(
      (
        await s.call(s.admin, "POST", `${s.ws}/extensions`, {
          ...body,
          permission: "task:fly",
        })
      ).status,
    ).toBe(400);
  });

  it("refuses changes by an API key, even an owner's", async () => {
    const s = await scene();
    const key = await createApiKey(s.owner);
    mockAnonymousSession();
    const withKey = (method: string, payload?: unknown) =>
      s.app.request(`/api${s.ws}/extensions`, {
        method,
        headers: { ...key.headers, "content-type": "application/json" },
        body: payload ? JSON.stringify(payload) : undefined,
      });
    expect((await withKey("GET")).status).toBe(200);
    expect((await withKey("POST", body)).status).toBe(403);
  });

  it("launches with a signed context token, gated by permission, on/off and hidden projects", async () => {
    const s = await scene();
    const created = await json<{ extension: Extension; secret: string }>(
      await s.call(s.owner, "POST", `${s.ws}/extensions`, body),
    );
    const id = created.extension.id;

    const available = await json<{ extensions: { id: string }[] }>(
      await s.call(
        s.member,
        "GET",
        `${s.ws}/extensions/available?placement=project_tab`,
      ),
    );
    expect(available.extensions.map((row) => row.id)).toEqual([id]);

    const launch = await json<{
      url: string;
      origin: string;
      token: string;
    }>(
      await s.call(s.member, "POST", `${s.ws}/extensions/${id}/launch`, {
        projectId: s.project.id,
      }),
    );
    expect(launch.origin).toBe("https://apps.example.test");
    expect(launch.url).toBe(body.url);
    const claims = verifyExtensionToken(launch.token, created.secret);
    expect(claims).toMatchObject({
      aud: `margaya-extension:${id}`,
      sub: s.member.id,
      workspace_id: s.workspace.id,
      project_id: s.project.id,
      task_id: null,
      placement: "project_tab",
    });
    expect(launch.token).not.toContain(s.member.email);

    // Guests never; a project tab needs a project; another workspace's
    // project is not found.
    expect(
      (
        await s.call(s.guest, "POST", `${s.ws}/extensions/${id}/launch`, {
          projectId: s.project.id,
        })
      ).status,
    ).toBe(404);
    expect(
      (await s.call(s.member, "POST", `${s.ws}/extensions/${id}/launch`, {}))
        .status,
    ).toBe(400);
    const { project: theirs } = await createProjectFixture({
      workspaceId: s.other.id,
    });
    expect(
      (
        await s.call(s.member, "POST", `${s.ws}/extensions/${id}/launch`, {
          projectId: theirs.id,
        })
      ).status,
    ).toBe(404);

    // A restricted project the member is not in answers 404.
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, s.project.id));
    expect(
      (
        await s.call(s.member, "POST", `${s.ws}/extensions/${id}/launch`, {
          projectId: s.project.id,
        })
      ).status,
    ).toBe(404);
    await db
      .update(schema.projectTable)
      .set({ visibility: "open" })
      .where(eq(schema.projectTable.id, s.project.id));

    // Behind a permission members lack, it disappears for them.
    await json(
      await s.call(s.owner, "PATCH", `${s.ws}/extensions/${id}`, {
        permission: "workspace:manage_settings",
      }),
    );
    const hidden = await json<{ extensions: unknown[] }>(
      await s.call(
        s.member,
        "GET",
        `${s.ws}/extensions/available?placement=project_tab`,
      ),
    );
    expect(hidden.extensions).toEqual([]);
    expect(
      (
        await s.call(s.member, "POST", `${s.ws}/extensions/${id}/launch`, {
          projectId: s.project.id,
        })
      ).status,
    ).toBe(404);

    // Off, it is gone for everyone; on again, it comes back.
    await json(
      await s.call(s.owner, "PATCH", `${s.ws}/extensions/${id}`, {
        permission: null,
        enabled: false,
      }),
    );
    expect(
      (
        await s.call(s.owner, "POST", `${s.ws}/extensions/${id}/launch`, {
          projectId: s.project.id,
        })
      ).status,
    ).toBe(404);
    await json(
      await s.call(s.owner, "PATCH", `${s.ws}/extensions/${id}`, {
        enabled: true,
      }),
    );

    // A new secret invalidates tokens signed with the old one.
    const rotated = await json<{ secret: string }>(
      await s.call(s.owner, "POST", `${s.ws}/extensions/${id}/secret`),
    );
    expect(rotated.secret).not.toBe(created.secret);
    const again = await json<{ token: string }>(
      await s.call(s.member, "POST", `${s.ws}/extensions/${id}/launch`, {
        projectId: s.project.id,
      }),
    );
    expect(verifyExtensionToken(again.token, created.secret)).toBeNull();
    expect(verifyExtensionToken(again.token, rotated.secret)).not.toBeNull();

    // Deleted, it is not found.
    await json(await s.call(s.owner, "DELETE", `${s.ws}/extensions/${id}`));
    expect(
      (
        await s.call(s.member, "POST", `${s.ws}/extensions/${id}/launch`, {
          projectId: s.project.id,
        })
      ).status,
    ).toBe(404);
    const actions = (await auditRows(s.workspace.id)).map((row) => row.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "extension.created",
        "extension.updated",
        "extension.secret_rotated",
        "extension.deleted",
      ]),
    );
  });

  it("launches a task button with the task as context", async () => {
    const s = await scene();
    const created = await json<{ extension: Extension; secret: string }>(
      await s.call(s.owner, "POST", `${s.ws}/extensions`, {
        ...body,
        placement: "task_button",
      }),
    );
    const id = created.extension.id;
    const launch = await json<{ token: string }>(
      await s.call(s.viewer, "POST", `${s.ws}/extensions/${id}/launch`, {
        taskId: s.task.id,
      }),
    );
    expect(verifyExtensionToken(launch.token, created.secret)).toMatchObject({
      task_id: s.task.id,
      project_id: s.project.id,
      placement: "task_button",
    });
    expect(
      (
        await s.call(s.viewer, "POST", `${s.ws}/extensions/${id}/launch`, {
          taskId: "missing-task",
        })
      ).status,
    ).toBe(404);
  });
});
