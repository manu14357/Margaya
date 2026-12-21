import { describe, expect, it } from "vitest";
import { decodeScope, encodeScope } from "../../apps/api/src/api-key/scope";
import {
  authorizationServerMetadata,
  bearerChallenge,
  protectedResourceMetadata,
  resourceAudience,
  resourceMetadataUrl,
} from "../../apps/api/src/mcp/metadata";
import {
  MCP_READ_ONLY_PERMISSIONS,
  scopeAllowsWrite,
  scopeString,
} from "../../apps/api/src/mcp/scopes";
import {
  isMcpCallToken,
  isMcpClientToken,
  isMcpCredential,
  isMcpOAuthToken,
} from "../../apps/api/src/utils/mcp-oauth-token";

const base = "https://m.example";

describe("connection scopes", () => {
  it("write always includes read, and read is the default", () => {
    expect(scopeString(false)).toBe("margaya:read");
    expect(scopeString(true)).toBe("margaya:read margaya:write");
    expect(scopeAllowsWrite("margaya:read")).toBe(false);
    expect(scopeAllowsWrite("margaya:write")).toBe(true);
    expect(scopeAllowsWrite("margaya:read  margaya:write")).toBe(true);
    expect(scopeAllowsWrite("margaya:writer admin")).toBe(false);
    expect(scopeAllowsWrite(undefined)).toBe(false);
    expect(scopeAllowsWrite(null)).toBe(false);
    expect(scopeAllowsWrite("")).toBe(false);
  });

  it("a read-only connection has the rights of a read-only API key", () => {
    // Null would mean unlimited: a read-only connection must never be that.
    expect(MCP_READ_ONLY_PERMISSIONS).not.toBeNull();
    const actions = Object.values(MCP_READ_ONLY_PERMISSIONS ?? {}).flat();
    expect(actions.length).toBeGreaterThan(0);
    expect(actions.every((action) => action === "read")).toBe(true);
    expect(MCP_READ_ONLY_PERMISSIONS).toEqual(
      decodeScope(encodeScope({ access: "read" })).permissions,
    );
  });
});

describe("connection token prefixes", () => {
  it("tells the kinds apart", () => {
    expect(isMcpClientToken("mgyo_abc")).toBe(true);
    expect(isMcpClientToken("mgyr_abc")).toBe(true);
    expect(isMcpClientToken("mgyi_abc")).toBe(false);
    expect(isMcpCallToken("mgyi_abc")).toBe(true);
    expect(isMcpOAuthToken("mcpat_abc")).toBe(true);
    for (const token of ["mgyo_a", "mgyr_a", "mgyi_a", "mcpat_a"]) {
      expect(isMcpCredential(token)).toBe(true);
    }
    // An API key or a session token is none of them.
    for (const token of [
      "mgy_abc",
      "margaya_abc",
      "abc",
      "",
      null,
      undefined,
    ]) {
      expect(isMcpCredential(token)).toBe(false);
    }
  });
});

describe("resource audience", () => {
  it("only the A2A endpoint gives an A2A token", () => {
    expect(resourceAudience(undefined)).toBe("mcp");
    expect(resourceAudience(`${base}`)).toBe("mcp");
    expect(resourceAudience(`${base}/api`)).toBe("mcp");
    expect(resourceAudience(`${base}/api/mcp`)).toBe("mcp");
    expect(resourceAudience(`${base}/api/mcp/`)).toBe("mcp");
    expect(resourceAudience(`${base}/api/a2a`)).toBe("a2a");
    expect(resourceAudience(`${base}/api/a2a/`)).toBe("a2a");
    expect(resourceAudience("not a url")).toBe("mcp");
  });
});

describe("discovery documents", () => {
  it("describes each protected resource with its scopes", () => {
    for (const resource of ["mcp", "a2a"] as const) {
      const metadata = protectedResourceMetadata(base, resource);
      expect(metadata).toMatchObject({
        resource: `${base}/api/${resource}`,
        authorization_servers: [authorizationServerMetadata(base).issuer],
        scopes_supported: ["margaya:read", "margaya:write"],
        bearer_methods_supported: ["header"],
      });
      expect(metadata.resource_documentation).toMatch(
        new RegExp(`/core/integrations/${resource}$`),
      );
    }
  });

  it("lists exactly what the authorization server supports", () => {
    const metadata = authorizationServerMetadata(base);
    expect(metadata).toMatchObject({
      authorization_endpoint: `${base}/api/mcp/authorize`,
      token_endpoint: `${base}/api/mcp/token`,
      registration_endpoint: `${base}/api/mcp/register`,
      revocation_endpoint: `${base}/api/mcp/revoke`,
      scopes_supported: ["margaya:read", "margaya:write"],
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: [
        "none",
        "client_secret_basic",
        "client_secret_post",
      ],
      revocation_endpoint_auth_methods_supported: [
        "none",
        "client_secret_basic",
        "client_secret_post",
      ],
      authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: true,
    });
    expect(metadata.service_documentation).toMatch(
      /\/core\/integrations\/mcp$/,
    );
  });

  it("challenges with the metadata location and the scope to ask for", () => {
    const metadataUrl = resourceMetadataUrl("mcp");
    expect(metadataUrl).toMatch(
      /\/api\/\.well-known\/oauth-protected-resource\/api\/mcp$/,
    );
    expect(resourceMetadataUrl("a2a", base)).toBe(
      `${base}/api/.well-known/oauth-protected-resource/api/a2a`,
    );

    // No credential: no error code, only where to go and what to ask for.
    expect(bearerChallenge("mcp")).toBe(
      `Bearer scope="margaya:read", resource_metadata="${metadataUrl}"`,
    );
    expect(bearerChallenge("mcp", "invalid_token")).toBe(
      `Bearer error="invalid_token", scope="margaya:read", resource_metadata="${metadataUrl}"`,
    );
    const stepUp = bearerChallenge("a2a", "insufficient_scope");
    expect(stepUp).toContain('error="insufficient_scope"');
    expect(stepUp).toContain('scope="margaya:read margaya:write"');
    expect(stepUp).toContain(
      `resource_metadata="${resourceMetadataUrl("a2a")}"`,
    );
    expect(stepUp).toContain("error_description=");
  });
});
