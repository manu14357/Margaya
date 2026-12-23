import db from "../database";
import { publishEvent } from "../events";
import { recordEvent } from "../record-event";
import type { PostingProblem } from "../utils/posting/preflight";
import { acknowledgementChanges } from "../utils/posting/preflight";
import { assertMethodWritable, type WritableMethod } from "./lock";
import { ITEM_RECORD_TYPE, type Transaction } from "./types";

// One write to a draft method: a transaction, the one lock, the write, the
// acknowledged warnings in the item's history, then `item_method.updated`
// (ids only) once it committed.

export type MethodWriteInput = {
  methodId: string;
  actorId: string;
  acknowledgedWarnings?: readonly string[];
  problems?: readonly PostingProblem[];
};

export async function withMethodWrite<T>(
  input: MethodWriteInput,
  write: (tx: Transaction, writable: WritableMethod) => Promise<T>,
): Promise<T> {
  const { result, writable } = await db.transaction(async (tx) => {
    const writable = await assertMethodWritable(tx, {
      methodId: input.methodId,
      acknowledgedWarnings: input.acknowledgedWarnings,
      problems: input.problems,
    });
    const result = await write(tx, writable);
    if (writable.acknowledged.length > 0) {
      await recordEvent(tx, {
        workspaceId: writable.method.workspaceId,
        recordType: ITEM_RECORD_TYPE,
        recordId: writable.method.itemId,
        action: "warnings_acknowledged",
        actorId: input.actorId,
        changes: {
          ...acknowledgementChanges(writable.acknowledged),
          methodVersion: writable.method.version,
        },
      });
    }
    return { result, writable };
  });
  await publishMethodUpdated(
    writable.method.workspaceId,
    writable.method.itemId,
    writable.method.id,
    input.actorId,
  );
  return result;
}

export async function publishMethodUpdated(
  workspaceId: string,
  itemId: string,
  methodId: string,
  userId: string | null,
) {
  await publishEvent("item_method.updated", {
    workspaceId,
    itemId,
    methodId,
    userId,
  });
}
