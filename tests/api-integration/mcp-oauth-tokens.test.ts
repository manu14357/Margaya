import { createHash, randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  hashMcpToken,
  mintMcpCallToken,
  runMcpOauthCleanup,
} from "../../apps/api/src/mcp/tokens";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { createProjectFixture } from "./helpers/fixtures";
import {
  ORIGIN,
  resetInstanceState,
  signUpWithSession,
} from "./helpers/instance-admin";

// MCP and A2A connections have their own tokens: short-lived, bound to one
// endpoint, read-only unless the person allowed changes, refreshed with
// single-use refresh tokens, and never a sign-in.

type App = ReturnType<typeof createApp>["app"];
let app: App;

const REDIRECT_URI = "http://127.0.0.1:53682/callback";
const MCP_RESOURCE = "http://localhost:1337/api/mcp";
const A2A_RESOURCE = "http://localhost:1337/api/a2a";
const PROTOCOL = "2026-07-28";

type Tokens = {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  scope: string;
};

beforeEach(async () => {
  await resetInstanceState();
  resetRateLimitMemory();
  app = createApp().app;
  // The tools call the API over HTTP; route those calls into this app.
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    app.request(new Request(input, init)),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function person(email: string, role = "member") {
  const account = await signUpWithSession(app, email);
  const [workspace] = await db
    .insert(schema.workspaceTable)
    .values({
      id: `workspace-${randomUUID()}`,
      createdAt: new Date(),
      name: "Connections",
      slug: `connections-${randomUUID()}`,
    })
    .returning();
  await db.insert(schema.workspaceUserTable).values({
    workspaceId: workspace.id,
    userId: account.user.id,
    role,
    joinedAt: new Date(),
  });
  return { ...account, workspace };
}

function form(path: string, body: Record<string, string>) {
  return app.request(path, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
  });
}

async function registerClient() {
  const response = await app.request("/api/mcp/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Test agent",
      redirect_uris: [REDIRECT_URI],
    }),
  });
  expect(response.status).toBe(200);
  return ((await response.json()) as { client_id: string }).client_id;
}

/** The whole flow: register, authorize, approve as `cookie`, redeem. */
async function connect(
  cookie: string,
  options: {
    resource?: string;
    scope?: string;
    write?: boolean;
    clientId?: string;
  } = {},
) {
  const clientId = options.clientId ?? (await registerClient());
  const resource = options.resource ?? MCP_RESOURCE;
  const verifier = randomBytes(32).toString("base64url");
  const authorize = new URL("http://localhost/api/mcp/authorize");
  authorize.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource,
    ...(options.scope ? { scope: options.scope } : {}),
  }).toString();
  const started = await app.request(authorize.toString());
  expect(started.status).toBe(302);
  const requestId = new URL(
    started.headers.get("location") ?? "",
  ).searchParams.get("request_id");

  const decided = await app.request(`/api/mcp/authorize/request/${requestId}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie, origin: ORIGIN },
    body: JSON.stringify({
      approved: true,
      ...(options.write === undefined ? {} : { write: options.write }),
    }),
  });
  expect(decided.status, await decided.clone().text()).toBe(200);
  const code = new URL(
    ((await decided.json()) as { redirect: string }).redirect,
  ).searchParams.get("code");

  const redeemed = await form("/api/mcp/token", {
    grant_type: "authorization_code",
    code: code ?? "",
    client_id: clientId,
    code_verifier: verifier,
    redirect_uri: REDIRECT_URI,
    resource,
  });
  expect(redeemed.status, await redeemed.clone().text()).toBe(200);
  expect(redeemed.headers.get("cache-control")).toBe("no-store");
  return { clientId, tokens: (await redeemed.json()) as Tokens };
}

function bearer(token: string) {
  return { authorization: `Bearer ${token}` };
}

function callTool(
  token: string,
  name: string,
  args: Record<string, unknown> = {},
) {
  return app.request("/api/mcp", {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      "mcp-method": "tools/call",
      "mcp-name": name,
      "mcp-protocol-version": PROTOCOL,
      ...bearer(token),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name,
        arguments: args,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": PROTOCOL,
          "io.modelcontextprotocol/clientInfo": { name: "it", version: "1" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
}

async function toolResult(response: Response) {
  const text = await response.text();
  const data = text
    .split("\n")
    .find((line) => line.startsWith("data: "))
    ?.slice(6);
  const body = JSON.parse(data ?? text) as {
    result: { content: Array<{ text: string }>; isError?: boolean };
  };
  return {
    text: body.result.content.map((part) => part.text).join("\n"),
    isError: body.result.isError === true,
  };
}

function a2a(token: string, method: string, params: unknown = {}) {
  return app.request("/api/a2a", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "a2a-version": "1.0",
      ...bearer(token),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
}

function refresh(clientId: string, refreshToken: string, extra = {}) {
  return form("/api/mcp/token", {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: clientId,
    ...extra,
  });
}

async function grantOf(accessToken: string) {
  const [row] = await db
    .select({ grantId: schema.mcpOauthTokenTable.grantId })
    .from(schema.mcpOauthTokenTable)
    .where(eq(schema.mcpOauthTokenTable.tokenHash, hashMcpToken(accessToken)));
  return row?.grantId ?? "";
}

describe("issuing", () => {
  it("issues prefixed, hashed, short-lived tokens and no session", async () => {
    const owner = await person("owner@example.com");
    const sessionsBefore = await db.select().from(schema.sessionTable);
    const { tokens } = await connect(owner.cookie);

    expect(tokens.access_token).toMatch(/^mgyo_[A-Za-z0-9_-]{43}$/);
    expect(tokens.refresh_token).toMatch(/^mgyr_[A-Za-z0-9_-]{43}$/);
    expect(tokens.token_type).toBe("bearer");
    expect(tokens.expires_in).toBeLessThanOrEqual(ACCESS_TOKEN_TTL_SECONDS);
    expect(tokens.expires_in).toBeGreaterThan(ACCESS_TOKEN_TTL_SECONDS - 60);
    // Read-only unless the person ticks write access.
    expect(tokens.scope).toBe("margaya:read");

    expect(await db.select().from(schema.sessionTable)).toHaveLength(
      sessionsBefore.length,
    );
    const stored = await db.select().from(schema.mcpOauthTokenTable);
    expect(stored.map((row) => row.kind).sort()).toEqual(["access", "refresh"]);
    const raw = JSON.stringify(stored);
    expect(raw).not.toContain(tokens.access_token);
    expect(raw).not.toContain(tokens.refresh_token);
    expect(stored.map((row) => row.tokenHash).sort()).toEqual(
      [
        hashMcpToken(tokens.access_token),
        hashMcpToken(tokens.refresh_token),
      ].sort(),
    );

    const [grant] = await db.select().from(schema.mcpOauthGrantTable);
    expect(grant).toMatchObject({
      userId: owner.user.id,
      clientName: "Test agent",
      clientHost: null,
      resource: "mcp",
      scope: "margaya:read",
    });
  });

  it("gives write access only when the person allows it, whatever the client asks", async () => {
    const owner = await person("owner@example.com");
    const asked = await connect(owner.cookie, {
      scope: "margaya:read margaya:write",
    });
    expect(asked.tokens.scope).toBe("margaya:read");
    const refused = await connect(owner.cookie, {
      scope: "margaya:read margaya:write",
      write: false,
    });
    expect(refused.tokens.scope).toBe("margaya:read");
    const allowed = await connect(owner.cookie, { write: true });
    expect(allowed.tokens.scope).toBe("margaya:read margaya:write");
  });

  it("tells the consent page what is being asked", async () => {
    const clientId = await registerClient();
    const authorize = new URL("http://localhost/api/mcp/authorize");
    authorize.search = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
      code_challenge: "a".repeat(43),
      code_challenge_method: "S256",
      resource: A2A_RESOURCE,
      scope: "margaya:write something:else",
    }).toString();
    const started = await app.request(authorize.toString());
    const requestId = new URL(
      started.headers.get("location") ?? "",
    ).searchParams.get("request_id");
    const details = await app.request(
      `/api/mcp/authorize/request/${requestId}`,
    );
    await expect(details.json()).resolves.toEqual({
      client_name: "Test agent",
      redirect_uri: REDIRECT_URI,
      resource: "a2a",
      write_requested: true,
    });
  });

  it("only a person's own sign-in approves a connection", async () => {
    const owner = await person("owner@example.com");
    const created = await app.request("/api/auth/api-key/create", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({ name: "ci" }),
    });
    const { key } = (await created.json()) as { key: string };
    const { tokens } = await connect(owner.cookie, { write: true });
    const callToken = mintMcpCallToken({
      grantId: await grantOf(tokens.access_token),
      write: true,
    });

    for (const headers of [
      { "x-api-key": key },
      bearer(key),
      bearer(tokens.access_token),
      bearer(callToken),
    ] as Record<string, string>[]) {
      const clientId = await registerClient();
      const authorize = new URL("http://localhost/api/mcp/authorize");
      authorize.search = new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: REDIRECT_URI,
        code_challenge: "b".repeat(43),
        code_challenge_method: "S256",
        resource: MCP_RESOURCE,
      }).toString();
      const started = await app.request(authorize.toString());
      const requestId = new URL(
        started.headers.get("location") ?? "",
      ).searchParams.get("request_id");
      const decided = await app.request(
        `/api/mcp/authorize/request/${requestId}`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: ORIGIN,
            ...headers,
          },
          body: JSON.stringify({ approved: true, write: true }),
        },
      );
      expect(decided.status, JSON.stringify(Object.keys(headers))).toBe(401);
    }
    expect(await db.select().from(schema.mcpOauthGrantTable)).toHaveLength(1);
  });
});

describe("not a session", () => {
  it("an access token works at its endpoint and nowhere else", async () => {
    const owner = await person("owner@example.com");
    const { tokens } = await connect(owner.cookie, { write: true });
    const headers = bearer(tokens.access_token);

    const whoami = await toolResult(
      await callTool(tokens.access_token, "whoami"),
    );
    expect(whoami.isError).toBe(false);
    expect(whoami.text).toContain(owner.user.id);
    // No token of any kind in what the tool returns.
    expect(whoami.text).not.toMatch(/mgy[ori]_/);

    // The REST API refuses it: it is a token for /api/mcp only.
    for (const path of [
      `/api/project?workspaceId=${owner.workspace.id}`,
      "/api/notification",
      "/api/user/security",
      "/api/api-key",
    ]) {
      const response = await app.request(path, { headers });
      expect(response.status, path).toBe(401);
    }
    // Sign-in and account routes refuse it, the read-only ones too.
    for (const [method, path] of [
      ["GET", "/api/auth/get-session"],
      ["GET", "/api/auth/organization/list"],
      ["GET", "/api/auth/list-sessions"],
      ["POST", "/api/auth/change-password"],
      ["POST", "/api/auth/delete-user"],
      ["POST", "/api/auth/api-key/create"],
      ["POST", "/api/auth/sign-out"],
    ]) {
      const response = await app.request(path, {
        method,
        headers: {
          ...headers,
          origin: ORIGIN,
          ...(method === "POST" ? { "content-type": "application/json" } : {}),
        },
        body: method === "POST" ? "{}" : undefined,
      });
      expect(response.status, path).toBe(403);
    }
    // The refresh token is for the token endpoint only.
    const asBearer = await callTool(tokens.refresh_token, "whoami");
    expect(asBearer.status).toBe(401);
    // In x-api-key it is not a key either.
    const asKey = await app.request("/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": tokens.access_token,
      },
      body: "{}",
    });
    expect(asKey.status).toBe(401);
  });

  it("the handlers' call token never reaches account, key or admin routes", async () => {
    // The first account of an instance is its admin.
    const admin = await person("admin@example.com", "owner");
    const [row] = await db
      .select({ role: schema.userTable.role })
      .from(schema.userTable)
      .where(eq(schema.userTable.id, admin.user.id));
    expect(row?.role).toBe("admin");
    vi.stubEnv("ALLOW_INSTANCE_ADMIN_API_KEYS", "true");

    const { tokens } = await connect(admin.cookie, { write: true });
    const callToken = mintMcpCallToken({
      grantId: await grantOf(tokens.access_token),
      write: true,
    });
    const headers = bearer(callToken);

    // What the tools need works.
    const projects = await app.request(
      `/api/project?workspaceId=${admin.workspace.id}`,
      { headers },
    );
    expect(projects.status).toBe(200);
    const session = await app.request("/api/auth/get-session", { headers });
    expect(session.status).toBe(200);
    const identity = (await session.json()) as {
      user: Record<string, unknown>;
      session: Record<string, unknown>;
    };
    expect(identity.user.id).toBe(admin.user.id);
    expect(identity.session).toEqual({ userId: admin.user.id });
    expect(Object.keys(identity.user).sort()).toEqual([
      "createdAt",
      "email",
      "emailVerified",
      "id",
      "image",
      "name",
      "updatedAt",
    ]);
    const workspaces = await app.request("/api/auth/organization/list", {
      headers,
    });
    expect(workspaces.status).toBe(200);
    await expect(workspaces.json()).resolves.toEqual([
      expect.objectContaining({ id: admin.workspace.id }),
    ]);

    // Account and key management refuse it.
    for (const [method, path] of [
      ["GET", "/api/user/security"],
      ["POST", "/api/api-key"],
      ["GET", "/api/auth/list-sessions"],
      ["POST", "/api/auth/change-password"],
      ["POST", "/api/auth/delete-user"],
      ["POST", "/api/auth/api-key/create"],
    ]) {
      const response = await app.request(path, {
        method,
        headers: {
          ...headers,
          origin: ORIGIN,
          ...(method === "POST" ? { "content-type": "application/json" } : {}),
        },
        body: method === "POST" ? JSON.stringify({ name: "x" }) : undefined,
      });
      expect(response.status, path).toBe(403);
    }
    // No instance-admin reach, even where admin API keys are allowed.
    const instance = await app.request("/api/instance-admin/users", {
      headers,
    });
    expect([401, 403]).toContain(instance.status);
    const other = await person("other@example.com");
    const foreign = await app.request(
      `/api/project?workspaceId=${other.workspace.id}`,
      { headers },
    );
    expect(foreign.status).toBe(403);
    // Nor at the endpoints themselves: no client ever holds one.
    expect((await callTool(callToken, "whoami")).status).toBe(401);
    expect((await a2a(callToken, "ListTasks")).status).toBe(401);
  });

  it("a forged or expired call token is refused", async () => {
    const owner = await person("owner@example.com");
    const { tokens } = await connect(owner.cookie);
    const grantId = await grantOf(tokens.access_token);
    const path = `/api/project?workspaceId=${owner.workspace.id}`;

    const good = mintMcpCallToken({ grantId, write: false });
    expect((await app.request(path, { headers: bearer(good) })).status).toBe(
      200,
    );

    // Flip read-only to write without the key: the signature no longer fits.
    const [payload, signature] = good.slice("mgyi_".length).split(".");
    const claims = JSON.parse(
      Buffer.from(payload ?? "", "base64url").toString("utf8"),
    );
    const forged = `mgyi_${Buffer.from(
      JSON.stringify({ ...claims, w: 1 }),
    ).toString("base64url")}.${signature}`;
    expect((await app.request(path, { headers: bearer(forged) })).status).toBe(
      401,
    );
    const expired = mintMcpCallToken({ grantId, write: false }, -1000);
    expect((await app.request(path, { headers: bearer(expired) })).status).toBe(
      401,
    );
    const unknownGrant = mintMcpCallToken({ grantId: "nope", write: true });
    expect(
      (await app.request(path, { headers: bearer(unknownGrant) })).status,
    ).toBe(401);
  });
});

describe("audience", () => {
  it("a token for the MCP endpoint is refused at A2A, and the other way round", async () => {
    const owner = await person("owner@example.com");
    const mcp = await connect(owner.cookie, { write: true });
    const agent = await connect(owner.cookie, {
      resource: A2A_RESOURCE,
      write: true,
    });

    expect((await callTool(mcp.tokens.access_token, "whoami")).status).toBe(
      200,
    );
    const crossed = await a2a(mcp.tokens.access_token, "ListTasks");
    expect(crossed.status).toBe(401);
    expect(crossed.headers.get("www-authenticate")).toContain(
      'resource_metadata="http://localhost:1337/api/.well-known/oauth-protected-resource/api/a2a"',
    );

    // Past authentication at its own endpoint (A2A is off here, so the
    // answer is a JSON-RPC error, not a 401).
    const own = await a2a(agent.tokens.access_token, "ListTasks");
    expect(own.status).toBe(200);
    const back = await callTool(agent.tokens.access_token, "whoami");
    expect(back.status).toBe(401);
    expect(back.headers.get("www-authenticate")).toContain(
      "/api/.well-known/oauth-protected-resource/api/mcp",
    );

    const [mcpGrant] = await db
      .select()
      .from(schema.mcpOauthGrantTable)
      .where(
        eq(
          schema.mcpOauthGrantTable.id,
          await grantOf(mcp.tokens.access_token),
        ),
      );
    expect(mcpGrant?.resource).toBe("mcp");
  });

  it("the token request must name the authorization's resource", async () => {
    const owner = await person("owner@example.com");
    const clientId = await registerClient();
    const verifier = randomBytes(32).toString("base64url");
    const authorize = new URL("http://localhost/api/mcp/authorize");
    authorize.search = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      resource: MCP_RESOURCE,
    }).toString();
    const started = await app.request(authorize.toString());
    const requestId = new URL(
      started.headers.get("location") ?? "",
    ).searchParams.get("request_id");
    const decided = await app.request(
      `/api/mcp/authorize/request/${requestId}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: owner.cookie,
          origin: ORIGIN,
        },
        body: JSON.stringify({ approved: true }),
      },
    );
    const code = new URL(
      ((await decided.json()) as { redirect: string }).redirect,
    ).searchParams.get("code");
    const redeemed = await form("/api/mcp/token", {
      grant_type: "authorization_code",
      code: code ?? "",
      client_id: clientId,
      code_verifier: verifier,
      redirect_uri: REDIRECT_URI,
      resource: A2A_RESOURCE,
    });
    expect(redeemed.status).toBe(400);
    await expect(redeemed.json()).resolves.toEqual({ error: "invalid_grant" });
    expect(await db.select().from(schema.mcpOauthGrantTable)).toHaveLength(0);
  });
});

describe("scopes", () => {
  it("a read-only connection reads through the tools and cannot write", async () => {
    const owner = await person("owner@example.com", "owner");
    const { project } = await createProjectFixture({
      workspaceId: owner.workspace.id,
    });
    const { tokens } = await connect(owner.cookie);

    const listed = await toolResult(
      await callTool(tokens.access_token, "list_projects", {
        workspaceId: owner.workspace.id,
      }),
    );
    expect(listed.isError).toBe(false);
    expect(listed.text).toContain(project.id);

    // A write tool: a step-up challenge the client can act on.
    const write = await callTool(tokens.access_token, "create_task", {
      projectId: project.id,
      title: "Not allowed",
      priority: "low",
      status: "to-do",
    });
    expect(write.status).toBe(403);
    await expect(write.json()).resolves.toMatchObject({
      error: "insufficient_scope",
    });
    const challenge = write.headers.get("www-authenticate") ?? "";
    expect(challenge).toMatch(/^Bearer /);
    expect(challenge).toContain('error="insufficient_scope"');
    expect(challenge).toContain('scope="margaya:read margaya:write"');
    expect(challenge).toContain(
      'resource_metadata="http://localhost:1337/api/.well-known/oauth-protected-resource/api/mcp"',
    );

    // Directly, the API refuses the connection's writes as well.
    const callToken = mintMcpCallToken({
      grantId: await grantOf(tokens.access_token),
      write: false,
    });
    const direct = await app.request(`/api/task/${project.id}`, {
      method: "POST",
      headers: { ...bearer(callToken), "content-type": "application/json" },
      body: JSON.stringify({
        title: "Not allowed",
        description: "",
        priority: "low",
        status: "to-do",
      }),
    });
    expect(direct.status).toBe(403);
    expect(await direct.text()).toContain("read-only");
    // A call token that claims write for a read-only grant gets none.
    const lying = mintMcpCallToken({
      grantId: await grantOf(tokens.access_token),
      write: true,
    });
    const lied = await app.request(`/api/task/${project.id}`, {
      method: "POST",
      headers: { ...bearer(lying), "content-type": "application/json" },
      body: JSON.stringify({
        title: "Not allowed",
        description: "",
        priority: "low",
        status: "to-do",
      }),
    });
    expect(lied.status).toBe(403);
    expect(await db.select().from(schema.taskTable)).toHaveLength(0);
  });

  it("after step-up the same tool call works, within the person's role", async () => {
    const owner = await person("owner@example.com", "owner");
    const { project } = await createProjectFixture({
      workspaceId: owner.workspace.id,
    });
    const { tokens } = await connect(owner.cookie, {
      scope: "margaya:read margaya:write",
      write: true,
    });
    const created = await toolResult(
      await callTool(tokens.access_token, "create_task", {
        projectId: project.id,
        title: "Through the connection",
        description: "",
        priority: "low",
        status: "to-do",
      }),
    );
    expect(created.isError, created.text).toBe(false);
    expect(await db.select().from(schema.taskTable)).toHaveLength(1);

    // Write access is a ceiling, not a grant: a viewer still cannot write.
    const viewer = await signUpWithSession(app, "viewer@example.com");
    await db.insert(schema.workspaceUserTable).values({
      workspaceId: owner.workspace.id,
      userId: viewer.user.id,
      role: "viewer",
      joinedAt: new Date(),
    });
    const asViewer = await connect(viewer.cookie, { write: true });
    const refused = await toolResult(
      await callTool(asViewer.tokens.access_token, "create_task", {
        projectId: project.id,
        title: "Viewer",
        description: "",
        priority: "low",
        status: "to-do",
      }),
    );
    expect(refused.isError).toBe(true);
    expect(refused.text).not.toContain("Input validation");
    expect(await db.select().from(schema.taskTable)).toHaveLength(1);
  });

  it("a read-only A2A connection gets the same challenge for a write", async () => {
    const owner = await person("owner@example.com");
    const { tokens } = await connect(owner.cookie, { resource: A2A_RESOURCE });
    const send = await a2a(tokens.access_token, "SendMessage", {
      message: { role: "ROLE_USER", parts: [{ text: "hello" }] },
    });
    expect(send.status).toBe(403);
    const challenge = send.headers.get("www-authenticate") ?? "";
    expect(challenge).toContain('error="insufficient_scope"');
    expect(challenge).toContain("/oauth-protected-resource/api/a2a");
    expect((await a2a(tokens.access_token, "ListTasks")).status).toBe(200);
  });
});

describe("refresh", () => {
  it("rotates on every use and binds the token to its client", async () => {
    const owner = await person("owner@example.com");
    const { clientId, tokens } = await connect(owner.cookie, { write: true });

    const otherClient = await registerClient();
    const stolen = await refresh(otherClient, tokens.refresh_token);
    expect(stolen.status).toBe(400);
    await expect(stolen.json()).resolves.toEqual({ error: "invalid_grant" });

    const rotated = await refresh(clientId, tokens.refresh_token);
    expect(rotated.status, await rotated.clone().text()).toBe(200);
    expect(rotated.headers.get("cache-control")).toBe("no-store");
    const next = (await rotated.json()) as Tokens;
    expect(next.access_token).not.toBe(tokens.access_token);
    expect(next.refresh_token).not.toBe(tokens.refresh_token);
    expect(next.scope).toBe("margaya:read margaya:write");
    expect((await callTool(next.access_token, "whoami")).status).toBe(200);
    // One grant throughout: a refresh is the same connection.
    expect(await db.select().from(schema.mcpOauthGrantTable)).toHaveLength(1);
  });

  it("a used refresh token revokes the whole connection", async () => {
    const owner = await person("owner@example.com");
    const { clientId, tokens } = await connect(owner.cookie);
    const next = (await (
      await refresh(clientId, tokens.refresh_token)
    ).json()) as Tokens;

    const replay = await refresh(clientId, tokens.refresh_token);
    expect(replay.status).toBe(400);
    await expect(replay.json()).resolves.toEqual({ error: "invalid_grant" });

    // Everything issued from that approval is gone, the newest tokens too.
    expect((await callTool(next.access_token, "whoami")).status).toBe(401);
    expect((await callTool(tokens.access_token, "whoami")).status).toBe(401);
    expect((await refresh(clientId, next.refresh_token)).status).toBe(400);
    expect(await db.select().from(schema.mcpOauthGrantTable)).toHaveLength(0);
    expect(await db.select().from(schema.mcpOauthTokenTable)).toHaveLength(0);
  });

  it("can narrow the scope and never widen it", async () => {
    const owner = await person("owner@example.com");
    const readOnly = await connect(owner.cookie);
    const widened = await refresh(
      readOnly.clientId,
      readOnly.tokens.refresh_token,
      { scope: "margaya:read margaya:write" },
    );
    expect(widened.status).toBe(400);
    await expect(widened.json()).resolves.toEqual({ error: "invalid_scope" });
    // The refused request did not use the token up.
    const kept = await refresh(
      readOnly.clientId,
      readOnly.tokens.refresh_token,
    );
    expect(kept.status).toBe(200);
    expect(((await kept.json()) as Tokens).scope).toBe("margaya:read");

    const writer = await connect(owner.cookie, { write: true });
    const narrowed = (await (
      await refresh(writer.clientId, writer.tokens.refresh_token, {
        scope: "margaya:read",
      })
    ).json()) as Tokens;
    expect(narrowed.scope).toBe("margaya:read");
    const write = await callTool(narrowed.access_token, "create_project", {
      workspaceId: owner.workspace.id,
      name: "No",
    });
    expect(write.status).toBe(403);
    // The connection itself keeps what the person allowed.
    const again = (await (
      await refresh(writer.clientId, narrowed.refresh_token)
    ).json()) as Tokens;
    expect(again.scope).toBe("margaya:read margaya:write");

    const wrongTarget = await refresh(writer.clientId, again.refresh_token, {
      resource: A2A_RESOURCE,
    });
    expect(wrongTarget.status).toBe(400);
    await expect(wrongTarget.json()).resolves.toEqual({
      error: "invalid_target",
    });
  });

  it("ends after inactivity and at the connection's end", async () => {
    const owner = await person("owner@example.com");
    const idle = await connect(owner.cookie);
    await db
      .update(schema.mcpOauthTokenTable)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(
        eq(
          schema.mcpOauthTokenTable.tokenHash,
          hashMcpToken(idle.tokens.refresh_token),
        ),
      );
    expect(
      (await refresh(idle.clientId, idle.tokens.refresh_token)).status,
    ).toBe(400);

    const old = await connect(owner.cookie);
    await db
      .update(schema.mcpOauthGrantTable)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(
        eq(
          schema.mcpOauthGrantTable.id,
          await grantOf(old.tokens.access_token),
        ),
      );
    expect((await callTool(old.tokens.access_token, "whoami")).status).toBe(
      401,
    );
    expect((await refresh(old.clientId, old.tokens.refresh_token)).status).toBe(
      400,
    );
    expect(await db.select().from(schema.mcpOauthGrantTable)).toHaveLength(0);
  });
});

describe("expiry and revocation", () => {
  it("an expired access token is refused, and its call token with it", async () => {
    const owner = await person("owner@example.com");
    const { tokens } = await connect(owner.cookie);
    const callToken = mintMcpCallToken({
      grantId: await grantOf(tokens.access_token),
      write: false,
    });
    const path = `/api/project?workspaceId=${owner.workspace.id}`;
    expect(
      (await app.request(path, { headers: bearer(callToken) })).status,
    ).toBe(200);

    await db
      .update(schema.mcpOauthTokenTable)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(
        eq(
          schema.mcpOauthTokenTable.tokenHash,
          hashMcpToken(tokens.access_token),
        ),
      );
    const expired = await callTool(tokens.access_token, "whoami");
    expect(expired.status).toBe(401);
    expect(expired.headers.get("www-authenticate")).toContain(
      'error="invalid_token"',
    );
    // No live access token left: the handlers' credential stops too.
    expect(
      (await app.request(path, { headers: bearer(callToken) })).status,
    ).toBe(401);
  });

  it("the revocation endpoint ends the connection for its own client only", async () => {
    const owner = await person("owner@example.com");
    const { clientId, tokens } = await connect(owner.cookie);

    const other = await form("/api/mcp/revoke", {
      token: tokens.refresh_token,
      client_id: await registerClient(),
    });
    expect(other.status).toBe(200);
    expect((await callTool(tokens.access_token, "whoami")).status).toBe(200);

    const unknown = await form("/api/mcp/revoke", {
      token: "mgyr_unknown",
      client_id: clientId,
    });
    expect(unknown.status).toBe(200);
    const malformed = await form("/api/mcp/revoke", { client_id: clientId });
    expect(malformed.status).toBe(400);

    const revoked = await form("/api/mcp/revoke", {
      token: tokens.refresh_token,
      token_type_hint: "refresh_token",
      client_id: clientId,
    });
    expect(revoked.status).toBe(200);
    expect((await callTool(tokens.access_token, "whoami")).status).toBe(401);
    expect((await refresh(clientId, tokens.refresh_token)).status).toBe(400);
  });

  it("the person sees their connections and ends one at once", async () => {
    const owner = await person("owner@example.com");
    const stranger = await person("stranger@example.com");
    const reader = await connect(owner.cookie);
    const writer = await connect(owner.cookie, {
      resource: A2A_RESOURCE,
      write: true,
    });
    await connect(stranger.cookie);

    const security = await app.request("/api/user/security", {
      headers: { cookie: owner.cookie },
    });
    expect(security.status).toBe(200);
    const body = (await security.json()) as {
      connections: Array<Record<string, unknown>>;
    };
    expect(body.connections).toHaveLength(2);
    expect(JSON.stringify(body)).not.toMatch(/mgy[ori]_/);
    const readerId = await grantOf(reader.tokens.access_token);
    expect(body.connections).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: readerId,
          clientName: "Test agent",
          clientHost: null,
          resource: "mcp",
          write: false,
          lastUsedAt: expect.any(String),
          createdAt: expect.any(String),
          expiresAt: expect.any(String),
        }),
        expect.objectContaining({ resource: "a2a", write: true }),
      ]),
    );

    // Someone else's connection reads as missing.
    const foreign = await app.request(`/api/user/connections/${readerId}`, {
      method: "DELETE",
      headers: { cookie: stranger.cookie, origin: ORIGIN },
    });
    expect(foreign.status).toBe(404);
    // A connection cannot end connections, its own included.
    const self = await app.request(`/api/user/connections/${readerId}`, {
      method: "DELETE",
      headers: bearer(
        mintMcpCallToken({
          grantId: await grantOf(writer.tokens.access_token),
          write: true,
        }),
      ),
    });
    expect(self.status).toBe(403);

    const ended = await app.request(`/api/user/connections/${readerId}`, {
      method: "DELETE",
      headers: { cookie: owner.cookie, origin: ORIGIN },
    });
    expect(ended.status).toBe(200);
    expect((await callTool(reader.tokens.access_token, "whoami")).status).toBe(
      401,
    );
    expect(
      (await refresh(reader.clientId, reader.tokens.refresh_token)).status,
    ).toBe(400);
    const after = (await (
      await app.request("/api/user/security", {
        headers: { cookie: owner.cookie },
      })
    ).json()) as { connections: unknown[] };
    expect(after.connections).toHaveLength(1);
  });

  it("a banned person's connections stop, and deleting the account removes them", async () => {
    const owner = await person("owner@example.com");
    const { clientId, tokens } = await connect(owner.cookie);
    await db
      .update(schema.userTable)
      .set({ banned: true })
      .where(eq(schema.userTable.id, owner.user.id));
    expect((await callTool(tokens.access_token, "whoami")).status).toBe(401);
    expect((await refresh(clientId, tokens.refresh_token)).status).toBe(400);

    await db
      .delete(schema.userTable)
      .where(eq(schema.userTable.id, owner.user.id));
    expect(await db.select().from(schema.mcpOauthGrantTable)).toHaveLength(0);
    expect(await db.select().from(schema.mcpOauthTokenTable)).toHaveLength(0);
  });

  it("the clean-up removes what can no longer be used", async () => {
    const owner = await person("owner@example.com");
    const live = await connect(owner.cookie);
    const dead = await connect(owner.cookie);
    await db
      .update(schema.mcpOauthTokenTable)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(
        eq(
          schema.mcpOauthTokenTable.grantId,
          await grantOf(dead.tokens.access_token),
        ),
      );
    await db.insert(schema.sessionTable).values([
      {
        id: "legacy-expired",
        token: "mcpat_expired",
        userId: owner.user.id,
        expiresAt: new Date(Date.now() - 1000),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: "legacy-live",
        token: "mcpat_live",
        userId: owner.user.id,
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    const sessionsBefore = (await db.select().from(schema.sessionTable)).length;

    await expect(runMcpOauthCleanup()).resolves.toEqual({
      tokens: 2,
      grants: 1,
    });
    const grants = await db.select().from(schema.mcpOauthGrantTable);
    expect(grants.map((grant) => grant.id)).toEqual([
      await grantOf(live.tokens.access_token),
    ]);
    expect(await db.select().from(schema.sessionTable)).toHaveLength(
      sessionsBefore - 1,
    );
    expect((await callTool(live.tokens.access_token, "whoami")).status).toBe(
      200,
    );
  });
});

describe("legacy tokens", () => {
  // Before connections had their own tokens, one was a session row.
  async function legacyToken(userId: string, expiresAt: Date) {
    const token = `mcpat_${randomUUID()}`;
    const longAgo = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000);
    await db.insert(schema.sessionTable).values({
      id: randomUUID(),
      token,
      userId,
      expiresAt,
      userAgent: "Margaya MCP connection",
      createdAt: longAgo,
      updatedAt: longAgo,
    });
    return token;
  }

  const expiryOf = async (token: string) =>
    (
      await db
        .select({ expiresAt: schema.sessionTable.expiresAt })
        .from(schema.sessionTable)
        .where(eq(schema.sessionTable.token, token))
    )[0]?.expiresAt.getTime();

  it("keeps working with the limits it had, and is never renewed", async () => {
    const owner = await person("owner@example.com");
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const token = await legacyToken(owner.user.id, expiresAt);
    const headers = bearer(token);

    const whoami = await toolResult(await callTool(token, "whoami"));
    expect(whoami.isError).toBe(false);
    expect(whoami.text).toContain(owner.user.id);
    expect(whoami.text).not.toContain("mcpat_");

    const notifications = await app.request("/api/notification", { headers });
    expect(notifications.status).toBe(200);
    const session = await app.request("/api/auth/get-session", { headers });
    expect(session.status).toBe(200);
    const sessionBody = await session.text();
    expect(sessionBody).toContain(owner.user.id);
    expect(sessionBody).not.toContain("mcpat_");

    // Account, sign-in and key routes stay closed to it.
    for (const [method, path] of [
      ["GET", "/api/auth/list-sessions"],
      ["POST", "/api/auth/change-password"],
      ["POST", "/api/auth/delete-user"],
      ["POST", "/api/auth/api-key/create"],
      ["POST", "/api/auth/sign-out"],
      ["GET", "/api/user/security"],
      ["POST", "/api/api-key"],
    ]) {
      const response = await app.request(path, {
        method,
        headers: {
          ...headers,
          origin: ORIGIN,
          ...(method === "POST" ? { "content-type": "application/json" } : {}),
        },
        body: method === "POST" ? "{}" : undefined,
      });
      expect(response.status, path).toBe(403);
    }

    // It cannot approve a new connection for itself.
    const authorize = new URL("http://localhost/api/mcp/authorize");
    authorize.search = new URLSearchParams({
      response_type: "code",
      client_id: await registerClient(),
      redirect_uri: REDIRECT_URI,
      code_challenge: "c".repeat(43),
      code_challenge_method: "S256",
      resource: MCP_RESOURCE,
    }).toString();
    const started = await app.request(authorize.toString());
    const requestId = new URL(
      started.headers.get("location") ?? "",
    ).searchParams.get("request_id");
    const decided = await app.request(
      `/api/mcp/authorize/request/${requestId}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          ...headers,
        },
        body: JSON.stringify({ approved: true, write: true }),
      },
    );
    expect(decided.status).toBe(401);
    expect(await db.select().from(schema.mcpOauthGrantTable)).toHaveLength(0);

    // Used many times, a day from its end: still the same end.
    expect(await expiryOf(token)).toBe(expiresAt.getTime());
  });

  it("stops at its expiry, and the clean-up removes only that row", async () => {
    const owner = await person("owner@example.com");
    const token = await legacyToken(owner.user.id, new Date(Date.now() - 1000));
    const headers = bearer(token);

    expect((await callTool(token, "whoami")).status).toBe(401);
    expect((await app.request("/api/notification", { headers })).status).toBe(
      401,
    );
    const session = await app.request("/api/auth/get-session", { headers });
    expect(session.status).toBe(401);

    await runMcpOauthCleanup();
    expect(await expiryOf(token)).toBeUndefined();
    // The person's own sign-in is not a connection and stays.
    const own = await app.request("/api/user/security", {
      headers: { cookie: owner.cookie },
    });
    expect(own.status).toBe(200);
  });
});

describe("discovery", () => {
  it("serves protected resource and authorization server metadata", async () => {
    for (const [path, resource] of [
      ["/.well-known/oauth-protected-resource", "mcp"],
      ["/.well-known/oauth-protected-resource/api/mcp", "mcp"],
      ["/.well-known/oauth-protected-resource/api/a2a", "a2a"],
      ["/api/.well-known/oauth-protected-resource/api/mcp", "mcp"],
      ["/api/.well-known/oauth-protected-resource/api/a2a", "a2a"],
    ]) {
      const response = await app.request(path);
      expect(response.status, path).toBe(200);
      await expect(response.json()).resolves.toMatchObject({
        resource: `http://localhost:1337/api/${resource}`,
        authorization_servers: ["http://localhost:1337/api"],
        scopes_supported: ["margaya:read", "margaya:write"],
        bearer_methods_supported: ["header"],
      });
    }
    for (const path of [
      "/.well-known/oauth-authorization-server/api",
      "/api/.well-known/oauth-authorization-server/api",
    ]) {
      const response = await app.request(path);
      expect(response.status, path).toBe(200);
      await expect(response.json()).resolves.toMatchObject({
        issuer: "http://localhost:1337/api",
        token_endpoint: "http://localhost:1337/api/mcp/token",
        revocation_endpoint: "http://localhost:1337/api/mcp/revoke",
        grant_types_supported: ["authorization_code", "refresh_token"],
      });
    }

    const anonymous = await app.request("/api/mcp", { method: "POST" });
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get("www-authenticate")).toBe(
      'Bearer scope="margaya:read", resource_metadata="http://localhost:1337/api/.well-known/oauth-protected-resource/api/mcp"',
    );
  });
});
