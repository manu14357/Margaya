// Every request this package makes goes through here. Two rules hold for
// all of them: a redirect is never followed, so a credential cannot be
// carried to another address, and an answer is read up to a ceiling, so one
// oversized body cannot fill memory or a model's context.

export const REQUEST_TIMEOUT_MS = 10_000;
export const MAX_API_RESPONSE_BYTES = 8 * 1024 * 1024;
export const MAX_AUTH_RESPONSE_BYTES = 64 * 1024;

function originOf(value: string | null, base: string): string | null {
  if (!value) return null;
  try {
    return new URL(value, base).origin;
  } catch {
    return null;
  }
}

/**
 * `fetch` with a time limit and without redirects. A redirect answer is an
 * error that names where the server pointed, so the person can fix
 * `MARGAYA_API_URL` instead of the key following it.
 */
export async function fetchNoRedirect(
  url: string,
  init: RequestInit = {},
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = init.signal
    ? AbortSignal.any([init.signal, timeout])
    : timeout;
  const res = await fetch(url, { ...init, signal, redirect: "manual" });
  if (
    res.type === "opaqueredirect" ||
    (res.status >= 300 && res.status < 400)
  ) {
    void res.body?.cancel().catch(() => {});
    const target = originOf(res.headers.get("location"), url);
    throw new Error(
      `${new URL(url).origin} answered with a redirect${target ? ` to ${target}` : ""}. Redirects are not followed, so the credential stays with the address you set: point MARGAYA_API_URL at the address that answers directly.`,
    );
  }
  return res;
}

/** The response body as text, or an error once it passes `maxBytes`. */
export async function readBounded(
  res: Response,
  maxBytes: number,
  label: string,
): Promise<string> {
  const tooLarge = () =>
    new Error(
      `${label}: the answer is larger than ${Math.round(maxBytes / 1024)} KB and was not read; narrow the request (a filter, a smaller limit or one project)`,
    );
  if (Number(res.headers.get("content-length")) > maxBytes) {
    void res.body?.cancel().catch(() => {});
    throw tooLarge();
  }
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      void reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** The body as JSON within `maxBytes`; null when it is not JSON. */
export async function readBoundedJson(
  res: Response,
  maxBytes: number,
  label: string,
): Promise<unknown> {
  const text = await readBounded(res, maxBytes, label);
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
