import { HTTPException } from "hono/http-exception";
import type { InternalApi } from "../ai-build/dispatch";
import { type BulkField, LISTS, type ListKey } from "./lists";

// Bulk "change one field": the same value for chosen rows, sent to each
// record's own update route one row after another, as the caller. A row the
// caller may not change, or whose state refuses the change, fails on its own
// and says why; the others still change. Nothing is skipped silently.

export const MAX_BULK_ROWS = 100;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export type BulkRowResult =
  | { id: string; ok: true }
  | { id: string; ok: false; status: number; message: string };

export type BulkPlan = { list: ListKey; name: string; field: BulkField };

/** The field, or 400 when the list has no such bulk field. */
export function bulkField(list: ListKey, name: string): BulkPlan {
  const field = Object.hasOwn(LISTS[list].bulk, name)
    ? LISTS[list].bulk[name]
    : undefined;
  if (!field) {
    throw new HTTPException(400, {
      message: `field: ${list} has no bulk field ${name}`,
    });
  }
  return { list, name, field };
}

/** The value checked against the field's kind; 400 when it does not fit. */
export function bulkValue(plan: BulkPlan, value: string | null): string | null {
  const { field, name } = plan;
  if (value === null) {
    if (!field.clearable) {
      throw new HTTPException(400, {
        message: `value: ${name} can't be empty`,
      });
    }
    return null;
  }
  const fits =
    field.kind === "day"
      ? DAY.test(value) && !Number.isNaN(Date.parse(value))
      : field.kind === "choice"
        ? (field.options ?? []).includes(value)
        : value.length > 0 && value.length <= 64;
  if (!fits) {
    throw new HTTPException(400, { message: `value: not a valid ${name}` });
  }
  return value;
}

/** Unique ids in the order given. */
export function bulkIds(ids: readonly string[]): string[] {
  return [...new Set(ids)];
}

/** Sends the change to every row's own route and reports each row. */
export async function runBulkUpdate({
  api,
  workspaceId,
  plan,
  value,
  ids,
  known,
}: {
  api: InternalApi;
  workspaceId: string;
  plan: BulkPlan;
  value: string | null;
  ids: readonly string[];
  /**
   * For routes whose path has no workspace: the ids that belong to it.
   * Others fail as not found without a call.
   */
  known?: ReadonlySet<string>;
}): Promise<BulkRowResult[]> {
  const { field } = plan;
  const results: BulkRowResult[] = [];
  // One at a time: rows of one list often share locks (a supplier, a work
  // centre), and the order of the report follows the order chosen.
  for (const id of bulkIds(ids)) {
    if (known && !known.has(id)) {
      results.push({ id, ok: false, status: 404, message: "Not found" });
      continue;
    }
    const answer = await api(
      field.method,
      field.path(workspaceId, id),
      field.body(value),
    );
    results.push(
      answer.ok
        ? { id, ok: true }
        : {
            id,
            ok: false,
            status: answer.status,
            message: answer.message || `Refused (${answer.status})`,
          },
    );
  }
  return results;
}
