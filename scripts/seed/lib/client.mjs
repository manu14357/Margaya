// A small HTTP client for the Margaya API: one signed-in person per Session.

import { randomUUID } from "node:crypto";

export class ApiError extends Error {
  constructor(method, path, status, text) {
    super(`${method} ${path} answered ${status}: ${readable(text)}`);
    this.status = status;
    this.text = text;
  }
}

function readable(text) {
  try {
    const body = JSON.parse(text);
    const issue = body.error?.issues?.[0] ?? body.issues?.[0];
    if (issue) return `${(issue.path ?? []).join(".")} ${issue.message}`.trim();
    if (body.problems?.length) {
      return body.problems.map((problem) => problem.message).join(" ");
    }
    const message = body.message ?? body.error;
    if (typeof message === "string") return message;
  } catch {
    // Not JSON: shown as it is.
  }
  return text.slice(0, 300) || "no details";
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const requests = { total: 0, writes: 0 };

export class Session {
  /** `target` is { apiURL, clientURL }. */
  constructor(target, person) {
    this.target = target;
    this.person = person;
    this.cookies = new Map();
    this.id = null;
  }

  get name() {
    return this.person.name;
  }

  async raw(method, path, body, { query, headers = {} } = {}) {
    const url = new URL(`/api${path}`, this.target.apiURL);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const binary = body instanceof Uint8Array;
    const init = {
      method,
      headers: {
        // The sign-in service refuses cookie writes from an unknown origin.
        Origin: this.target.clientURL,
        ...(body === undefined || binary
          ? {}
          : { "Content-Type": "application/json" }),
        // A retried create with the same key is answered, not repeated.
        ...(method === "POST" ? { "Idempotency-Key": randomUUID() } : {}),
        ...(this.cookies.size
          ? {
              Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
            }
          : {}),
        ...headers,
      },
      body:
        body === undefined ? undefined : binary ? body : JSON.stringify(body),
    };
    for (let attempt = 1; ; attempt += 1) {
      let response;
      const sent = Date.now();
      try {
        response = await fetch(url, init);
      } catch (error) {
        // A server that restarts is back within half a minute.
        if (attempt >= 8) {
          throw new Error(
            `${method} ${path}: the server did not answer (${error.cause?.code ?? error.message})`,
          );
        }
        await sleep(1500 * attempt);
        continue;
      }
      if (response.status === 429 && attempt < 12) {
        const wait = Number(response.headers.get("retry-after")) || 6;
        await response.arrayBuffer();
        await sleep(Math.min(wait, 60) * 1000);
        continue;
      }
      requests.total += 1;
      if (process.env.SEED_DEBUG && Date.now() - sent > 300) {
        console.error(`  ~ ${Date.now() - sent} ms ${method} ${path}`);
      }
      if (method !== "GET") requests.writes += 1;
      for (const line of response.headers.getSetCookie()) {
        const [pair] = line.split(";");
        const cut = pair.indexOf("=");
        const value = pair.slice(cut + 1).trim();
        if (value) this.cookies.set(pair.slice(0, cut).trim(), value);
        else this.cookies.delete(pair.slice(0, cut).trim());
      }
      const text = await response.text();
      return { ok: response.ok, status: response.status, text };
    }
  }

  async call(method, path, body, options) {
    const result = await this.raw(method, path, body, options);
    if (!result.ok)
      throw new ApiError(method, path, result.status, result.text);
    try {
      return result.text ? JSON.parse(result.text) : null;
    } catch {
      return result.text;
    }
  }

  get(path, query) {
    return this.call("GET", path, undefined, { query });
  }
}

/** The first array in an answer: lists come bare or under one key. */
export function rowsOf(body, key) {
  if (Array.isArray(body)) return body;
  if (key) {
    return key.split(".").reduce((value, part) => value?.[part], body) ?? [];
  }
  return Object.values(body ?? {}).find(Array.isArray) ?? [];
}
