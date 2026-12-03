import { createHash } from "node:crypto";
import { HTTPException } from "hono/http-exception";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const grants: Array<Record<string, unknown>> = [];
  const getSession = vi.fn(async ({ headers }: { headers: Headers }) => {
    const sent = new Headers(headers);
    const cookie = sent.get("cookie") ?? "";
    if (cookie.includes("victim_session=1")) {
      return {
        user: { id: "victim-user" },
        session: { token: "victim-cookie-token" },
      };
    }
    // Better Auth answers an API key with a session of its owner.
    if (sent.get("x-api-key")) {
      return {
        user: { id: "victim-user" },
        session: { token: "api-key-session" },
      };
    }
    if (cookie.includes("legacy_connection=1")) {
      return {
        user: { id: "victim-user" },
        session: { token: "mcpat_old-connection" },
      };
    }
    return null;
  });
  const createMcpGrant = vi.fn(async (grant: Record<string, unknown>) => {
    grants.push(grant);
    return {
      accessToken: "mgyo_access",
      refreshToken: "mgyr_refresh",
      expiresIn: 3600,
      scope: grant.write ? "margaya:read margaya:write" : "margaya:read",
    };
  });
  const refreshMcpGrant = vi.fn();
  const revokeMcpToken = vi.fn(async () => {});
  return {
    createMcpGrant,
    getSession,
    grants,
    refreshMcpGrant,
    revokeMcpToken,
  };
});

vi.mock("../../apps/api/src/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));

vi.mock("../../apps/api/src/database", () => ({ default: {} }));

vi.mock("../../apps/api/src/mcp/tokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/api/src/mcp/tokens")>()),
  createMcpGrant: mocks.createMcpGrant,
  refreshMcpGrant: mocks.refreshMcpGrant,
  revokeMcpToken: mocks.revokeMcpToken,
}));

vi.mock("../../apps/api/src/mcp/tools", () => ({
  registerMcpTools: vi.fn(),
}));

vi.mock("../../apps/api/src/mcp/oauth-store", () => {
  const rows = new Map<string, { payload: unknown; expiresAt: Date }>();
  const keyOf = (kind: string, key: string) => `${kind}:${key}`;
  return {
    putState: async (
      kind: string,
      key: string,
      payload: unknown,
      expiresAt: Date,
      requestId?: string,
    ) => {
      if (requestId) {
        if (!rows.delete(keyOf("request", requestId)))
          throw new HTTPException(404);
      }
      rows.set(keyOf(kind, key), { payload, expiresAt });
    },
    getState: async (kind: string, key: string) => {
      const row = rows.get(keyOf(kind, key));
      if (!row) return null;
      if (row.expiresAt.getTime() < Date.now()) return null;
      return row.payload;
    },
    consumeState: async (kind: string, key: string) => {
      const row = rows.get(keyOf(kind, key));
      rows.delete(keyOf(kind, key));
      if (!row) return null;
      if (row.expiresAt.getTime() < Date.now()) return null;
      return row.payload;
    },
    deleteExpiredStates: async () => {
      const now = Date.now();
      for (const [key, row] of rows) {
        if (row.expiresAt.getTime() < now) rows.delete(key);
      }
    },
  };
});

import mcpRoutes from "../../apps/api/src/mcp";
import { clearClientMetadataCache } from "../../apps/api/src/mcp/client-metadata";
import {
  createAuthorizationRequest,
  getAuthorizationRequest,
} from "../../apps/api/src/mcp/oauth";

const clientUrl = process.env.MARGAYA_CLIENT_URL || "http://localhost:5173";
const clientOrigin = new URL(clientUrl).origin;

function challengeFor(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

async function registerClient(redirectUri: string) {
  const response = await mcpRoutes.request("/mcp/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Test MCP client",
      redirect_uris: [redirectUri],
    }),
  });
  expect(response.status).toBe(200);
  return (await response.json()) as { client_id: string };
}

function buildAuthorizeUrl(
  clientId: string,
  redirectUri: string,
  verifier: string,
  state: string | undefined = "client-state",
  extra: Record<string, string> = {},
) {
  const url = new URL("http://api.local/mcp/authorize");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("code_challenge", challengeFor(verifier));
  url.searchParams.set("code_challenge_method", "S256");
  if (state !== undefined) url.searchParams.set("state", state);
  for (const [name, value] of Object.entries(extra)) {
    url.searchParams.set(name, value);
  }
  return url;
}

async function decideAuthorization(params: {
  clientId: string;
  redirectUri: string;
  verifier: string;
  approved: boolean;
  state?: string;
  write?: boolean;
  extra?: Record<string, string>;
}) {
  const authorizeUrl = buildAuthorizeUrl(
    params.clientId,
    params.redirectUri,
    params.verifier,
    params.state,
    params.extra,
  );
  const authorize = await mcpRoutes.request(authorizeUrl.toString(), {
    redirect: "manual",
  });
  expect(authorize.status).toBe(302);
  const consentUrl = new URL(authorize.headers.get("location") ?? "");
  const requestId = consentUrl.searchParams.get("request_id");
  expect(requestId).toBeTruthy();

  const decision = await mcpRoutes.request(
    `/mcp/authorize/request/${requestId}`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: "victim_session=1",
        origin: clientOrigin,
      },
      body: JSON.stringify({
        approved: params.approved,
        ...(params.write === undefined ? {} : { write: params.write }),
      }),
    },
  );
  expect(decision.status).toBe(200);
  const body = (await decision.json()) as { redirect: string };
  return new URL(body.redirect);
}

function redeemCode(params: {
  code: string;
  clientId: string;
  redirectUri: string;
  verifier: string;
  resource?: string;
}) {
  return mcpRoutes.request("/mcp/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: params.code,
      client_id: params.clientId,
      redirect_uri: params.redirectUri,
      code_verifier: params.verifier,
      ...(params.resource ? { resource: params.resource } : {}),
    }),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  clearClientMetadataCache();
});

describe("MCP OAuth security", () => {
  it("rejects empty and unsafe redirect URI registrations", async () => {
    const empty = await mcpRoutes.request("/mcp/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: [] }),
    });
    expect(empty.status).toBe(400);

    const remoteHttp = await mcpRoutes.request("/mcp/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        redirect_uris: ["http://attacker.example/callback"],
      }),
    });
    expect(remoteHttp.status).toBe(400);
  });

  it("accepts registration metadata that asks for refresh tokens", async () => {
    const response = await mcpRoutes.request("/mcp/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Claude",
        redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        client_uri: "https://claude.ai",
      }),
    });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
  });

  it("returns RFC 7591 JSON errors for invalid registration metadata", async () => {
    const missingGrant = await mcpRoutes.request("/mcp/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        redirect_uris: ["https://client.example/callback"],
        grant_types: ["refresh_token"],
      }),
    });
    expect(missingGrant.status).toBe(400);
    await expect(missingGrant.json()).resolves.toMatchObject({
      error: "invalid_client_metadata",
    });

    const badRedirect = await mcpRoutes.request("/mcp/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        redirect_uris: ["http://attacker.example/callback"],
      }),
    });
    expect(badRedirect.status).toBe(400);
    await expect(badRedirect.json()).resolves.toMatchObject({
      error: "invalid_redirect_uri",
    });
  });

  it("returns RFC 6749 JSON errors for malformed authorization requests", async () => {
    const response = await mcpRoutes.request(
      "/mcp/authorize?response_type=code&client_id=x&redirect_uri=https%3A%2F%2Fclient.example%2Fcb&code_challenge=abc&code_challenge_method=plain",
      { redirect: "manual" },
    );
    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toContain("application/json");
    await expect(response.json()).resolves.toMatchObject({
      error: "invalid_request",
    });
  });

  it("requires an exact registered redirect URI", async () => {
    const registeredRedirect = "https://client.example/callback";
    const client = await registerClient(registeredRedirect);
    const authorizeUrl = buildAuthorizeUrl(
      client.client_id,
      "https://attacker.example/collect",
      "verifier-for-redirect-check",
    );

    const response = await mcpRoutes.request(authorizeUrl.toString(), {
      redirect: "manual",
    });
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "invalid_redirect_uri",
    });
  });

  it("requires explicit same-origin approval before issuing a code", async () => {
    const redirectUri = "https://client.example/callback";
    const verifier = "attacker-known-verifier-1234567890";
    const client = await registerClient(redirectUri);
    const authorizeUrl = buildAuthorizeUrl(
      client.client_id,
      redirectUri,
      verifier,
    );

    const authorize = await mcpRoutes.request(authorizeUrl.toString(), {
      headers: { cookie: "victim_session=1" },
      redirect: "manual",
    });
    expect(authorize.status).toBe(302);
    const consentUrl = new URL(authorize.headers.get("location") ?? "");
    expect(consentUrl.origin).toBe(clientOrigin);
    expect(consentUrl.pathname).toBe("/mcp/authorize");
    expect(consentUrl.searchParams.has("code")).toBe(false);
    expect(mocks.getSession).not.toHaveBeenCalled();

    const requestId = consentUrl.searchParams.get("request_id");
    expect(requestId).toBeTruthy();

    const crossOriginDecision = await mcpRoutes.request(
      `/mcp/authorize/request/${requestId}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: "victim_session=1",
          origin: "https://attacker.example",
        },
        body: JSON.stringify({ approved: true }),
      },
    );
    expect(crossOriginDecision.status).toBe(403);

    const unauthenticatedDecision = await mcpRoutes.request(
      `/mcp/authorize/request/${requestId}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: clientOrigin,
        },
        body: JSON.stringify({ approved: true }),
      },
    );
    expect(unauthenticatedDecision.status).toBe(401);

    const approval = await mcpRoutes.request(
      `/mcp/authorize/request/${requestId}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: "victim_session=1",
          origin: clientOrigin,
        },
        body: JSON.stringify({ approved: true }),
      },
    );
    expect(approval.status).toBe(200);
    const approvalBody = (await approval.json()) as { redirect: string };
    const callback = new URL(approvalBody.redirect);
    expect(callback.origin + callback.pathname).toBe(redirectUri);
    expect(callback.searchParams.get("state")).toBe("client-state");
    const code = callback.searchParams.get("code");
    expect(code).toBeTruthy();

    const token = await mcpRoutes.request("/mcp/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: code ?? "",
        client_id: client.client_id,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }),
    });
    expect(token.status).toBe(200);
    expect(token.headers.get("cache-control")).toBe("no-store");
    await expect(token.json()).resolves.toEqual({
      access_token: "mgyo_access",
      token_type: "bearer",
      expires_in: 3600,
      refresh_token: "mgyr_refresh",
      scope: "margaya:read",
    });
    // Read-only, for the MCP endpoint, and marked as an app nobody checked.
    expect(mocks.grants.at(-1)).toMatchObject({
      userId: "victim-user",
      clientId: client.client_id,
      clientName: "Test MCP client",
      clientHost: undefined,
      resource: "mcp",
      write: false,
    });

    const replay = await mcpRoutes.request(
      `/mcp/authorize/request/${requestId}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: "victim_session=1",
          origin: clientOrigin,
        },
        body: JSON.stringify({ approved: true }),
      },
    );
    expect(replay.status).toBe(404);
  });

  it("lets only a signed-in browser session approve a request", async () => {
    const redirectUri = "https://client.example/consent-guard";
    const client = await registerClient(redirectUri);
    const authorize = await mcpRoutes.request(
      buildAuthorizeUrl(
        client.client_id,
        redirectUri,
        "consent-guard-verifier",
      ).toString(),
      { redirect: "manual" },
    );
    const requestId = new URL(
      authorize.headers.get("location") ?? "",
    ).searchParams.get("request_id");
    const decide = (headers: Record<string, string>) =>
      mcpRoutes.request(`/mcp/authorize/request/${requestId}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: clientOrigin,
          ...headers,
        },
        body: JSON.stringify({ approved: true, write: true }),
      });
    const grantsBefore = mocks.grants.length;

    // An API key, a connection token and a legacy connection session all
    // stand for the person, but none of them may approve a new connection.
    expect((await decide({ "x-api-key": "any-api-key" })).status).toBe(401);
    for (const token of ["mgyo_a", "mgyr_b", "mgyi_c", "mcpat_d"]) {
      const refused = await decide({
        authorization: `Bearer ${token}`,
        cookie: "victim_session=1",
      });
      expect(refused.status).toBe(401);
    }
    expect((await decide({ cookie: "legacy_connection=1" })).status).toBe(401);
    expect(mocks.grants).toHaveLength(grantsBefore);

    // The request is still there for the person's own browser.
    expect((await decide({ cookie: "victim_session=1" })).status).toBe(200);
  });

  it("gives write access only when the person ticks it", async () => {
    const redirectUri = "https://client.example/scopes";
    const client = await registerClient(redirectUri);
    const connect = async (
      verifier: string,
      options: { write?: boolean; extra?: Record<string, string> },
    ) => {
      const callback = await decideAuthorization({
        clientId: client.client_id,
        redirectUri,
        verifier,
        approved: true,
        ...options,
      });
      const token = await redeemCode({
        code: callback.searchParams.get("code") ?? "",
        clientId: client.client_id,
        redirectUri,
        verifier,
        resource: options.extra?.resource,
      });
      expect(token.status).toBe(200);
      return mocks.grants.at(-1);
    };

    // Asking for write is not enough.
    const asked = await connect("asked-for-write-verifier", {
      extra: { scope: "margaya:read margaya:write" },
    });
    expect(asked).toMatchObject({ write: false, resource: "mcp" });

    const ticked = await connect("ticked-write-verifier", { write: true });
    expect(ticked).toMatchObject({ write: true });

    const a2a = await connect("a2a-verifier", {
      extra: { resource: "http://localhost:1337/api/a2a" },
    });
    expect(a2a).toMatchObject({ write: false, resource: "a2a" });
  });

  it("tells the consent page what the request is for", async () => {
    const redirectUri = "https://client.example/details";
    const client = await registerClient(redirectUri);
    const authorize = await mcpRoutes.request(
      buildAuthorizeUrl(
        client.client_id,
        redirectUri,
        "details-verifier",
        "s",
        { scope: "margaya:write" },
      ).toString(),
      { redirect: "manual" },
    );
    const requestId = new URL(
      authorize.headers.get("location") ?? "",
    ).searchParams.get("request_id");
    const details = await mcpRoutes.request(
      `/mcp/authorize/request/${requestId}`,
    );
    expect(details.status).toBe(200);
    await expect(details.json()).resolves.toEqual({
      client_name: "Test MCP client",
      redirect_uri: redirectUri,
      resource: "mcp",
      write_requested: true,
    });
  });

  it("validates token and revocation requests before touching a grant", async () => {
    const post = (path: string, body: Record<string, string>) =>
      mcpRoutes.request(path, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(body),
      });
    const errorOf = async (response: Response) => {
      expect(response.status).toBe(400);
      expect(response.headers.get("cache-control")).toBe("no-store");
      return ((await response.json()) as { error: string }).error;
    };

    expect(
      await errorOf(
        await post("/mcp/token", { grant_type: "password", client_id: "c" }),
      ),
    ).toBe("unsupported_grant_type");
    expect(
      await errorOf(
        await post("/mcp/token", {
          grant_type: "refresh_token",
          client_id: "c",
        }),
      ),
    ).toBe("invalid_request");
    expect(
      await errorOf(
        await post("/mcp/token", {
          grant_type: "refresh_token",
          client_id: "c",
          refresh_token: "mgyr_x",
          resource: "http://localhost:1337/api/task",
        }),
      ),
    ).toBe("invalid_target");
    expect(mocks.refreshMcpGrant).not.toHaveBeenCalled();

    mocks.refreshMcpGrant.mockResolvedValueOnce({
      ok: false,
      error: "invalid_grant",
    });
    expect(
      await errorOf(
        await post("/mcp/token", {
          grant_type: "refresh_token",
          client_id: "c",
          refresh_token: "mgyr_x",
        }),
      ),
    ).toBe("invalid_grant");
    expect(mocks.refreshMcpGrant).toHaveBeenLastCalledWith({
      refreshToken: "mgyr_x",
      clientId: "c",
      scope: undefined,
      resource: undefined,
    });

    expect(await errorOf(await post("/mcp/revoke", { token: "mgyr_x" }))).toBe(
      "invalid_request",
    );
    const revoked = await post("/mcp/revoke", {
      token: "mgyr_x",
      client_id: "c",
    });
    expect(revoked.status).toBe(200);
    expect(await revoked.text()).toBe("");
    expect(mocks.revokeMcpToken).toHaveBeenCalledWith("mgyr_x", "c");
  });

  it("connects a client that names itself with a metadata document", async () => {
    const clientId = "https://client.example/oauth/metadata.json";
    const redirectUri = "http://127.0.0.1:3000/callback";
    vi.stubEnv("MARGAYA_ALLOW_PRIVATE_WEBHOOK_DESTINATIONS", "true");
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            client_id: clientId,
            client_name: "Example client",
            redirect_uris: [redirectUri],
            token_endpoint_auth_method: "none",
          }),
          { headers: { "content-type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    // The redirect must be one the document lists.
    const elsewhere = await mcpRoutes.request(
      buildAuthorizeUrl(
        clientId,
        "http://127.0.0.1:3000/other",
        "document-verifier",
      ).toString(),
      { redirect: "manual" },
    );
    expect(elsewhere.status).toBe(400);
    await expect(elsewhere.json()).resolves.toMatchObject({
      error: "invalid_redirect_uri",
    });

    const authorize = await mcpRoutes.request(
      buildAuthorizeUrl(clientId, redirectUri, "document-verifier").toString(),
      { redirect: "manual" },
    );
    expect(authorize.status).toBe(302);
    const requestId = new URL(
      authorize.headers.get("location") ?? "",
    ).searchParams.get("request_id");
    const details = await mcpRoutes.request(
      `/mcp/authorize/request/${requestId}`,
    );
    await expect(details.json()).resolves.toEqual({
      client_name: "Example client",
      client_metadata_host: "client.example",
      redirect_uri: redirectUri,
      resource: "mcp",
      write_requested: false,
    });

    const decision = await mcpRoutes.request(
      `/mcp/authorize/request/${requestId}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: "victim_session=1",
          origin: clientOrigin,
        },
        body: JSON.stringify({ approved: true }),
      },
    );
    expect(decision.status).toBe(200);
    const callback = new URL(
      ((await decision.json()) as { redirect: string }).redirect,
    );

    // PKCE holds for these clients as for registered ones.
    const wrongVerifier = await redeemCode({
      code: callback.searchParams.get("code") ?? "",
      clientId,
      redirectUri,
      verifier: "not-the-verifier",
    });
    expect(wrongVerifier.status).toBe(400);

    const again = await decideAuthorization({
      clientId,
      redirectUri,
      verifier: "document-verifier-2",
      approved: true,
    });
    const token = await redeemCode({
      code: again.searchParams.get("code") ?? "",
      clientId,
      redirectUri,
      verifier: "document-verifier-2",
    });
    expect(token.status).toBe(200);
    expect(mocks.grants.at(-1)).toMatchObject({
      clientId,
      clientName: "Example client",
      clientHost: "client.example",
      write: false,
    });
    // One fetch served every step.
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("refuses a metadata document that cannot be used", async () => {
    vi.stubEnv("MARGAYA_ALLOW_PRIVATE_WEBHOOK_DESTINATIONS", "true");
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              client_id: "https://other.example/metadata.json",
              client_name: "Pretender",
              redirect_uris: ["http://127.0.0.1:3000/callback"],
            }),
            { headers: { "content-type": "application/json" } },
          ),
      ),
    );
    const response = await mcpRoutes.request(
      buildAuthorizeUrl(
        "https://client.example/pretender.json",
        "http://127.0.0.1:3000/callback",
        "pretender-verifier",
      ).toString(),
      { redirect: "manual" },
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "invalid_client",
    });
  });

  it("preserves an explicitly empty state value", async () => {
    const redirectUri = "https://client.example/empty-state";
    const client = await registerClient(redirectUri);
    const callback = await decideAuthorization({
      clientId: client.client_id,
      redirectUri,
      verifier: "empty-state-verifier",
      approved: false,
      state: "",
    });

    expect(callback.searchParams.get("error")).toBe("access_denied");
    expect(callback.searchParams.has("state")).toBe(true);
    expect(callback.searchParams.get("state")).toBe("");
  });

  it("consumes an authorization code after a failed redemption attempt", async () => {
    const redirectUri = "https://client.example/single-use";
    const verifier = "single-use-verifier";
    const client = await registerClient(redirectUri);
    const callback = await decideAuthorization({
      clientId: client.client_id,
      redirectUri,
      verifier,
      approved: true,
    });
    const code = callback.searchParams.get("code") ?? "";

    const redeem = (codeVerifier: string) =>
      mcpRoutes.request("/mcp/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: client.client_id,
          redirect_uri: redirectUri,
          code_verifier: codeVerifier,
        }),
      });

    expect((await redeem("incorrect-verifier")).status).toBe(400);
    expect((await redeem(verifier)).status).toBe(400);
  });

  it("sweeps expired authorization requests when creating a new one", async () => {
    const now = Date.now();
    vi.useFakeTimers();
    try {
      vi.setSystemTime(now);
      const expiredRequestId = await createAuthorizationRequest({
        clientId: "client-expired",
        redirectUri: "https://client.example/expired",
        codeChallenge: "challenge",
      });

      vi.setSystemTime(now + 10 * 60 * 1000 + 1);
      await createAuthorizationRequest({
        clientId: "client-current",
        redirectUri: "https://client.example/current",
        codeChallenge: "challenge",
      });

      await expect(
        getAuthorizationRequest(expiredRequestId),
      ).resolves.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
