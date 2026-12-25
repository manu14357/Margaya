// Which server may be filled. The demo makes accounts with a password that
// everybody can read, so the rule is strict: when in doubt, refuse.

import { PEOPLE } from "../company.mjs";

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Whether an address is on this computer. No address at all is not. */
export function isLocal(address) {
  try {
    return LOCAL.has(new URL(address).hostname);
  } catch {
    return false;
  }
}

/**
 * Why this server must not be filled, or null. `web` and `ownApi` are the
 * addresses the server says it is known by: a public server also answers on
 * localhost, on its own machine or through a tunnel.
 */
export function refusal({ api, web, ownApi, hasUsers, allowRemote }) {
  const remote = [
    [api, `${api} is not on this computer.`],
    [web, `this server says people open it at ${web || "an unknown address"}.`],
    [
      ownApi,
      `this server says its API is at ${ownApi || "an unknown address"}.`,
    ],
  ].find(([address]) => !isLocal(address));
  if (!remote) return null;
  if (!allowRemote) {
    return `Refused: ${remote[1]}\nThe demo makes ${Object.keys(PEOPLE).length} accounts with a password everybody can read. Add --allow-remote only for a test server of your own.`;
  }
  if (!hasUsers) {
    return `Refused, also with --allow-remote: ${remote[1]}\nThis server has no account yet, and the first one becomes its instance admin. That must not be a demo account with a password everybody can read. Make your own account first, then run this again.`;
  }
  return null;
}

/** Reads something small from the server. Never follows it elsewhere. */
export async function readFrom(api, path) {
  const response = await fetch(new URL(path, api), { redirect: "error" });
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return response.json();
}
