import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import {
  createAuthCode,
  exchangeCode,
  registerClient,
} from "../../apps/api/src/mcp/oauth";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import {
  ORIGIN,
  resetInstanceState,
  signUpWithSession,
} from "./helpers/instance-admin";

// API keys and MCP client tokens are made to be pasted into other tools. A
// leaked one may act on the REST API with its owner's rights, but must never
// reach account actions: changing the email, deleting the account or minting
// another key would turn a leak into a permanent takeover.

type App = ReturnType<typeof createApp>["app"];
let app: App;

beforeEach(async () => {
  await resetInstanceState();
  resetRateLimitMemory();
  app = createApp().app;
});

afterEach(() => vi.unstubAllEnvs());

const REDIRECT_URI = "https://client.example/callback";
const RESOURCE = "http://localhost:1337/api/mcp";

async function mcpCode(userId: string, resource?: string) {
  const verifier = `verifier-${userId}-${resource ?? "none"}-verifier`;
  const codeChallenge = createHash("sha256")
    .update(verifier)
    .digest("base64url");
  const client = await registerClient({
    redirectUris: [REDIRECT_URI],
    clientName: "Leak test",
  });
  const code = await createAuthCode({
    clientId: client.clientId,
    userId,
    redirectUri: REDIRECT_URI,
    codeChallenge,
    ...(resource ? { resource } : {}),
  });
  return { code, clientId: client.clientId, verifier };
}

async function mcpToken(userId: string) {
  const { code, clientId, verifier } = await mcpCode(userId);
  const issued = await exchangeCode(code, clientId, verifier, REDIRECT_URI);
  if (!issued) throw new Error("no MCP token");
  return issued.accessToken;
}

function post(path: string, headers: Record<string, string>, body: unknown) {
  return app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", Origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  });
}

/** The account actions a leaked credential must not reach. */
async function expectAccountActionsRefused(headers: Record<string, string>) {
  const emailChange = await post(
    "/api/auth/email-otp/request-email-change",
    headers,
    { newEmail: "attacker@example.com" },
  );
  expect(emailChange.status).toBe(403);
  const deleteUser = await post("/api/auth/delete-user", headers, {});
  expect(deleteUser.status).toBe(403);
  const newKey = await post("/api/auth/api-key/create", headers, {
    name: "persistence",
  });
  expect(newKey.status).toBe(403);
  const resetPassword = await post("/api/auth/change-password", headers, {
    currentPassword: "x",
    newPassword: "attacker password 123",
  });
  expect(resetPassword.status).toBe(403);
}

async function expectAccountUnchanged(userId: string, email: string) {
  const [row] = await db
    .select({ email: schema.userTable.email })
    .from(schema.userTable)
    .where(eq(schema.userTable.id, userId));
  expect(row?.email).toBe(email);
}

describe("leaked full-access API key", () => {
  it("reads who it belongs to, but never reaches account actions", async () => {
    const owner = await signUpWithSession(app, "owner@example.com");
    // A real key, made the way the account page makes one: Better Auth's own
    // key check must accept it, or the allowed reads would prove nothing.
    const created = await post(
      "/api/auth/api-key/create",
      { cookie: owner.cookie },
      { name: "ci" },
    );
    expect(created.status, await created.clone().text()).toBe(200);
    const { key } = (await created.json()) as { key: string };

    for (const headers of [
      { "x-api-key": key },
      { Authorization: `Bearer ${key}` },
    ]) {
      await expectAccountActionsRefused(headers);

      // The read-only routes the MCP "who am I" tools use still answer.
      const session = await app.request("/api/auth/get-session", { headers });
      expect(session.status, await session.clone().text()).toBe(200);
      expect(
        ((await session.json()) as { user?: { id: string } } | null)?.user?.id,
      ).toBe(owner.user.id);
      const workspaces = await app.request("/api/auth/organization/list", {
        headers,
      });
      expect(workspaces.status).toBe(200);
    }

    await expectAccountUnchanged(owner.user.id, "owner@example.com");
    const keys = await db
      .select({ id: schema.apikeyTable.id })
      .from(schema.apikeyTable)
      .where(eq(schema.apikeyTable.referenceId, owner.user.id));
    expect(keys).toHaveLength(1);
  });
});

describe("leaked MCP connection token", () => {
  it("works at its own endpoint only: never on account actions, keys or the REST API", async () => {
    const owner = await signUpWithSession(app, "owner@example.com");
    const token = await mcpToken(owner.user.id);
    expect(token.startsWith("mgyo_")).toBe(true);
    const headers = { Authorization: `Bearer ${token}` };

    await expectAccountActionsRefused(headers);
    // It is not a sign-in: the session routes refuse it as well.
    const session = await app.request("/api/auth/get-session", { headers });
    expect(session.status).toBe(403);

    // Margaya's own routes do not know it: it is for /api/mcp only.
    const restKey = await post("/api/api-key", headers, { name: "persist" });
    expect(restKey.status).toBe(401);
    const security = await app.request("/api/user/security", { headers });
    expect(security.status).toBe(401);
    const notifications = await app.request("/api/notification", { headers });
    expect(notifications.status).toBe(401);

    // No session row stands behind it.
    const sessions = await db
      .select({ token: schema.sessionTable.token })
      .from(schema.sessionTable)
      .where(eq(schema.sessionTable.userId, owner.user.id));
    expect(sessions.some((row) => row.token === token)).toBe(false);

    await expectAccountUnchanged(owner.user.id, "owner@example.com");
  });

  it("is only issued when the token request names the authorization's resource", async () => {
    const owner = await signUpWithSession(app, "owner@example.com");

    const dropped = await mcpCode(owner.user.id, RESOURCE);
    await expect(
      exchangeCode(
        dropped.code,
        dropped.clientId,
        dropped.verifier,
        REDIRECT_URI,
      ),
    ).resolves.toBeNull();

    const added = await mcpCode(owner.user.id);
    await expect(
      exchangeCode(
        added.code,
        added.clientId,
        added.verifier,
        REDIRECT_URI,
        RESOURCE,
      ),
    ).resolves.toBeNull();

    const matched = await mcpCode(owner.user.id, RESOURCE);
    await expect(
      exchangeCode(
        matched.code,
        matched.clientId,
        matched.verifier,
        REDIRECT_URI,
        RESOURCE,
      ),
    ).resolves.toMatchObject({
      accessToken: expect.stringMatching(/^mgyo_/),
      refreshToken: expect.stringMatching(/^mgyr_/),
    });
  });
});
