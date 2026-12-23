import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// The context token an extension's frame receives: a compact HS256 JWT
// signed with the extension's own secret, so the extension (and only it)
// can check who opened it and where. It holds ids only: no name, email,
// role or secret. It lives five minutes; the frame asks for a new one by
// reopening.

export const EXTENSION_TOKEN_TTL_SECONDS = 5 * 60;

export type ExtensionTokenClaims = {
  iss: string;
  aud: string;
  sub: string;
  workspace_id: string;
  project_id: string | null;
  task_id: string | null;
  placement: string;
  iat: number;
  exp: number;
  jti: string;
};

const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

export function signExtensionToken(
  claims: Omit<ExtensionTokenClaims, "iat" | "exp" | "jti">,
  secret: string,
  now: Date = new Date(),
): { token: string; claims: ExtensionTokenClaims } {
  const iat = Math.floor(now.getTime() / 1000);
  const full: ExtensionTokenClaims = {
    ...claims,
    iat,
    exp: iat + EXTENSION_TOKEN_TTL_SECONDS,
    jti: randomBytes(12).toString("base64url"),
  };
  const head = `${encode({ alg: "HS256", typ: "JWT" })}.${encode(full)}`;
  const signature = createHmac("sha256", secret).update(head).digest();
  return { token: `${head}.${signature.toString("base64url")}`, claims: full };
}

/**
 * Checks a token the way an extension would (signature, then expiry).
 * Margaya itself never accepts these tokens; this is for tests and for the
 * example in the docs.
 */
export function verifyExtensionToken(
  token: string,
  secret: string,
  now: Date = new Date(),
): ExtensionTokenClaims | null {
  const [header, body, signature] = token.split(".");
  if (!header || !body || !signature) return null;
  const expected = createHmac("sha256", secret)
    .update(`${header}.${body}`)
    .digest();
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }
  try {
    const claims = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as ExtensionTokenClaims;
    if (claims.exp <= Math.floor(now.getTime() / 1000)) return null;
    return claims;
  } catch {
    return null;
  }
}
