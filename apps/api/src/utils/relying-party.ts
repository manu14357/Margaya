/**
 * The WebAuthn relying party for passkeys, from the web app's address. Kept
 * free of imports: signing a record needs it without the sign-in code.
 */
export function relyingParty(clientUrl: string) {
  try {
    const url = new URL(clientUrl);
    return { rpID: url.hostname, origin: `${url.protocol}//${url.host}` };
  } catch {
    return { rpID: "localhost", origin: null };
  }
}
