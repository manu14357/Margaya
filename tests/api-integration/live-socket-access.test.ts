import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { IncomingMessage } from "node:http";
import { createRequire } from "node:module";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { serve } from "../../apps/api/node_modules/@hono/node-server";
import type { NodeWebSocket } from "../../apps/api/node_modules/@hono/node-ws";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import {
  ACCESS_RECHECK_ROUNDS,
  initializeWebSocketAdapter,
  localConnectionCounts,
  recheckConnections,
  shutdownWebSocketAdapter,
} from "../../apps/api/src/ws";
import { createApiKey } from "./helpers/api-keys";
import { createProjectFixture } from "./helpers/fixtures";
import {
  adminRequest,
  authPost,
  issuedCookies,
  ORIGIN,
  resetInstanceState,
  signUpWithSession,
} from "./helpers/instance-admin";

// Open project and user sockets end with what let them in: the session or
// API key they opened with, and for a project socket the person's access to
// the project. Real sessions, real sockets, no mocks.

type App = ReturnType<typeof createApp>["app"];
type Socket = NodeWebSocket["wss"]["clients"] extends Set<infer S> ? S : never;
type Signed = Awaited<ReturnType<typeof signUpWithSession>>;

const apiRequire = createRequire(
  new URL("../../apps/api/package.json", import.meta.url),
);
const nodeWsRequire = createRequire(apiRequire.resolve("@hono/node-ws"));
const WebSocket: new (
  url: string,
  options: { headers: Record<string, string> },
) => Socket = nodeWsRequire("ws").WebSocket;

const PASSWORD = "correct horse battery staple";
const OPEN = 1;

let app: App;
let server: ReturnType<typeof serve>;
let baseUrl: string;
let admin: Signed;
let ana: Signed;
let workspaceId: string;
let projectId: string;
const sockets: Socket[] = [];

type Closed = { code: number; reason: string };

async function connect(path: string, headers: Record<string, string>) {
  const socket = new WebSocket(`${baseUrl}/api/ws/${path}`, { headers });
  sockets.push(socket);
  socket.on("error", () => {});
  const closed = new Promise<Closed>((resolve) => {
    socket.once("close", (code: number, reason: Buffer) =>
      resolve({ code, reason: reason.toString() }),
    );
  });
  const status = await new Promise<number>((resolve) => {
    socket.once("open", () => resolve(101));
    socket.once(
      "unexpected-response",
      (_request: unknown, response: IncomingMessage) => {
        response.resume();
        resolve(response.statusCode ?? 0);
        socket.terminate();
      },
    );
  });
  return { socket, status, closed };
}

async function open(path: string, headers: Record<string, string>) {
  const result = await connect(path, headers);
  expect(result.status, path).toBe(101);
  return result;
}

const browser = (cookie: string) => ({ cookie, origin: ORIGIN });

async function createWorkspace(userId: string, role = "member") {
  const id = `workspace-${randomUUID()}`;
  await db.insert(schema.workspaceTable).values({
    id,
    createdAt: new Date(),
    name: "Live Workspace",
    slug: id,
  });
  await db.insert(schema.workspaceUserTable).values({
    workspaceId: id,
    userId,
    role,
    joinedAt: new Date(),
  });
  return id;
}

/** A second session of the same account, as on another device. */
async function signInAgain(email: string) {
  const response = await authPost(app, "/sign-in/email", {
    email,
    password: PASSWORD,
  });
  expect(response.status, await response.clone().text()).toBe(200);
  return issuedCookies(response);
}

async function sessionsOf(userId: string) {
  return db
    .select({ id: schema.sessionTable.id, token: schema.sessionTable.token })
    .from(schema.sessionTable)
    .where(eq(schema.sessionTable.userId, userId))
    .orderBy(schema.sessionTable.createdAt);
}

/** Lets a close that should not happen arrive before asserting it didn't. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

beforeEach(async () => {
  await resetInstanceState();
  resetRateLimitMemory();
  const created = createApp();
  app = created.app;
  server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
  created.injectWebSocket(server);
  if (!server.listening) await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  baseUrl = `ws://127.0.0.1:${address.port}`;
  await initializeWebSocketAdapter();

  // The first account becomes the instance admin.
  admin = await signUpWithSession(app, "admin@example.com");
  ana = await signUpWithSession(app, "ana@example.com");
  workspaceId = await createWorkspace(ana.user.id);
  projectId = (await createProjectFixture({ workspaceId })).project.id;
});

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.terminate();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  await shutdownWebSocketAdapter();
});

describe("a session that ends", () => {
  it("closes the sockets it opened on sign-out, and only those", async () => {
    const otherDevice = await signInAgain("ana@example.com");
    const user = await open("user", browser(ana.cookie));
    const board = await open(projectId, browser(ana.cookie));
    const kept = await open("user", browser(otherDevice));
    const keptBoard = await open(projectId, browser(otherDevice));

    const response = await authPost(
      app,
      "/sign-out",
      {},
      { cookie: ana.cookie },
    );
    expect(response.status, await response.clone().text()).toBe(200);

    // 4401 with a reason that names no cause.
    expect(await user.closed).toEqual({ code: 4401, reason: "Unauthorized" });
    expect(await board.closed).toEqual({ code: 4401, reason: "Unauthorized" });
    await settle();
    expect(kept.socket.readyState).toBe(OPEN);
    expect(keptBoard.socket.readyState).toBe(OPEN);
    expect(localConnectionCounts()).toEqual({ project: 1, user: 1 });

    // Coming back with the ended session is refused at the handshake.
    expect((await connect("user", browser(ana.cookie))).status).toBe(401);
    expect((await connect(projectId, browser(ana.cookie))).status).toBe(401);
  });

  it("closes the other devices' sockets when the password changes", async () => {
    const otherDevice = await signInAgain("ana@example.com");
    const here = await open("user", browser(ana.cookie));
    const there = await open("user", browser(otherDevice));
    const thereBoard = await open(projectId, browser(otherDevice));

    const response = await authPost(
      app,
      "/change-password",
      {
        currentPassword: PASSWORD,
        newPassword: "a brand new passphrase",
        revokeOtherSessions: true,
      },
      { cookie: ana.cookie },
    );
    expect(response.status, await response.clone().text()).toBe(200);

    expect((await there.closed).code).toBe(4401);
    expect((await thereBoard.closed).code).toBe(4401);
    // Changing the password rotates this device's session too: it reads its
    // session again and comes back with the new cookie.
    expect((await here.closed).code).toBe(4401);
    const renewed = issuedCookies(response);
    expect((await connect("user", browser(renewed))).status).toBe(101);
  });

  it("closes a session's sockets when its owner signs that device out", async () => {
    const otherDevice = await signInAgain("ana@example.com");
    const [first, second] = await sessionsOf(ana.user.id);
    if (!first || !second) throw new Error("Expected two sessions");
    const here = await open("user", browser(ana.cookie));
    const there = await open("user", browser(otherDevice));

    const response = await app.request(`/api/user/sessions/${second.id}`, {
      method: "DELETE",
      headers: { cookie: ana.cookie, origin: ORIGIN },
    });
    expect(response.status, await response.clone().text()).toBe(200);

    expect((await there.closed).code).toBe(4401);
    await settle();
    expect(here.socket.readyState).toBe(OPEN);
  });

  it("closes every socket when an admin signs the account out", async () => {
    const user = await open("user", browser(ana.cookie));
    const board = await open(projectId, browser(ana.cookie));
    const adminSocket = await open("user", browser(admin.cookie));

    const response = await adminRequest(
      app,
      "POST",
      `/users/${ana.user.id}/revoke-sessions`,
      admin.cookie,
    );
    expect(response.status, await response.clone().text()).toBe(200);

    expect((await user.closed).code).toBe(4401);
    expect((await board.closed).code).toBe(4401);
    await settle();
    expect(adminSocket.socket.readyState).toBe(OPEN);
  });

  it("closes every socket when the account is banned, its keys' included", async () => {
    const key = await createApiKey(ana.user);
    const user = await open("user", browser(ana.cookie));
    const board = await open(projectId, browser(ana.cookie));
    const withKey = await open("user", key.headers);

    const response = await adminRequest(
      app,
      "POST",
      `/users/${ana.user.id}/ban`,
      admin.cookie,
      {},
    );
    expect(response.status, await response.clone().text()).toBe(200);

    expect(await user.closed).toEqual({ code: 4401, reason: "Unauthorized" });
    expect((await board.closed).code).toBe(4401);
    // A banned owner's keys stop working, so their sockets go too.
    expect((await withKey.closed).code).toBe(4401);
    expect((await connect("user", browser(ana.cookie))).status).toBe(401);
    expect((await connect("user", key.headers)).status).toBe(401);
  });

  it("closes every socket through the auth admin endpoints too", async () => {
    const user = await open("user", browser(ana.cookie));

    const response = await authPost(
      app,
      "/admin/revoke-user-sessions",
      { userId: ana.user.id },
      { cookie: admin.cookie },
    );
    expect(response.status, await response.clone().text()).toBe(200);

    expect((await user.closed).code).toBe(4401);
  });

  it("closes the sockets of an expired session at the next re-check", async () => {
    const user = await open("user", browser(ana.cookie));
    const board = await open(projectId, browser(ana.cookie));

    await db
      .update(schema.sessionTable)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.sessionTable.userId, ana.user.id));
    await recheckConnections();

    expect((await user.closed).code).toBe(4401);
    expect((await board.closed).code).toBe(4401);
  });

  it("closes sockets whose session row was removed behind the API's back", async () => {
    // The recovery CLI and a database restore end sessions without an event.
    const user = await open("user", browser(ana.cookie));

    await db
      .delete(schema.sessionTable)
      .where(eq(schema.sessionTable.userId, ana.user.id));
    await settle();
    expect(user.socket.readyState).toBe(OPEN);
    await recheckConnections();

    expect((await user.closed).code).toBe(4401);
  });
});

describe("the desktop app's bearer session", () => {
  it("stays connected through every re-check while the session holds", async () => {
    const [session] = await sessionsOf(ana.user.id);
    if (!session) throw new Error("No session");
    const bearer = { authorization: `Bearer ${session.token}` };
    const user = await open("user", bearer);
    const board = await open(projectId, bearer);

    for (let round = 0; round < ACCESS_RECHECK_ROUNDS * 2; round += 1) {
      await recheckConnections();
    }
    // Another account's session ending is none of its business.
    await authPost(app, "/sign-out", {}, { cookie: admin.cookie });
    await settle();

    expect(user.socket.readyState).toBe(OPEN);
    expect(board.socket.readyState).toBe(OPEN);
    expect(localConnectionCounts()).toEqual({ project: 1, user: 1 });
  });

  it("closes once, then is refused with 401 so the app signs out", async () => {
    const [session] = await sessionsOf(ana.user.id);
    if (!session) throw new Error("No session");
    const bearer = { authorization: `Bearer ${session.token}` };
    const user = await open("user", bearer);

    const response = await authPost(
      app,
      "/revoke-sessions",
      {},
      { cookie: ana.cookie },
    );
    expect(response.status, await response.clone().text()).toBe(200);

    expect(await user.closed).toEqual({ code: 4401, reason: "Unauthorized" });
    expect((await connect("user", bearer)).status).toBe(401);
  });
});

describe("an API key that ends", () => {
  it("closes its sockets at the next re-check, and leaves the session's", async () => {
    const key = await createApiKey(ana.user);
    const withKey = await open("user", key.headers);
    const boardWithKey = await open(projectId, key.headers);
    const withSession = await open("user", browser(ana.cookie));

    await db
      .update(schema.apikeyTable)
      .set({ enabled: false })
      .where(eq(schema.apikeyTable.id, key.id));
    await recheckConnections();

    expect(await withKey.closed).toEqual({
      code: 4401,
      reason: "Unauthorized",
    });
    expect((await boardWithKey.closed).code).toBe(4401);
    await settle();
    expect(withSession.socket.readyState).toBe(OPEN);
  });

  it("closes them at once when removal from the last workspace deletes the key", async () => {
    const owner = await signUpWithSession(app, "owner@example.com");
    const created = await authPost(
      app,
      "/organization/create",
      { name: "Removal Co", slug: "removal-co" },
      { cookie: owner.cookie },
    );
    expect(created.status, await created.clone().text()).toBe(200);
    const organizationId = ((await created.json()) as { id: string }).id;
    const ben = await signUpWithSession(app, "ben@example.com");
    const [member] = await db
      .insert(schema.workspaceUserTable)
      .values({
        workspaceId: organizationId,
        userId: ben.user.id,
        role: "member",
        joinedAt: new Date(),
      })
      .returning({ id: schema.workspaceUserTable.id });
    const project = (
      await createProjectFixture({ workspaceId: organizationId })
    ).project.id;
    const key = await createApiKey(ben.user);
    const withKey = await open("user", key.headers);
    const withSession = await open("user", browser(ben.cookie));
    const board = await open(project, browser(ben.cookie));

    const response = await authPost(
      app,
      "/organization/remove-member",
      { memberIdOrEmail: member?.id, organizationId },
      { cookie: owner.cookie },
    );
    expect(response.status, await response.clone().text()).toBe(200);

    expect((await withKey.closed).code).toBe(4401);
    expect((await withSession.closed).code).toBe(4401);
    // The project socket closes for one of the two reasons, whichever is
    // read first: the session ended and the membership is gone.
    expect([4401, 4404]).toContain((await board.closed).code);
  });
});

describe("access to a project that ends", () => {
  it("closes the project socket and keeps the user socket of someone still signed in", async () => {
    // Ana stays in another workspace, so her session survives the removal.
    await createWorkspace(ana.user.id);
    const board = await open(projectId, browser(ana.cookie));
    const user = await open("user", browser(ana.cookie));

    await db
      .delete(schema.workspaceUserTable)
      .where(
        and(
          eq(schema.workspaceUserTable.workspaceId, workspaceId),
          eq(schema.workspaceUserTable.userId, ana.user.id),
        ),
      );
    // No event reached the API (a direct database change): the periodic
    // re-check finds it on its access round.
    for (let round = 0; round < ACCESS_RECHECK_ROUNDS; round += 1) {
      await recheckConnections();
    }

    expect(await board.closed).toEqual({
      code: 4404,
      reason: "Project access revoked",
    });
    await settle();
    expect(user.socket.readyState).toBe(OPEN);
    expect((await connect(projectId, browser(ana.cookie))).status).toBe(403);
  });
});
