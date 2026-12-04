import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeScope } from "../../apps/api/src/api-key/scope";
import db, { schema } from "../../apps/api/src/database";
import { idempotencyKeyTable } from "../../apps/api/src/database/schema";
import {
  IDEMPOTENCY_LIMITS,
  IDEMPOTENT_REPLAYED_HEADER,
  storedIdempotencyKey,
} from "../../apps/api/src/idempotency/middleware";
import { createApp } from "../../apps/api/src/index";
import { createApiKey } from "./helpers/api-keys";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import { ORIGIN, signUpWithSession } from "./helpers/instance-admin";

// The offline outbox (apps/web/src/lib/offline-tasks) replays queued writes
// with an Idempotency-Key; a retried create must never duplicate.

async function seed() {
  const member = await createWorkspaceMember();
  const { project, columns } = await createProjectFixture({
    workspaceId: member.workspace.id,
  });
  const [task] = await db
    .insert(schema.taskTable)
    .values({
      projectId: project.id,
      title: "Forklift check",
      status: "to-do",
      columnId: columns.todo.id,
      priority: "medium",
      // Clear of the numbers the API hands out to created tasks.
      number: 1000,
      position: 1,
    })
    .returning();
  return { member, project, task };
}

function post(
  app: ReturnType<typeof createApp>["app"],
  path: string,
  body: unknown,
  key?: string,
  headers: Record<string, string> = {},
) {
  return app.request(path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(key ? { "Idempotency-Key": key } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

/** The row key of a client key sent with a signed-in session. */
const sessionKey = (key: string) => storedIdempotencyKey("session", key);

function newTask(title: string) {
  return {
    title,
    description: "",
    status: "to-do",
    priority: "medium",
    assigneeIds: [],
  };
}

async function taskCount(projectId: string, title: string) {
  const rows = await db
    .select({ id: schema.taskTable.id })
    .from(schema.taskTable)
    .where(
      and(
        eq(schema.taskTable.projectId, projectId),
        eq(schema.taskTable.title, title),
      ),
    );
  return rows.length;
}

describe("API integration: Idempotency-Key", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.MARGAYA_ALLOW_PRIVATE_WEBHOOK_DESTINATIONS;
  });

  it("returns the first answer to a retried task create instead of creating twice", async () => {
    const { member, project } = await seed();
    mockAuthenticatedSession(member.user);
    const { app } = createApp();
    const body = {
      title: "Leaking valve at dock 3",
      description: "",
      status: "to-do",
      priority: "medium",
      assigneeIds: [],
    };

    const first = await post(
      app,
      `/api/task/${project.id}`,
      body,
      "outbox-create-0001",
    );
    expect(first.status).toBe(200);
    expect(first.headers.get(IDEMPOTENT_REPLAYED_HEADER)).toBeNull();
    const created = (await first.json()) as { id: string };

    const again = await post(
      app,
      `/api/task/${project.id}`,
      body,
      "outbox-create-0001",
    );
    expect(again.status).toBe(200);
    expect(again.headers.get(IDEMPOTENT_REPLAYED_HEADER)).toBe("true");
    expect(((await again.json()) as { id: string }).id).toBe(created.id);
    expect(await taskCount(project.id, body.title)).toBe(1);

    // Without a key (or with a new one) it is a new request.
    const other = await post(
      app,
      `/api/task/${project.id}`,
      body,
      "outbox-create-0002",
    );
    expect(other.status).toBe(200);
    expect(await taskCount(project.id, body.title)).toBe(2);
  });

  it("makes a retried comment land once", async () => {
    const { member, task } = await seed();
    mockAuthenticatedSession(member.user);
    const { app } = createApp();

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await post(
        app,
        "/api/activity/comment",
        { taskId: task.id, comment: "Photo of the leak attached" },
        "outbox-comment-0001",
      );
      expect(response.status).toBe(200);
    }
    const comments = await db
      .select({ id: schema.activityTable.id })
      .from(schema.activityTable)
      .where(
        and(
          eq(schema.activityTable.taskId, task.id),
          eq(schema.activityTable.type, "comment"),
        ),
      );
    expect(comments).toHaveLength(1);
  });

  it("keeps keys per user: another user's identical key is unrelated", async () => {
    const { member, project } = await seed();
    const colleague = await addWorkspaceMember(member.workspace.id, "member");
    const { app } = createApp();
    const body = {
      title: "Same key, two people",
      description: "",
      status: "to-do",
      priority: "medium",
      assigneeIds: [],
    };

    mockAuthenticatedSession(member.user);
    expect(
      (await post(app, `/api/task/${project.id}`, body, "shared-key-0001"))
        .status,
    ).toBe(200);
    mockAuthenticatedSession(colleague);
    const theirs = await post(
      app,
      `/api/task/${project.id}`,
      body,
      "shared-key-0001",
    );
    expect(theirs.status).toBe(200);
    expect(theirs.headers.get(IDEMPOTENT_REPLAYED_HEADER)).toBeNull();
    expect(await taskCount(project.id, body.title)).toBe(2);
  });

  it("refuses a key reused for another request", async () => {
    const { member, project, task } = await seed();
    mockAuthenticatedSession(member.user);
    const { app } = createApp();

    expect(
      (
        await post(
          app,
          "/api/activity/comment",
          { taskId: task.id, comment: "First" },
          "reused-key-0001",
        )
      ).status,
    ).toBe(200);
    const reused = await post(
      app,
      `/api/task/${project.id}`,
      {
        title: "Other request",
        description: "",
        status: "to-do",
        priority: "medium",
        assigneeIds: [],
      },
      "reused-key-0001",
    );
    expect(reused.status).toBe(422);
    expect(await taskCount(project.id, "Other request")).toBe(0);
  });

  it("keeps nothing for a refused write, so the same key can be retried", async () => {
    const { member, project } = await seed();
    mockAuthenticatedSession(member.user);
    const { app } = createApp();

    const refused = await post(
      app,
      `/api/task/${project.id}`,
      // No title: refused by validation.
      { description: "", status: "to-do", priority: "medium" },
      "retry-after-fix-0001",
    );
    expect(refused.status).toBe(400);
    const stored = await db
      .select()
      .from(idempotencyKeyTable)
      .where(eq(idempotencyKeyTable.key, sessionKey("retry-after-fix-0001")));
    expect(stored).toHaveLength(0);

    const fixed = await post(
      app,
      `/api/task/${project.id}`,
      {
        title: "Fixed title",
        description: "",
        status: "to-do",
        priority: "medium",
        assigneeIds: [],
      },
      "retry-after-fix-0001",
    );
    expect(fixed.status).toBe(200);
  });

  it("answers 409 while the first request with the key is still running", async () => {
    const { member, project } = await seed();
    mockAuthenticatedSession(member.user);
    const { app } = createApp();
    await db.insert(idempotencyKeyTable).values({
      userId: member.user.id,
      key: sessionKey("in-flight-key-0001"),
      fingerprint: `POST /api/task/${project.id}`,
      expiresAt: new Date(Date.now() + 60_000),
    });

    const response = await post(
      app,
      `/api/task/${project.id}`,
      {
        title: "Racing tab",
        description: "",
        status: "to-do",
        priority: "medium",
        assigneeIds: [],
      },
      "in-flight-key-0001",
    );
    expect(response.status).toBe(409);
    expect(await taskCount(project.id, "Racing tab")).toBe(0);
  });

  it("runs again when the first request was abandoned or the answer expired", async () => {
    const { member, project } = await seed();
    mockAuthenticatedSession(member.user);
    const { app } = createApp();
    const body = {
      title: "After a restart",
      description: "",
      status: "to-do",
      priority: "medium",
      assigneeIds: [],
    };
    await db.insert(idempotencyKeyTable).values([
      {
        userId: member.user.id,
        key: sessionKey("abandoned-key-0001"),
        fingerprint: `POST /api/task/${project.id}`,
        createdAt: new Date(
          Date.now() - IDEMPOTENCY_LIMITS.abandonedAfterMs - 1000,
        ),
        expiresAt: new Date(Date.now() + 60_000),
      },
      {
        userId: member.user.id,
        key: sessionKey("expired-key-0001"),
        fingerprint: `POST /api/task/${project.id}`,
        responseStatus: 200,
        responseBody: JSON.stringify({ id: "stale" }),
        responseType: "application/json",
        expiresAt: new Date(Date.now() - 1000),
      },
    ]);

    for (const key of ["abandoned-key-0001", "expired-key-0001"]) {
      const response = await post(app, `/api/task/${project.id}`, body, key);
      expect(response.status).toBe(200);
      expect(response.headers.get(IDEMPOTENT_REPLAYED_HEADER)).toBeNull();
    }
    expect(await taskCount(project.id, body.title)).toBe(2);
  });

  it("rejects a malformed key and ignores reads", async () => {
    const { member, project, task } = await seed();
    mockAuthenticatedSession(member.user);
    const { app } = createApp();

    const bad = await post(
      app,
      "/api/activity/comment",
      { taskId: task.id, comment: "Short key" },
      "bad key!",
    );
    expect(bad.status).toBe(400);

    const read = await app.request(`/api/task/tasks/${project.id}`, {
      headers: { "Idempotency-Key": "read-key-0001" },
    });
    expect(read.status).toBe(200);
    const stored = await db.select().from(idempotencyKeyTable);
    expect(stored).toHaveLength(0);
  });

  it("does not replay a write to a task the caller cannot reach", async () => {
    const { project } = await seed();
    const outsider = await createWorkspaceMember();
    const { app } = createApp();
    mockAuthenticatedSession(outsider.user);

    const response = await post(
      app,
      `/api/task/${project.id}`,
      {
        title: "Not mine",
        description: "",
        status: "to-do",
        priority: "medium",
        assigneeIds: [],
      },
      "outsider-key-0001",
    );
    expect([403, 404]).toContain(response.status);
    expect(await taskCount(project.id, "Not mine")).toBe(0);
    const stored = await db.select().from(idempotencyKeyTable);
    expect(stored).toHaveLength(0);
  });

  it("refuses a key reused with another body for the same route", async () => {
    const { member, project } = await seed();
    mockAuthenticatedSession(member.user);
    const { app } = createApp();
    const path = `/api/task/${project.id}`;

    expect(
      (await post(app, path, newTask("First body"), "same-key-body-0001"))
        .status,
    ).toBe(200);
    const other = await post(
      app,
      path,
      newTask("Second body"),
      "same-key-body-0001",
    );
    expect(other.status).toBe(422);
    expect(await taskCount(project.id, "Second body")).toBe(0);

    // The query string is part of the request too.
    const withQuery = await post(
      app,
      `${path}?via=outbox`,
      newTask("First body"),
      "same-key-body-0001",
    );
    expect(withQuery.status).toBe(422);
    expect(await taskCount(project.id, "First body")).toBe(1);
  });

  it("stores nothing for routes outside the outbox: an API key is never kept", async () => {
    const { app } = createApp();
    const { cookie } = await signUpWithSession(app, "keys@example.com");

    const create = () =>
      app.request("/api/api-key", {
        method: "POST",
        headers: {
          cookie,
          Origin: ORIGIN,
          "content-type": "application/json",
          "Idempotency-Key": "api-key-create-0001",
        },
        body: JSON.stringify({ name: "CI", expiresIn: null, access: "full" }),
      });
    const first = await create();
    expect(first.status).toBe(200);
    const firstKey = ((await first.json()) as { key: string }).key;

    expect(await db.select().from(idempotencyKeyTable)).toHaveLength(0);
    // The header is ignored: a second call is a new key, never a replay.
    const second = await create();
    expect(second.status).toBe(200);
    expect(second.headers.get(IDEMPOTENT_REPLAYED_HEADER)).toBeNull();
    expect(((await second.json()) as { key: string }).key).not.toBe(firstKey);
    expect(await db.select().from(idempotencyKeyTable)).toHaveLength(0);
  });

  it("stores nothing for a webhook create, whose answer carries its secret", async () => {
    process.env.MARGAYA_ALLOW_PRIVATE_WEBHOOK_DESTINATIONS = "true";
    const owner = await createWorkspaceMember({ role: "owner" });
    mockAuthenticatedSession(owner.user);
    const { app } = createApp();

    const response = await post(
      app,
      "/api/webhook",
      { workspaceId: owner.workspace.id, url: "http://127.0.0.1:9/hook" },
      "webhook-create-0001",
    );
    expect(response.status).toBe(200);
    expect(((await response.json()) as { secret?: string }).secret).toMatch(
      /^whsec_/,
    );
    expect(await db.select().from(idempotencyKeyTable)).toHaveLength(0);
  });

  it("never replays a session's answer to another credential of the same user", async () => {
    const { member, project } = await seed();
    const { project: elsewhere } = await createProjectFixture({
      workspaceId: member.workspace.id,
      name: "Elsewhere",
      slug: "elsewhere",
    });
    mockAuthenticatedSession(member.user);
    const { app } = createApp();
    const body = newTask("Made in the browser");
    const path = `/api/task/${project.id}`;

    expect((await post(app, path, body, "cross-credential-0001")).status).toBe(
      200,
    );

    // A key limited to another project cannot pick up the session's answer.
    const narrow = await createApiKey(
      member.user,
      encodeScope({ access: "full", projectIds: [elsewhere.id] }) ?? undefined,
    );
    const replay = await post(
      app,
      path,
      body,
      "cross-credential-0001",
      narrow.headers,
    );
    expect(replay.status).toBe(404);
    expect(replay.headers.get(IDEMPOTENT_REPLAYED_HEADER)).toBeNull();

    // A full key of the same user has its own keys: the request runs anew.
    const full = await createApiKey(member.user);
    const own = await post(
      app,
      path,
      body,
      "cross-credential-0001",
      full.headers,
    );
    expect(own.status).toBe(200);
    expect(own.headers.get(IDEMPOTENT_REPLAYED_HEADER)).toBeNull();
    expect(await taskCount(project.id, body.title)).toBe(2);
    const stored = await db
      .select({ key: idempotencyKeyTable.key })
      .from(idempotencyKeyTable);
    expect(stored.map((row) => row.key).sort()).toEqual(
      [
        sessionKey("cross-credential-0001"),
        storedIdempotencyKey(`key:${full.id}`, "cross-credential-0001"),
      ].sort(),
    );
  });

  it("does not replay to someone removed from the workspace since", async () => {
    const { member, project } = await seed();
    mockAuthenticatedSession(member.user);
    const { app } = createApp();
    const body = newTask("Before removal");
    const path = `/api/task/${project.id}`;

    expect((await post(app, path, body, "removed-member-0001")).status).toBe(
      200,
    );
    await db
      .delete(schema.workspaceUserTable)
      .where(
        and(
          eq(schema.workspaceUserTable.workspaceId, member.workspace.id),
          eq(schema.workspaceUserTable.userId, member.user.id),
        ),
      );

    const replay = await post(app, path, body, "removed-member-0001");
    expect([403, 404]).toContain(replay.status);
    expect(replay.headers.get(IDEMPOTENT_REPLAYED_HEADER)).toBeNull();
    expect(await replay.text()).not.toContain("Before removal");
  });

  it("keeps at most maxKeysPerUser answers, dropping the oldest", async () => {
    const { member, project } = await seed();
    mockAuthenticatedSession(member.user);
    const { app } = createApp();
    const limit = IDEMPOTENCY_LIMITS.maxKeysPerUser;
    const old = Date.now() - 60_000;
    await db.insert(idempotencyKeyTable).values(
      Array.from({ length: limit }, (_, index) => ({
        userId: member.user.id,
        key: sessionKey(`filler-key-${String(index).padStart(4, "0")}`),
        fingerprint: "POST /api/task/elsewhere",
        responseStatus: 200,
        responseBody: "{}",
        responseType: "application/json",
        createdAt: new Date(old + index),
        expiresAt: new Date(Date.now() + 60_000),
      })),
    );

    const response = await post(
      app,
      `/api/task/${project.id}`,
      newTask("Past the cap"),
      "past-the-cap-0001",
    );
    expect(response.status).toBe(200);
    const rows = await db
      .select({ key: idempotencyKeyTable.key })
      .from(idempotencyKeyTable)
      .where(eq(idempotencyKeyTable.userId, member.user.id));
    expect(rows).toHaveLength(limit);
    const keys = new Set(rows.map((row) => row.key));
    expect(keys.has(sessionKey("past-the-cap-0001"))).toBe(true);
    expect(keys.has(sessionKey("filler-key-0000"))).toBe(false);
  });
});
