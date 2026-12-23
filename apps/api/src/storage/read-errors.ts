import { HTTPException } from "hono/http-exception";
import { InvalidStorageKeyError } from "./local";

// A stored file that can't be read now is not a file that is gone. A missing
// object answers 404; storage that doesn't answer (network, credentials,
// throttling, a full or unmounted disk) answers 503 with Retry-After, so a
// client tries again instead of telling people the file was deleted.

export const STORAGE_RETRY_SECONDS = 30;
export const STORAGE_DOWN =
  "File storage can't be reached right now; try again shortly";

type StorageFailure = {
  name?: unknown;
  code?: unknown;
  Code?: unknown;
  message?: unknown;
  $metadata?: { httpStatusCode?: unknown };
};

/** Whether a failed read means the object isn't there. */
export function isMissingObject(error: unknown): boolean {
  if (error instanceof InvalidStorageKeyError) return true;
  if (!error || typeof error !== "object") return false;
  const failure = error as StorageFailure;
  return (
    failure.name === "NoSuchKey" ||
    failure.name === "NotFound" ||
    failure.Code === "NoSuchKey" ||
    failure.code === "ENOENT" ||
    failure.code === "ENOTDIR" ||
    failure.code === "EISDIR" ||
    failure.$metadata?.httpStatusCode === 404 ||
    failure.message === "Storage object is missing." ||
    failure.message === "Storage object body is missing."
  );
}

export function storageUnavailable(): HTTPException {
  return new HTTPException(503, {
    res: new Response(STORAGE_DOWN, {
      status: 503,
      headers: {
        "Retry-After": String(STORAGE_RETRY_SECONDS),
        "Cache-Control": "no-store",
      },
    }),
  });
}

/** The answer for a failed read: 404 with `missing`, or 503 to retry. */
export function storageReadError(
  error: unknown,
  missing: string,
): HTTPException {
  if (error instanceof HTTPException) return error;
  return isMissingObject(error)
    ? new HTTPException(404, { message: missing })
    : storageUnavailable();
}
