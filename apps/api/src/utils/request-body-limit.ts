import type { Context, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";

// One ceiling for every request body the API reads. The bundled image's
// nginx stops bodies at 25 MB, but split-host and Helm installs reach the API
// directly, where a route without its own cap would parse whatever arrives.
// Bytes are counted as they stream in, so nothing is buffered to check them.
// Routes keep their own, tighter caps (boundedRequestBody); this is the floor
// under all of them.

/** Every route without a larger allowance below. */
export const DEFAULT_MAX_REQUEST_BYTES = 4 * 1024 * 1024;

/** File imports and AI attachments: each route caps itself lower. */
const LARGE_MAX_REQUEST_BYTES = 32 * 1024 * 1024;
const LARGE_PATHS = [
  "/api/external-import/",
  "/api/import-run/",
  "/api/jira-import/",
  "/api/task/import/",
  "/api/ai/ask",
  "/api/ai/capture/",
  "/api/ai/speech/",
  // Documents to read: the route caps the body at 20 MB.
  "/api/ai-extract/",
  // Request-form photos: the route caps the body at 24 MB.
  "/api/public-form/",
];

/** Git hosts' webhooks, read before their signature is checked. */
const WEBHOOK_MAX_REQUEST_BYTES = 25 * 1024 * 1024;
const WEBHOOK_PATHS = [
  "/api/github-integration/webhook",
  "/api/gitea-integration/webhook/",
];

/**
 * Bodies capped by settings the operator controls: direct uploads (the
 * approved file size) and inbound email (its configured message size).
 */
const OWN_LIMIT_PATHS = ["/api/storage/upload/", "/api/intake-email/inbound"];

class BodyTooLargeError extends Error {
  constructor() {
    super("Request body is too large");
    this.name = "BodyTooLargeError";
  }
}

const tooLarge = () =>
  new HTTPException(413, { message: "Request body is too large" });

/** Whether an error (or what caused it) is the stream outgrowing its cap. */
function isTooLarge(error: unknown): boolean {
  for (let current = error, depth = 0; current && depth < 5; depth++) {
    if (current instanceof BodyTooLargeError) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/** Wraps the body; the returned check says whether it outgrew maxBytes. */
function limitBody(c: Context, maxBytes: number): () => boolean {
  const body = c.req.raw.body;
  if (!body) return () => false;
  const declared = Number(c.req.header("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    void body.cancel().catch(() => {});
    throw tooLarge();
  }
  const reader = body.getReader();
  let seen = 0;
  let exceeded = false;
  // A wrapper that passes cancellation through, so a route that stops
  // reading early (its own tighter cap) releases the client's stream too.
  const limited = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      seen += value.byteLength;
      if (seen > maxBytes) {
        exceeded = true;
        void reader.cancel().catch(() => {});
        controller.error(new BodyTooLargeError());
        return;
      }
      controller.enqueue(value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
  c.req.raw = new Request(c.req.raw, {
    body: limited,
    duplex: "half",
  } as RequestInit);
  return () => exceeded;
}

const matches = (path: string, prefixes: string[]) =>
  prefixes.some((prefix) => path.startsWith(prefix));

function maxBytesFor(path: string): number | null {
  if (matches(path, OWN_LIMIT_PATHS)) return null;
  if (matches(path, WEBHOOK_PATHS)) return WEBHOOK_MAX_REQUEST_BYTES;
  if (matches(path, LARGE_PATHS)) return LARGE_MAX_REQUEST_BYTES;
  return DEFAULT_MAX_REQUEST_BYTES;
}

export function requestBodyLimit(): MiddlewareHandler {
  return async (c, next) => {
    const maxBytes = maxBytesFor(new URL(c.req.url).pathname);
    if (maxBytes === null) return next();
    const exceeded = limitBody(c, maxBytes);
    try {
      await next();
    } catch (error) {
      if (exceeded() || isTooLarge(error)) throw tooLarge();
      throw error;
    }
    // Some routes (Better Auth's) turn the read error into their own 500.
    if (exceeded()) c.res = c.text("Request body is too large", 413);
  };
}
