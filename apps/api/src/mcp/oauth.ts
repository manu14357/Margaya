import { createHash, randomUUID } from "node:crypto";
import { createId } from "@paralleldrive/cuid2";
import db from "../database";
import { sessionTable } from "../database/schema";
import { MCP_OAUTH_TOKEN_PREFIX } from "../utils/mcp-oauth-token";
import {
  ClientMetadataError,
  isClientMetadataUrl,
  resolveClientMetadata,
} from "./client-metadata";
import { consumeState, getState, putState } from "./oauth-store";

type RegisteredClient = {
  clientId: string;
  redirectUris: string[];
  clientName?: string;
  issuedAt: number;
  /** Set for a Client ID Metadata Document client: who published it. */
  metadataHost?: string;
};

type AuthCode = {
  clientId: string;
  userId: string;
  codeChallenge: string;
  redirectUri: string;
  resource?: string;
};

export type AuthorizationRequest = {
  clientId: string;
  codeChallenge: string;
  redirectUri: string;
  state?: string;
  resource?: string;
};

// Clients re-register on invalid_client, so the TTL only bounds table growth.
const clientTtlMs = 30 * 24 * 60 * 60 * 1000;
const codeTtlMs = 5 * 60 * 1000;
const requestTtlMs = 10 * 60 * 1000;

/**
 * A registered client, or the client a metadata document URL describes
 * (fetched and checked; null when it can't be used).
 */
export async function getClient(
  clientId: string,
): Promise<RegisteredClient | null> {
  if (isClientMetadataUrl(clientId)) {
    try {
      return await resolveClientMetadata(clientId);
    } catch (error) {
      if (error instanceof ClientMetadataError) {
        console.warn("mcp oauth: client metadata rejected", {
          reason: error.reason,
        });
        return null;
      }
      throw error;
    }
  }
  // Registered ids are UUIDs; a long id was never registered.
  if (clientId.length > 128) return null;
  return getState<RegisteredClient>("client", clientId);
}

export async function registerClient(params: {
  redirectUris: string[];
  clientName?: string;
}): Promise<RegisteredClient> {
  const clientId = randomUUID();
  const client: RegisteredClient = {
    clientId,
    redirectUris: [...params.redirectUris],
    clientName: params.clientName,
    issuedAt: Math.floor(Date.now() / 1000),
  };
  await putState(
    "client",
    clientId,
    client,
    new Date(Date.now() + clientTtlMs),
  );
  return client;
}

export async function createAuthCode(
  params: AuthCode,
  requestId?: string,
): Promise<string> {
  const code = randomUUID();
  await putState(
    "code",
    code,
    params,
    new Date(Date.now() + codeTtlMs),
    requestId,
  );
  return code;
}

export async function createAuthorizationRequest(
  params: AuthorizationRequest,
): Promise<string> {
  const requestId = randomUUID();
  await putState(
    "request",
    requestId,
    params,
    new Date(Date.now() + requestTtlMs),
  );
  return requestId;
}

export async function getAuthorizationRequest(
  requestId: string,
): Promise<AuthorizationRequest | null> {
  return getState<AuthorizationRequest>("request", requestId);
}

export async function consumeAuthorizationRequest(
  requestId: string,
): Promise<AuthorizationRequest | null> {
  return consumeState<AuthorizationRequest>("request", requestId);
}

function base64url(buf: Buffer): string {
  return buf.toString("base64url");
}

function verifyPkce(codeVerifier: string, codeChallenge: string): boolean {
  const hash = createHash("sha256").update(codeVerifier).digest();
  return base64url(hash) === codeChallenge;
}

export async function exchangeCode(
  code: string,
  clientId: string,
  codeVerifier: string,
  redirectUri: string,
  resource?: string,
): Promise<{ accessToken: string; expiresIn: number } | null> {
  const stored = await consumeState<AuthCode>("code", code);
  if (!stored) return null;

  if (stored.clientId !== clientId) return null;
  if (stored.redirectUri !== redirectUri) return null;
  // The token request must name exactly the resource the authorization
  // named: dropping it on one side must not skip the check.
  if ((stored.resource ?? null) !== (resource ?? null)) return null;
  if (!verifyPkce(codeVerifier, stored.codeChallenge)) return null;

  // Prefixed so the API can tell an MCP client's token from a sign-in.
  const sessionToken = `${MCP_OAUTH_TOKEN_PREFIX}${randomUUID()}`;
  const expiresIn = 30 * 24 * 60 * 60;

  await db.insert(sessionTable).values({
    id: createId(),
    token: sessionToken,
    userId: stored.userId,
    expiresAt: new Date(Date.now() + expiresIn * 1000),
    userAgent: "Margaya MCP connection",
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  return { accessToken: sessionToken, expiresIn };
}
