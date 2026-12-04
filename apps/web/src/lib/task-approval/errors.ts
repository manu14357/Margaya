import { HttpError } from "@/lib/http-error";

/**
 * The API's explanation when it refuses a task write because the task is
 * locked or its target column needs an approval record (409). Other
 * failures return null, so callers keep their usual message.
 */
export function blockedWriteMessage(error: unknown): string | null {
  return error instanceof HttpError &&
    error.status === 409 &&
    error.message.trim() !== ""
    ? error.message
    : null;
}
