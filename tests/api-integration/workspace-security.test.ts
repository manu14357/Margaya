import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import * as email from "@margaya/email";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  auditLogTable,
  mcpOauthGrantTable,
  notificationTable,
  passkeyTable,
  workspaceDomainTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { recheckJoinDomains } from "../../apps/api/src/workspace-security/domain-recheck";
import { domainDns } from "../../apps/api/src/workspace-security/domains";
import { createApiKey } from "./helpers/api-keys";
import {
  authPost,
  issuedCookies,
  ORIGIN,
  resetInstanceState,
  signUpWithSession,
} from "./helpers/instance-admin";

// Workspace sign-in security: the idle lock setting, email domains proven
// with a DNS record (and joining through them), and OAuth apps that sign
// people in and call the API inside their workspace only.

type App = ReturnType<typeof createApp>["app"];
let app: App;

const PASSWORD = "correct horse battery staple";
const REDIRECT_URI = "https://xs-app.example.com/callback";

beforeEach(async () => {
  await resetInstanceState();
  resetRateLimitMemory();
  app = createApp().app;
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function workspaceWith(cookieOwner: { user: { id: string } }) {
  const [workspace] = await db
    .insert(schema.workspaceTable)
    .values({
      id: `workspace-${randomUUID()}`,
      createdAt: new Date(),
      name: "XS Workspace",
      slug: `xs-${randomUUID()}`,
    })
    .returning();
  await db.insert(schema.workspaceUserTable).values({
    workspaceId: workspace.id,
    userId: cookieOwner.user.id,
    role: "owner",
    joinedAt: new Date(),
  });
  return workspace;
}

async function member(workspaceId: string, email: string, role = "member") {
  const account = await signUpWithSession(app, email);
  await db.insert(schema.workspaceUserTable).values({
    workspaceId,
    userId: account.user.id,
    role,
    joinedAt: new Date(),
  });
  return account;
}

function call(
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: unknown,
) {
  return app.request(path, {
    method,
    headers: {
      origin: ORIGIN,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function auditActions(workspaceId: string) {
  const rows = await db
    .select({ action: auditLogTable.action })
    .from(auditLogTable)
    .where(eq(auditLogTable.workspaceId, workspaceId));
  return rows.map((row) => row.action);
}

describe("idle lock setting", () => {
  it("is read by members and changed by admins in a session", async () => {
    const owner = await signUpWithSession(app, "xs-owner@example.com");
    const workspace = await workspaceWith(owner);
    const viewer = await member(
      workspace.id,
      "xs-viewer@example.com",
      "viewer",
    );
    const path = `/api/workspace/${workspace.id}/security`;

    const initial = await call("GET", path, { cookie: viewer.cookie });
    expect(initial.status).toBe(200);
    expect(await initial.json()).toMatchObject({ idleLockMinutes: null });

    const refused = await call(
      "PATCH",
      path,
      { cookie: viewer.cookie },
      {
        idleLockMinutes: 15,
      },
    );
    expect(refused.status).toBe(403);

    const odd = await call(
      "PATCH",
      path,
      { cookie: owner.cookie },
      {
        idleLockMinutes: 7,
      },
    );
    expect(odd.status).toBe(400);

    const saved = await call(
      "PATCH",
      path,
      { cookie: owner.cookie },
      {
        idleLockMinutes: 15,
      },
    );
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ idleLockMinutes: 15 });

    const off = await call(
      "PATCH",
      path,
      { cookie: owner.cookie },
      {
        idleLockMinutes: null,
      },
    );
    expect(await off.json()).toMatchObject({ idleLockMinutes: null });
    expect(await auditActions(workspace.id)).toContain(
      "workspace.idle_lock_changed",
    );
  });
});

describe("email domains", () => {
  it("proves a domain, joins people from it once and refuses a second workspace", async () => {
    const owner = await signUpWithSession(app, "xs-dom-owner@example.com");
    const workspace = await workspaceWith(owner);
    const plain = await member(workspace.id, "xs-dom-member@example.com");
    const base = `/api/workspace/${workspace.id}/domains`;

    expect((await call("GET", base, { cookie: plain.cookie })).status).toBe(
      403,
    );
    const bad = await call(
      "POST",
      base,
      { cookie: owner.cookie },
      {
        domain: "not a domain",
      },
    );
    expect(bad.status).toBe(400);

    const added = await call(
      "POST",
      base,
      { cookie: owner.cookie },
      {
        domain: "XS-Corp.example",
      },
    );
    expect(added.status).toBe(200);
    const domain = (await added.json()) as {
      id: string;
      domain: string;
      status: string;
      recordName: string;
      recordValue: string;
    };
    expect(domain).toMatchObject({
      domain: "xs-corp.example",
      status: "pending",
      recordName: "_margaya-challenge.xs-corp.example",
    });
    const dup = await call(
      "POST",
      base,
      { cookie: owner.cookie },
      {
        domain: "xs-corp.example",
      },
    );
    expect(dup.status).toBe(409);

    // Auto-join needs a verified domain.
    const early = await call(
      "PATCH",
      `${base}/${domain.id}`,
      { cookie: owner.cookie },
      { autoJoin: true },
    );
    expect(early.status).toBe(400);

    const resolveTxt = vi.spyOn(domainDns, "resolveTxt");
    resolveTxt.mockRejectedValueOnce(
      Object.assign(new Error("none"), { code: "ENOTFOUND" }),
    );
    const missing = await call("POST", `${base}/${domain.id}/verify`, {
      cookie: owner.cookie,
    });
    expect(await missing.json()).toMatchObject({
      status: "pending",
      lastCheckError: "NOT_FOUND",
    });
    resolveTxt.mockResolvedValueOnce([["margaya-domain-verification=wrong"]]);
    const other = await call("POST", `${base}/${domain.id}/verify`, {
      cookie: owner.cookie,
    });
    expect(await other.json()).toMatchObject({ lastCheckError: "MISMATCH" });
    resolveTxt.mockResolvedValue([[domain.recordValue]]);
    const proven = await call("POST", `${base}/${domain.id}/verify`, {
      cookie: owner.cookie,
    });
    expect(await proven.json()).toMatchObject({ status: "verified" });

    const joining = await call(
      "PATCH",
      `${base}/${domain.id}`,
      { cookie: owner.cookie },
      { autoJoin: true, joinRole: "viewer" },
    );
    expect(await joining.json()).toMatchObject({
      autoJoin: true,
      joinRole: "viewer",
    });

    // A second workspace can't prove the same domain.
    const rival = await signUpWithSession(app, "xs-rival@example.com");
    const rivalWorkspace = await workspaceWith(rival);
    const rivalAdded = await call(
      "POST",
      `/api/workspace/${rivalWorkspace.id}/domains`,
      { cookie: rival.cookie },
      { domain: "xs-corp.example" },
    );
    const rivalDomain = (await rivalAdded.json()) as {
      id: string;
      recordValue: string;
    };
    resolveTxt.mockResolvedValue([[rivalDomain.recordValue]]);
    const taken = await call(
      "POST",
      `/api/workspace/${rivalWorkspace.id}/domains/${rivalDomain.id}/verify`,
      { cookie: rival.cookie },
    );
    expect(taken.status).toBe(409);

    // A new colleague with an unverified address doesn't join...
    const colleague = await signUpWithSession(app, "xs-new@xs-corp.example");
    const membership = () =>
      db
        .select({ role: schema.workspaceUserTable.role })
        .from(schema.workspaceUserTable)
        .where(
          and(
            eq(schema.workspaceUserTable.workspaceId, workspace.id),
            eq(schema.workspaceUserTable.userId, colleague.user.id),
          ),
        );
    expect(await membership()).toHaveLength(0);

    // ...until the address is verified and they sign in.
    await db
      .update(schema.userTable)
      .set({ emailVerified: true })
      .where(eq(schema.userTable.id, colleague.user.id));
    const signIn = async () => {
      const response = await authPost(app, "/sign-in/email", {
        email: "xs-new@xs-corp.example",
        password: PASSWORD,
      });
      expect(response.status).toBe(200);
      return issuedCookies(response);
    };
    await signIn();
    expect(await membership()).toEqual([{ role: "viewer" }]);
    expect(await auditActions(workspace.id)).toContain("member.domain_joined");

    // Removed later: signing in again doesn't add them back.
    await db
      .delete(schema.workspaceUserTable)
      .where(
        and(
          eq(schema.workspaceUserTable.workspaceId, workspace.id),
          eq(schema.workspaceUserTable.userId, colleague.user.id),
        ),
      );
    await signIn();
    expect(await membership()).toHaveLength(0);

    const removed = await call("DELETE", `${base}/${domain.id}`, {
      cookie: owner.cookie,
    });
    expect(await removed.json()).toEqual({ id: domain.id, deleted: true });
    expect(await auditActions(workspace.id)).toEqual(
      expect.arrayContaining([
        "workspace.domain_added",
        "workspace.domain_verified",
        "workspace.domain_settings_changed",
        "workspace.domain_removed",
      ]),
    );
  });
});

describe("joining through a domain after leaving", () => {
  const COLLEAGUE = "xs-back@xs-out.example";

  async function workspaceWithJoining(owner: { user: { id: string } }) {
    const workspace = await workspaceWith(owner);
    const [domain] = await db
      .insert(workspaceDomainTable)
      .values({
        workspaceId: workspace.id,
        domain: "xs-out.example",
        token: "tok",
        verifiedAt: new Date(),
        autoJoin: true,
      })
      .returning();
    return { workspace, domain };
  }

  const isMember = async (workspaceId: string, userId: string) =>
    (
      await db
        .select({ id: schema.workspaceUserTable.id })
        .from(schema.workspaceUserTable)
        .where(
          and(
            eq(schema.workspaceUserTable.workspaceId, workspaceId),
            eq(schema.workspaceUserTable.userId, userId),
          ),
        )
    ).length === 1;

  const verifyAddress = (userId: string) =>
    db
      .update(schema.userTable)
      .set({ emailVerified: true })
      .where(eq(schema.userTable.id, userId));

  const signIn = async () => {
    const response = await authPost(app, "/sign-in/email", {
      email: COLLEAGUE,
      password: PASSWORD,
    });
    expect(response.status).toBe(200);
    return issuedCookies(response);
  };

  it("keeps an invited member out once an admin removed them", async () => {
    const owner = await signUpWithSession(app, "xs-out-owner@example.com");
    const { workspace } = await workspaceWithJoining(owner);
    // Invited, and never signed in since the domain was set up.
    const colleague = await member(workspace.id, COLLEAGUE);
    await verifyAddress(colleague.user.id);
    const removed = await authPost(
      app,
      "/organization/remove-member",
      { memberIdOrEmail: COLLEAGUE, organizationId: workspace.id },
      { cookie: owner.cookie },
    );
    expect(removed.status, await removed.clone().text()).toBe(200);
    expect(await isMember(workspace.id, colleague.user.id)).toBe(false);
    await signIn();
    expect(await isMember(workspace.id, colleague.user.id)).toBe(false);
  });

  it("keeps out a person who left, also when the domain comes later", async () => {
    const owner = await signUpWithSession(app, "xs-left-owner@example.com");
    const workspace = await workspaceWith(owner);
    const colleague = await member(workspace.id, COLLEAGUE);
    await verifyAddress(colleague.user.id);
    const left = await authPost(
      app,
      "/organization/leave",
      { organizationId: workspace.id },
      { cookie: colleague.cookie },
    );
    expect(left.status, await left.clone().text()).toBe(200);
    await db.insert(workspaceDomainTable).values({
      workspaceId: workspace.id,
      domain: "xs-out.example",
      token: "tok",
      verifiedAt: new Date(),
      autoJoin: true,
    });
    await signIn();
    expect(await isMember(workspace.id, colleague.user.id)).toBe(false);
  });

  it("stops after the DNS record was gone for days, and tells the admins", async () => {
    const owner = await signUpWithSession(app, "xs-dns-owner@example.com");
    const { domain } = await workspaceWithJoining(owner);
    const read = async () => {
      const [row] = await db
        .select()
        .from(workspaceDomainTable)
        .where(eq(workspaceDomainTable.id, domain.id));
      return row;
    };
    const resolveTxt = vi.spyOn(domainDns, "resolveTxt");
    const start = Date.now();
    const day = (n: number) =>
      new Date(start + n * 24 * 60 * 60_000 + n * 60_000);
    const gone = Object.assign(new Error("none"), { code: "ENOTFOUND" });

    resolveTxt.mockRejectedValue(gone);
    expect(await recheckJoinDomains(day(1))).toMatchObject({ checked: 1 });
    expect(await read()).toMatchObject({
      autoJoin: true,
      lastCheckError: "NOT_FOUND",
      missingSince: day(1),
    });
    // Back in between: the days start again.
    resolveTxt.mockResolvedValue([["margaya-domain-verification=tok"]]);
    await recheckJoinDomains(day(2));
    expect(await read()).toMatchObject({
      autoJoin: true,
      lastCheckError: null,
      missingSince: null,
    });
    resolveTxt.mockRejectedValue(gone);
    await recheckJoinDomains(day(3));
    // A lookup that failed says nothing either way.
    resolveTxt.mockRejectedValue(
      Object.assign(new Error("timeout"), { code: "ETIMEOUT" }),
    );
    expect(await recheckJoinDomains(day(6))).toMatchObject({ turnedOff: 0 });
    resolveTxt.mockRejectedValue(gone);
    expect(await recheckJoinDomains(day(7))).toMatchObject({ turnedOff: 1 });
    expect(await read()).toMatchObject({ autoJoin: false });
    expect((await read())?.verifiedAt).not.toBeNull();
    const notices = await db
      .select({ title: notificationTable.title })
      .from(notificationTable)
      .where(eq(notificationTable.userId, owner.user.id));
    expect(notices.map((row) => row.title)).toContain(
      "People no longer join through xs-out.example",
    );

    // Back on only once the record is there again.
    const path = `/api/workspace/${domain.workspaceId}/domains/${domain.id}`;
    const on = () =>
      call("PATCH", path, { cookie: owner.cookie }, { autoJoin: true });
    expect((await on()).status).toBe(400);
    resolveTxt.mockResolvedValue([["margaya-domain-verification=tok"]]);
    const checked = await call("POST", `${path}/verify`, {
      cookie: owner.cookie,
    });
    expect(await checked.json()).toMatchObject({
      status: "verified",
      lastCheckError: null,
    });
    expect((await on()).status).toBe(200);
  });
});

describe("OAuth apps", () => {
  async function register(
    cookie: string,
    workspaceId: string,
    allowWrite = false,
  ) {
    const response = await call(
      "POST",
      `/api/workspace/${workspaceId}/oauth-apps`,
      { cookie },
      { name: "XS Dashboard", redirectUris: [REDIRECT_URI], allowWrite },
    );
    expect(response.status, await response.clone().text()).toBe(200);
    return (await response.json()) as {
      app: { id: string; clientId: string; secretPreview: string };
      clientSecret: string;
    };
  }

  async function code(
    cookie: string,
    clientId: string,
    write = false,
  ): Promise<{ code: string; verifier: string } | Response> {
    const verifier = randomBytes(32).toString("base64url");
    const authorize = new URL("http://localhost/api/mcp/authorize");
    authorize.search = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      scope: write ? "margaya:read margaya:write" : "margaya:read",
    }).toString();
    const started = await app.request(authorize.toString());
    expect(started.status).toBe(302);
    const requestId = new URL(
      started.headers.get("location") ?? "",
    ).searchParams.get("request_id");
    const request = await app.request(
      `/api/mcp/authorize/request/${requestId}`,
    );
    expect(await request.json()).toMatchObject({
      client_name: "XS Dashboard",
      resource: "app",
      workspace_name: "XS Workspace",
    });
    const decided = await call(
      "POST",
      `/api/mcp/authorize/request/${requestId}`,
      { cookie },
      { approved: true, write },
    );
    if (decided.status !== 200) return decided;
    const redirect = ((await decided.json()) as { redirect: string }).redirect;
    return {
      code: new URL(redirect).searchParams.get("code") ?? "",
      verifier,
    };
  }

  function token(body: Record<string, string>, headers = {}) {
    return app.request("/api/mcp/token", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        ...headers,
      },
      body: new URLSearchParams(body),
    });
  }

  it("signs a member in with the secret and keeps the token inside its workspace", async () => {
    const owner = await signUpWithSession(app, "xs-app-owner@example.com");
    const workspace = await workspaceWith(owner);
    const plain = await member(workspace.id, "xs-app-member@example.com");
    const other = await workspaceWith(owner);

    const refused = await call(
      "POST",
      `/api/workspace/${workspace.id}/oauth-apps`,
      { cookie: plain.cookie },
      { name: "XS Nope", redirectUris: [REDIRECT_URI] },
    );
    expect(refused.status).toBe(403);
    const badUri = await call(
      "POST",
      `/api/workspace/${workspace.id}/oauth-apps`,
      { cookie: owner.cookie },
      { name: "XS Bad", redirectUris: ["http://xs.example.com/cb"] },
    );
    expect(badUri.status).toBe(400);

    const created = await register(owner.cookie, workspace.id);
    expect(created.app.clientId).toMatch(/^mgya_/);
    expect(created.clientSecret).toMatch(/^mgys_/);
    expect(created.clientSecret.endsWith(created.app.secretPreview)).toBe(true);
    const listed = await call(
      "GET",
      `/api/workspace/${workspace.id}/oauth-apps`,
      { cookie: owner.cookie },
    );
    expect(JSON.stringify(await listed.json())).not.toContain(
      created.clientSecret,
    );

    // Someone outside the workspace can't connect it.
    const outsider = await signUpWithSession(app, "xs-outsider@example.com");
    const outsiderCode = await code(outsider.cookie, created.app.clientId);
    expect((outsiderCode as Response).status).toBe(403);

    const granted = await code(plain.cookie, created.app.clientId, true);
    if (granted instanceof Response) throw new Error("no code");
    const common = {
      grant_type: "authorization_code",
      code: granted.code,
      client_id: created.app.clientId,
      code_verifier: granted.verifier,
      redirect_uri: REDIRECT_URI,
    };
    expect((await token(common)).status).toBe(401);
    expect(
      (await token({ ...common, client_secret: "mgys_wrong" })).status,
    ).toBe(401);
    const basic = Buffer.from(
      `${created.app.clientId}:${created.clientSecret}`,
    ).toString("base64");
    const redeemed = await token(common, { authorization: `Basic ${basic}` });
    expect(redeemed.status, await redeemed.clone().text()).toBe(200);
    const { access_token: accessToken } = (await redeemed.json()) as {
      access_token: string;
    };
    const bearer = { authorization: `Bearer ${accessToken}` };

    const session = await app.request("/api/oauth/app-session", {
      headers: bearer,
    });
    expect(await session.json()).toMatchObject({
      user: { id: plain.user.id },
      workspace: { id: workspace.id },
      // The app doesn't allow changes, whatever the person ticked.
      write: false,
    });
    const projects = await app.request(
      `/api/project?workspaceId=${workspace.id}`,
      { headers: bearer },
    );
    expect(projects.status).toBe(200);
    const elsewhere = await app.request(
      `/api/project?workspaceId=${other.id}`,
      { headers: bearer },
    );
    expect([403, 404]).toContain(elsewhere.status);
    const write = await app.request("/api/project", {
      method: "POST",
      headers: { ...bearer, "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: workspace.id,
        name: "XS Project",
        slug: "XSP",
      }),
    });
    expect(write.status).toBe(403);
    const adminRoute = await app.request(
      `/api/workspace/${workspace.id}/oauth-apps`,
      { headers: bearer },
    );
    expect(adminRoute.status).toBe(403);
    const otherArea = await app.request("/api/user/security", {
      headers: bearer,
    });
    expect(otherArea.status).toBe(403);

    // Turned off: the token stops working.
    const off = await call(
      "PATCH",
      `/api/workspace/${workspace.id}/oauth-apps/${created.app.id}`,
      { cookie: owner.cookie },
      { enabled: false },
    );
    expect(await off.json()).toMatchObject({ enabled: false });
    const after = await app.request("/api/oauth/app-session", {
      headers: bearer,
    });
    expect(after.status).toBe(401);

    const rotated = await call(
      "POST",
      `/api/workspace/${workspace.id}/oauth-apps/${created.app.id}/rotate-secret`,
      { cookie: owner.cookie },
    );
    const fresh = (await rotated.json()) as { clientSecret: string };
    expect(fresh.clientSecret).not.toBe(created.clientSecret);

    const deleted = await call(
      "DELETE",
      `/api/workspace/${workspace.id}/oauth-apps/${created.app.id}`,
      { cookie: owner.cookie },
    );
    expect(await deleted.json()).toEqual({
      id: created.app.id,
      deleted: true,
    });
    expect(await auditActions(workspace.id)).toEqual(
      expect.arrayContaining([
        "oauth_app.created",
        "oauth_app.authorized",
        "oauth_app.disabled",
        "oauth_app.secret_rotated",
        "oauth_app.deleted",
      ]),
    );
  });

  it("lets a write-enabled app change things only when the person agreed", async () => {
    const owner = await signUpWithSession(app, "xs-w-owner@example.com");
    const workspace = await workspaceWith(owner);
    const created = await register(owner.cookie, workspace.id, true);
    const granted = await code(owner.cookie, created.app.clientId, true);
    if (granted instanceof Response) throw new Error("no code");
    const redeemed = await token({
      grant_type: "authorization_code",
      code: granted.code,
      client_id: created.app.clientId,
      client_secret: created.clientSecret,
      code_verifier: granted.verifier,
      redirect_uri: REDIRECT_URI,
    });
    const { access_token: accessToken } = (await redeemed.json()) as {
      access_token: string;
    };
    const session = await app.request("/api/oauth/app-session", {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(await session.json()).toMatchObject({ write: true });

    // It may read how the workspace is set up, never change it.
    const bearer = { authorization: `Bearer ${accessToken}` };
    const settings = `/api/workspace/${workspace.id}/approval-policies`;
    expect((await call("GET", settings, bearer)).status).toBe(200);
    const change = await call("POST", settings, bearer, {});
    expect(change.status).toBe(403);
    expect(await change.text()).toContain("OAuth apps can't use this route");
  });

  it("gives no write token for a code from before changes were turned off", async () => {
    const owner = await signUpWithSession(app, "xs-late-owner@example.com");
    const workspace = await workspaceWith(owner);
    const created = await register(owner.cookie, workspace.id, true);
    const granted = await code(owner.cookie, created.app.clientId, true);
    if (granted instanceof Response) throw new Error("no code");
    const off = await call(
      "PATCH",
      `/api/workspace/${workspace.id}/oauth-apps/${created.app.id}`,
      { cookie: owner.cookie },
      { allowWrite: false },
    );
    expect(off.status).toBe(200);
    const redeemed = await token({
      grant_type: "authorization_code",
      code: granted.code,
      client_id: created.app.clientId,
      client_secret: created.clientSecret,
      code_verifier: granted.verifier,
      redirect_uri: REDIRECT_URI,
    });
    expect(redeemed.status, await redeemed.clone().text()).toBe(200);
    const { access_token: accessToken } = (await redeemed.json()) as {
      access_token: string;
    };
    const session = await app.request("/api/oauth/app-session", {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(await session.json()).toMatchObject({ write: false });
  });

  it("ends a removed member's connections, also when they are invited again", async () => {
    const owner = await signUpWithSession(app, "xs-end-owner@example.com");
    const workspace = await workspaceWith(owner);
    const plain = await member(workspace.id, "xs-end-member@example.com");
    const created = await register(owner.cookie, workspace.id);
    const granted = await code(plain.cookie, created.app.clientId);
    if (granted instanceof Response) throw new Error("no code");
    const redeemed = await token({
      grant_type: "authorization_code",
      code: granted.code,
      client_id: created.app.clientId,
      client_secret: created.clientSecret,
      code_verifier: granted.verifier,
      redirect_uri: REDIRECT_URI,
    });
    const { access_token: accessToken } = (await redeemed.json()) as {
      access_token: string;
    };
    const grants = () =>
      db
        .select({ id: mcpOauthGrantTable.id })
        .from(mcpOauthGrantTable)
        .where(eq(mcpOauthGrantTable.userId, plain.user.id));
    expect(await grants()).toHaveLength(1);
    const removed = await authPost(
      app,
      "/organization/remove-member",
      {
        memberIdOrEmail: "xs-end-member@example.com",
        organizationId: workspace.id,
      },
      { cookie: owner.cookie },
    );
    expect(removed.status, await removed.clone().text()).toBe(200);
    expect(await grants()).toHaveLength(0);
    await db.insert(schema.workspaceUserTable).values({
      workspaceId: workspace.id,
      userId: plain.user.id,
      role: "member",
      joinedAt: new Date(),
    });
    const after = await app.request("/api/oauth/app-session", {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(after.status).toBe(401);
  });
});

/** The few CBOR shapes a "none" attestation needs. */
function cbor(value: unknown): Buffer {
  const head = (major: number, n: number) => {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    if (n < 256) return Buffer.from([(major << 5) | 24, n]);
    return Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
  };
  if (typeof value === "number") {
    return value >= 0 ? head(0, value) : head(1, -1 - value);
  }
  if (typeof value === "string") {
    const text = Buffer.from(value);
    return Buffer.concat([head(3, text.length), text]);
  }
  if (Buffer.isBuffer(value)) {
    return Buffer.concat([head(2, value.length), value]);
  }
  const entries = [...(value as Map<unknown, unknown>)];
  return Buffer.concat([
    head(5, entries.length),
    ...entries.flatMap(([key, item]) => [cbor(key), cbor(item)]),
  ]);
}

/** What a browser answers when a person makes a passkey for `challenge`. */
function newPasskeyAnswer(challenge: string) {
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const id = randomBytes(16);
  const authData = Buffer.concat([
    createHash("sha256").update("localhost").digest(),
    Buffer.from([0x45, 0, 0, 0, 0]),
    Buffer.alloc(16),
    Buffer.from([0, id.length]),
    id,
    cbor(
      new Map<unknown, unknown>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(jwk.x ?? "", "base64url")],
        [-3, Buffer.from(jwk.y ?? "", "base64url")],
      ]),
    ),
  ]);
  return {
    id: id.toString("base64url"),
    rawId: id.toString("base64url"),
    type: "public-key",
    clientExtensionResults: {},
    response: {
      clientDataJSON: Buffer.from(
        JSON.stringify({
          type: "webauthn.create",
          challenge,
          origin: ORIGIN,
          crossOrigin: false,
        }),
      ).toString("base64url"),
      attestationObject: cbor(
        new Map<unknown, unknown>([
          ["fmt", "none"],
          ["attStmt", new Map()],
          ["authData", authData],
        ]),
      ).toString("base64url"),
      transports: ["internal"],
    },
  };
}

describe("passkeys", () => {
  const OPTIONS = "/api/auth/passkey/generate-register-options";

  const get = (path: string, headers: Record<string, string>) =>
    app.request(path, { headers: { origin: ORIGIN, ...headers } });

  /** The person signed in two days ago: past every "recent" window. */
  const ageSessions = (userId: string) =>
    db
      .update(schema.sessionTable)
      .set({ createdAt: new Date(Date.now() - 48 * 60 * 60_000) })
      .where(eq(schema.sessionTable.userId, userId));

  const confirm = (cookie: string, password: string) =>
    call(
      "POST",
      "/api/user/security/confirm-password",
      { cookie },
      { password },
    );

  async function addPasskey(cookie: string) {
    const options = await get(OPTIONS, { cookie });
    expect(options.status, await options.clone().text()).toBe(200);
    const { challenge } = (await options.json()) as { challenge: string };
    return authPost(
      app,
      "/passkey/verify-registration",
      { response: newPasskeyAnswer(challenge), name: "XS key" },
      { cookie: `${cookie}; ${issuedCookies(options)}` },
    );
  }

  it("offers the passkey routes to people only, never to an API key", async () => {
    const owner = await signUpWithSession(app, "xs-pk@example.com");
    const own = await createApiKey(owner.user);
    const list = "/api/auth/passkey/list-user-passkeys";
    const mine = await get(list, { cookie: owner.cookie });
    expect(mine.status).toBe(200);
    expect(await mine.json()).toEqual([]);
    for (const path of [list, OPTIONS]) {
      expect((await get(path, {})).status).toBe(401);
      // The person's own full key, on its own and beside their session: keys
      // are refused on every account route (utils/forward-to-auth.ts).
      for (const headers of [
        own.headers,
        { "x-api-key": own.key },
        { "x-api-key": own.key, cookie: owner.cookie },
      ]) {
        expect((await get(path, headers)).status).toBe(403);
      }
    }
    const options = await get(
      "/api/auth/passkey/generate-authenticate-options",
      {},
    );
    expect(options.status).toBe(200);
    expect(await options.json()).toMatchObject({
      challenge: expect.any(String),
      rpId: "localhost",
    });
  });

  it("adds and removes one only after a recent sign-in or a confirmed password", async () => {
    const notice = vi.spyOn(email, "sendPasskeyAddedEmail");
    await signUpWithSession(app, "xs-first-admin@example.com");
    // Not an instance admin: confirming works for everyone.
    const person = await signUpWithSession(app, "xs-person@example.com");
    const { cookie } = person;
    await ageSessions(person.user.id);

    const stale = await get(OPTIONS, { cookie });
    expect(stale.status).toBe(403);
    expect(await stale.json()).toMatchObject({ code: "REAUTH_REQUIRED" });
    const staleAnswer = await authPost(
      app,
      "/passkey/verify-registration",
      { response: newPasskeyAnswer("x") },
      { cookie },
    );
    expect(staleAnswer.status).toBe(403);

    const wrong = await confirm(cookie, "not my password");
    expect(wrong.status).toBe(403);
    expect(await wrong.json()).toMatchObject({ code: "INVALID_PASSWORD" });
    expect((await get(OPTIONS, { cookie })).status).toBe(403);

    expect((await confirm(cookie, PASSWORD)).status).toBe(200);
    const added = await addPasskey(cookie);
    expect(added.status, await added.clone().text()).toBe(200);
    const { id } = (await added.json()) as { id: string };
    await vi.waitFor(() =>
      expect(notice).toHaveBeenCalledWith(
        "xs-person@example.com",
        "A passkey was added to your Margaya account",
        expect.anything(),
      ),
    );

    // The window closes; removing asks again.
    await db.delete(schema.verificationTable);
    const refused = await authPost(
      app,
      "/passkey/delete-passkey",
      { id },
      { cookie },
    );
    expect(refused.status).toBe(403);
    const stored = () =>
      db
        .select({ id: passkeyTable.id })
        .from(passkeyTable)
        .where(eq(passkeyTable.userId, person.user.id));
    expect(await stored()).toHaveLength(1);
    expect((await confirm(cookie, PASSWORD)).status).toBe(200);
    const gone = await authPost(
      app,
      "/passkey/delete-passkey",
      { id },
      { cookie },
    );
    expect(gone.status, await gone.clone().text()).toBe(200);
    expect(await stored()).toHaveLength(0);
  });

  it("refuses an admin who is acting as the person", async () => {
    const admin = await signUpWithSession(app, "xs-imp-admin@example.com");
    const person = await signUpWithSession(app, "xs-imp-person@example.com");
    // A fresh session, but not the person's own.
    await db
      .update(schema.sessionTable)
      .set({ impersonatedBy: admin.user.id })
      .where(eq(schema.sessionTable.userId, person.user.id));
    const options = await get(OPTIONS, { cookie: person.cookie });
    expect(options.status).toBe(403);
    expect(await options.text()).not.toContain("REAUTH_REQUIRED");
    const removed = await authPost(
      app,
      "/passkey/delete-passkey",
      { id: "any" },
      { cookie: person.cookie },
    );
    expect(removed.status).toBe(403);
    expect((await confirm(person.cookie, PASSWORD)).status).toBe(403);
  });
});
