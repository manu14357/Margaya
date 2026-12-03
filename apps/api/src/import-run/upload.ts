import { createWriteStream } from "node:fs";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";

// An import's file is streamed to a private temp folder of this instance, so
// its size never sits in memory and the parsers can read it in pieces. The
// folder is removed when the run ends; a crash leaves it for the sweep.

const TEMP_PREFIX = "margaya-import-";
const IDLE_TIMEOUT_MS = 30_000;
const ABANDONED_AFTER_MS = 6 * 60 * 60 * 1000;

export type ReceivedUpload = {
  path: string;
  size: number;
  /** Removes the file and its folder; safe to call more than once. */
  dispose: () => Promise<void>;
};

/**
 * Writes the request body to a temp file, counting bytes as they arrive:
 * 413 past `maxBytes`, 400 for an empty body, 408 when the client stalls.
 */
export async function receiveUpload(
  c: Context,
  maxBytes: number,
): Promise<ReceivedUpload> {
  const body = c.req.raw.body;
  const declared = Number(c.req.header("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    void body?.cancel().catch(() => {});
    throw new HTTPException(413, { message: "The file is too large" });
  }
  if (!body) throw new HTTPException(400, { message: "No file was sent" });

  const folder = await mkdtemp(join(tmpdir(), TEMP_PREFIX));
  const path = join(folder, "upload");
  const dispose = () => rm(folder, { recursive: true, force: true });
  const reader = body.getReader();
  const file = createWriteStream(path, { flags: "wx", mode: 0o600 });
  let size = 0;
  try {
    for (;;) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const chunk = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(new HTTPException(408, { message: "Upload timed out" })),
            IDLE_TIMEOUT_MS,
          );
        }),
      ]).finally(() => clearTimeout(timer));
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maxBytes) {
        throw new HTTPException(413, { message: "The file is too large" });
      }
      if (!file.write(chunk.value)) {
        await new Promise<void>((resolve, reject) => {
          file.once("drain", resolve);
          file.once("error", reject);
        });
      }
    }
    await new Promise<void>((resolve, reject) => {
      file.once("error", reject);
      file.end(resolve);
    });
    if (size === 0)
      throw new HTTPException(400, { message: "The file is empty" });
    return { path, size, dispose };
  } catch (error) {
    void reader.cancel().catch(() => {});
    file.destroy();
    await dispose().catch(() => undefined);
    throw error;
  }
}

/** Removes upload folders a crashed run of this instance left behind. */
export async function sweepAbandonedImportUploads(now = Date.now()) {
  let removed = 0;
  const names = await readdir(tmpdir()).catch(() => [] as string[]);
  for (const name of names) {
    if (!name.startsWith(TEMP_PREFIX)) continue;
    const folder = join(tmpdir(), name);
    const info = await stat(folder).catch(() => null);
    if (!info?.isDirectory() || now - info.mtimeMs < ABANDONED_AFTER_MS) {
      continue;
    }
    await rm(folder, { recursive: true, force: true }).catch(() => undefined);
    removed += 1;
  }
  return removed;
}
