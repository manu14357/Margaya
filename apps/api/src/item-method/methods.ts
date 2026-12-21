import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { itemMethodTable } from "../database/schema";
import { releaseOperations } from "../inspection-plan/method-operations";
import { recordEvent } from "../record-event";
import {
  acknowledgementChanges,
  assertPreflight,
  type PostingProblem,
} from "../utils/posting/preflight";
import { activateMethod, announceActivation } from "./activate";
import { copyMethod, nextVersion } from "./copy";
import { methodLocked } from "./errors";
import {
  lockBomStructure,
  lockItemMethods,
  readReleaseControl,
  releasedRevisionWarning,
} from "./lock";
import { loadItemSummary } from "./read";
import {
  ITEM_NOT_FOUND,
  ITEM_RECORD_TYPE,
  METHOD_NOT_FOUND,
  type Transaction,
} from "./types";
import { publishMethodUpdated, withMethodWrite } from "./write";

// Method versions: create (empty or copied), note, delete a draft, activate,
// copy to another item. Release control also guards the moments that would
// change a released revision's method without a change request: a new draft
// under "enforce" is refused, and activating one under "warn" asks first.

const isReleased = (status: string) =>
  status === "released" || status === "obsolete";

/**
 * Release control for creating or activating a version no change request
 * owns. Returns the acknowledged warnings (to record) or throws.
 */
async function releaseControlGate(
  tx: Transaction,
  item: {
    workspaceId: string;
    number: string;
    revision: string;
    revisionStatus: string;
  },
  methodId: string,
  mode: "create" | "activate",
  acknowledgedWarnings: readonly string[] = [],
): Promise<PostingProblem[]> {
  if (!isReleased(item.revisionStatus)) return [];
  const control = await readReleaseControl(tx, item.workspaceId);
  if (control === "off") return [];
  if (control === "enforce") throw methodLocked("release_enforced");
  if (mode === "create") return [];
  return assertPreflight(
    [releasedRevisionWarning(item, methodId)],
    acknowledgedWarnings,
  ).acknowledged;
}

async function recordAcknowledged(
  tx: Transaction,
  input: {
    workspaceId: string;
    itemId: string;
    actorId: string;
    version: number;
    acknowledged: PostingProblem[];
  },
) {
  if (input.acknowledged.length === 0) return;
  await recordEvent(tx, {
    workspaceId: input.workspaceId,
    recordType: ITEM_RECORD_TYPE,
    recordId: input.itemId,
    action: "warnings_acknowledged",
    actorId: input.actorId,
    changes: {
      ...acknowledgementChanges(input.acknowledged),
      methodVersion: input.version,
    },
  });
}

export async function createMethod(input: {
  itemId: string;
  actorId: string;
  fromMethodId?: string | null;
  note?: string | null;
}) {
  const item = await loadItemSummary(input.itemId);
  if (!item) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  const method = await db.transaction(async (tx) => {
    await releaseControlGate(tx, item, "", "create");
    if (input.fromMethodId) {
      const [source] = await tx
        .select({ workspaceId: itemMethodTable.workspaceId })
        .from(itemMethodTable)
        .where(eq(itemMethodTable.id, input.fromMethodId))
        .limit(1);
      if (!source || source.workspaceId !== item.workspaceId) {
        throw new HTTPException(404, { message: METHOD_NOT_FOUND });
      }
      const copied = await copyMethod(tx, {
        fromMethodId: input.fromMethodId,
        toItemId: item.id,
        status: "draft",
        actorId: input.actorId,
        note: input.note ?? null,
      });
      return copied.method;
    }
    await lockBomStructure(tx, item.workspaceId);
    const versions = await lockItemMethods(tx, item.id);
    const [created] = await tx
      .insert(itemMethodTable)
      .values({
        workspaceId: item.workspaceId,
        itemId: item.id,
        version: nextVersion(versions),
        status: "draft",
        note: input.note ?? null,
        createdBy: input.actorId,
      })
      .returning();
    if (!created) throw new HTTPException(500, { message: "Not created" });
    await recordEvent(tx, {
      workspaceId: item.workspaceId,
      recordType: ITEM_RECORD_TYPE,
      recordId: item.id,
      action: "method_created",
      actorId: input.actorId,
      changes: { version: { from: null, to: created.version } },
    });
    return created;
  });
  await publishMethodUpdated(
    method.workspaceId,
    method.itemId,
    method.id,
    input.actorId,
  );
  return method;
}

export async function updateMethodNote(input: {
  methodId: string;
  actorId: string;
  note: string | null;
  acknowledgedWarnings?: string[];
}) {
  return withMethodWrite(input, async (tx, { method }) => {
    const [updated] = await tx
      .update(itemMethodTable)
      .set({ note: input.note })
      .where(eq(itemMethodTable.id, method.id))
      .returning();
    return updated ?? method;
  });
}

export async function deleteMethod(input: {
  methodId: string;
  actorId: string;
  acknowledgedWarnings?: string[];
}) {
  return withMethodWrite(input, async (tx, { method }) => {
    // A change request removes its own drafts when an item leaves it.
    if (method.changeId) throw methodLocked("change_owned");
    await releaseOperations(tx, { methodId: method.id });
    await tx.delete(itemMethodTable).where(eq(itemMethodTable.id, method.id));
    await recordEvent(tx, {
      workspaceId: method.workspaceId,
      recordType: ITEM_RECORD_TYPE,
      recordId: method.itemId,
      action: "method_deleted",
      actorId: input.actorId,
      changes: { version: { from: method.version, to: null } },
    });
    return { id: method.id, deleted: true as const };
  });
}

/** The activate route: the one activation function, behind release control. */
export async function activateMethodVersion(input: {
  methodId: string;
  actorId: string;
  acknowledgedWarnings?: string[];
}) {
  const result = await db.transaction(async (tx) => {
    const [method] = await tx
      .select()
      .from(itemMethodTable)
      .where(eq(itemMethodTable.id, input.methodId))
      .limit(1);
    if (!method) throw new HTTPException(404, { message: METHOD_NOT_FOUND });
    if (method.changeId) throw methodLocked("change_owned");
    const item = await loadItemSummary(method.itemId);
    if (!item) throw new HTTPException(404, { message: METHOD_NOT_FOUND });
    const acknowledged = await releaseControlGate(
      tx,
      item,
      method.id,
      "activate",
      input.acknowledgedWarnings,
    );
    const activation = await activateMethod(tx, {
      methodId: method.id,
      actorId: input.actorId,
    });
    await recordAcknowledged(tx, {
      workspaceId: method.workspaceId,
      itemId: method.itemId,
      actorId: input.actorId,
      version: method.version,
      acknowledged,
    });
    return activation;
  });
  await announceActivation(result, input.actorId);
  return result;
}

/** Copies a version to another item (or the same one) as a new version. */
export async function copyMethodVersion(input: {
  methodId: string;
  actorId: string;
  toItemId: string;
  status: "draft" | "active";
  acknowledgedWarnings?: string[];
}) {
  const [source] = await db
    .select({ workspaceId: itemMethodTable.workspaceId })
    .from(itemMethodTable)
    .where(eq(itemMethodTable.id, input.methodId))
    .limit(1);
  if (!source) throw new HTTPException(404, { message: METHOD_NOT_FOUND });
  const target = await loadItemSummary(input.toItemId);
  if (!target || target.workspaceId !== source.workspaceId) {
    throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  }
  const copied = await db.transaction(async (tx) => {
    const acknowledged = await releaseControlGate(
      tx,
      target,
      input.methodId,
      input.status === "active" ? "activate" : "create",
      input.acknowledgedWarnings,
    );
    const result = await copyMethod(tx, {
      fromMethodId: input.methodId,
      toItemId: target.id,
      status: input.status,
      actorId: input.actorId,
    });
    await recordAcknowledged(tx, {
      workspaceId: target.workspaceId,
      itemId: target.id,
      actorId: input.actorId,
      version: result.method.version,
      acknowledged,
    });
    return result;
  });
  if (copied.activation) {
    await announceActivation(copied.activation, input.actorId);
  } else {
    await publishMethodUpdated(
      copied.method.workspaceId,
      copied.method.itemId,
      copied.method.id,
      input.actorId,
    );
  }
  return copied.method;
}
