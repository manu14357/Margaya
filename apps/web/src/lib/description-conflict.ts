import type { EditConflict } from "@/components/task/task-edit-saves";
import { HttpError } from "./http-error";

/** The conflict a refused description save tells about, else null. */
export function descriptionConflictOf(error: unknown): EditConflict | null {
  if (!(error instanceof HttpError) || error.status !== 409) return null;
  try {
    const body = JSON.parse(error.message) as {
      code?: unknown;
      description?: unknown;
      changedBy?: { id: string; name: string } | null;
      changedAt?: string | null;
    };
    return body.code === "DESCRIPTION_CHANGED" &&
      typeof body.description === "string"
      ? {
          theirs: body.description,
          by: body.changedBy ?? null,
          at: body.changedAt ?? null,
        }
      : null;
  } catch {
    // Another 409 (a locked task) answers in plain text.
    return null;
  }
}
