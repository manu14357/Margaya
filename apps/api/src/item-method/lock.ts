import { asc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  changeRequestTable,
  itemMethodTable,
  itemSettingsTable,
  itemTable,
} from "../database/schema";
import {
  assertPreflight,
  type PostingProblem,
} from "../utils/posting/preflight";
import { methodLocked } from "./errors";
import {
  BOM_STRUCTURE_LOCK,
  type Executor,
  METHOD_NOT_FOUND,
  type Transaction,
} from "./types";

// The ONE guard every method write goes through: web, API keys, MCP, the AI
// agent, change requests and revisions alike (00 rule 4). Unlike a lock that
// stays open when it can't tell what it guards, an unknown id refuses.
//
// Lock order, the same on every path so two writers never deadlock:
//   1. the change request row that owns the draft (FOR SHARE here; a stage
//      change or a release takes it FOR UPDATE first),
//   2. the workspace's BOM structure advisory lock,
//   3. every method version of the item(s), in id order (FOR NO KEY UPDATE,
//      so BOM lines elsewhere can still reference the item),
//   4. BOM lines, in id order (activation's repoint).
// A caller that already holds a later lock must not take an earlier one.

/** Change request stages that freeze the drafts they own. */
export const FROZEN_CHANGE_STAGES = ["in_review", "approved"] as const;

/** The warning code release control "warn" asks to acknowledge. */
export const RELEASED_REVISION_WARNING = "item_method.released_revision";

export type ReleaseControl = "off" | "warn" | "enforce";

export type MethodRow = typeof itemMethodTable.$inferSelect;

export type WritableMethod = {
  method: MethodRow;
  item: {
    id: string;
    workspaceId: string;
    number: string;
    revision: string;
    revisionStatus: string;
    unitId: string;
  };
  /** Warnings the request acknowledged; record them in history. */
  acknowledged: PostingProblem[];
};

export function releasedRevisionWarning(
  item: { number: string; revision: string },
  methodId: string,
): PostingProblem {
  return {
    code: RELEASED_REVISION_WARNING,
    severity: "warn",
    message:
      "This item revision is released. Changing its method without a change request is recorded in its history.",
    values: { number: item.number, revision: item.revision },
    target: { type: "item_method", id: methodId },
  };
}

export async function lockBomStructure(tx: Transaction, workspaceId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(${BOM_STRUCTURE_LOCK}, hashtext(${workspaceId}))`,
  );
}

/** Locks every method version of the items, in id order, and returns them. */
export async function lockItemMethods(
  tx: Transaction,
  itemIds: string | readonly string[],
) {
  const ids = [...new Set(typeof itemIds === "string" ? [itemIds] : itemIds)];
  if (ids.length === 0) return [];
  return tx
    .select()
    .from(itemMethodTable)
    .where(inArray(itemMethodTable.itemId, ids))
    .orderBy(asc(itemMethodTable.id))
    .for("no key update");
}

export async function readReleaseControl(
  executor: Executor,
  workspaceId: string,
): Promise<ReleaseControl> {
  const [row] = await executor
    .select({ releaseControl: itemSettingsTable.releaseControl })
    .from(itemSettingsTable)
    .where(eq(itemSettingsTable.workspaceId, workspaceId))
    .limit(1);
  return row?.releaseControl ?? "warn";
}

/**
 * The verdict for one method, as pure data, so the rule is unit tested on
 * its own. Order: draft only; a change request's frozen stage; then (for a
 * draft no change request owns) release control on a released revision.
 */
export function lockVerdict(input: {
  status: string;
  changeStage: string | null;
  revisionStatus: string;
  releaseControl: ReleaseControl;
}):
  | { kind: "ok" }
  | {
      kind: "locked";
      reason: "not_draft" | "change_frozen" | "release_enforced";
    }
  | { kind: "warn" } {
  if (input.status !== "draft") return { kind: "locked", reason: "not_draft" };
  if (input.changeStage !== null) {
    return (FROZEN_CHANGE_STAGES as readonly string[]).includes(
      input.changeStage,
    )
      ? { kind: "locked", reason: "change_frozen" }
      : { kind: "ok" };
  }
  const released =
    input.revisionStatus === "released" || input.revisionStatus === "obsolete";
  if (!released || input.releaseControl === "off") return { kind: "ok" };
  return input.releaseControl === "enforce"
    ? { kind: "locked", reason: "release_enforced" }
    : { kind: "warn" };
}

/**
 * Takes the locks for a write to `methodId` and checks it may be written:
 * 1. an unknown id is refused (404);
 * 2. only a draft is written (409 METHOD_LOCKED not_draft);
 * 3. a draft owned by a change request in review or approved is frozen
 *    (409 change_frozen);
 * 4. otherwise, on a released revision, release control decides: enforce
 *    refuses (409 release_enforced), warn answers 409 PREFLIGHT_WARNINGS
 *    until `acknowledgedWarnings` names the warning, off allows.
 * Call it inside the write's transaction, before any other lock.
 */
export async function assertMethodWritable(
  tx: Transaction,
  input: {
    methodId: string;
    acknowledgedWarnings?: readonly string[];
    /**
     * The write's own checks (a superseded component, say), answered in the
     * same 409/422 as the release warning so one acknowledgement covers all.
     */
    problems?: readonly PostingProblem[];
  },
): Promise<WritableMethod> {
  const [peek] = await tx
    .select({
      workspaceId: itemMethodTable.workspaceId,
      itemId: itemMethodTable.itemId,
      changeId: itemMethodTable.changeId,
    })
    .from(itemMethodTable)
    .where(eq(itemMethodTable.id, input.methodId))
    .limit(1);
  if (!peek) throw new HTTPException(404, { message: METHOD_NOT_FOUND });

  let changeStage: string | null = null;
  if (peek.changeId) {
    const [change] = await tx
      .select({ stage: changeRequestTable.stage })
      .from(changeRequestTable)
      .where(eq(changeRequestTable.id, peek.changeId))
      .for("share");
    changeStage = change?.stage ?? null;
  }
  await lockBomStructure(tx, peek.workspaceId);
  const versions = await lockItemMethods(tx, peek.itemId);
  const method = versions.find((row) => row.id === input.methodId);
  if (!method) throw new HTTPException(404, { message: METHOD_NOT_FOUND });
  if (method.changeId !== peek.changeId) {
    // A change request took or released the draft between the two reads.
    throw new HTTPException(409, {
      message: "The method changed while saving. Try again.",
    });
  }

  const [item] = await tx
    .select({
      id: itemTable.id,
      workspaceId: itemTable.workspaceId,
      number: itemTable.number,
      revision: itemTable.revision,
      revisionStatus: itemTable.revisionStatus,
      unitId: itemTable.unitId,
    })
    .from(itemTable)
    .where(eq(itemTable.id, method.itemId))
    .limit(1);
  if (!item) throw new HTTPException(404, { message: METHOD_NOT_FOUND });

  const verdict = lockVerdict({
    status: method.status,
    changeStage,
    revisionStatus: item.revisionStatus,
    releaseControl:
      method.changeId === null
        ? await readReleaseControl(tx, method.workspaceId)
        : "off",
  });
  if (verdict.kind === "locked") throw methodLocked(verdict.reason);
  const problems: PostingProblem[] = [...(input.problems ?? [])];
  if (verdict.kind === "warn") {
    problems.push(releasedRevisionWarning(item, method.id));
  }
  const acknowledged =
    problems.length > 0
      ? assertPreflight(problems, input.acknowledgedWarnings ?? []).acknowledged
      : [];
  return { method, item, acknowledged };
}
