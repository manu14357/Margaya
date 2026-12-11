import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { workInstructionTaskTable } from "../database/schema";
import { publishProductionChange } from "../production/platform";
import { assertTaskUnlocked } from "../task-approval/guards";
import type { Transaction } from "../utils/posting";
import { WORK_INSTRUCTION_RECORD_TYPE } from "./types";
import { ARCHIVED, loadInstruction } from "./versions";

// The instruction of a task: one at most. A required one keeps the task from
// being completed until someone finishes it, so loosening or removing it
// needs the same right as finishing without it (work_order:update).

export type TaskLinkRef = {
  workspaceId: string;
  projectId: string;
  taskId: string;
  userId: string;
  mayOverride: boolean;
};

async function currentLink(tx: Transaction, taskId: string) {
  const [row] = await tx
    .select()
    .from(workInstructionTaskTable)
    .where(eq(workInstructionTaskTable.taskId, taskId))
    .limit(1)
    .for("update");
  return row;
}

function assertMayLoosen(
  ref: TaskLinkRef,
  link: { required: boolean } | undefined,
) {
  if (link?.required && !ref.mayOverride) {
    throw new HTTPException(403, {
      message:
        "This work instruction is required. Changing that needs work_order:update",
    });
  }
}

const announceLink = (ref: TaskLinkRef, instructionId: string) =>
  publishProductionChange({
    workspaceId: ref.workspaceId,
    recordType: WORK_INSTRUCTION_RECORD_TYPE,
    recordId: instructionId,
    projectId: ref.projectId,
  });

export async function linkTask(
  ref: TaskLinkRef,
  input: { instructionId: string; required: boolean },
) {
  await db.transaction(async (tx) => {
    await assertTaskUnlocked(ref.taskId, tx);
    const instruction = await loadInstruction(
      tx,
      ref.workspaceId,
      input.instructionId,
    );
    const link = await currentLink(tx, ref.taskId);
    const same = link?.instructionId === instruction.id;
    if (!same && instruction.archivedAt) {
      throw new HTTPException(409, { message: ARCHIVED });
    }
    if (!same || !input.required) assertMayLoosen(ref, link);
    const values = {
      instructionId: instruction.id,
      required: input.required,
      ...(same ? {} : { createdBy: ref.userId }),
    };
    await tx
      .insert(workInstructionTaskTable)
      .values({
        ...values,
        taskId: ref.taskId,
        workspaceId: ref.workspaceId,
      })
      .onConflictDoUpdate({
        target: workInstructionTaskTable.taskId,
        set: values,
      });
  });
  await announceLink(ref, input.instructionId);
}

/** Takes the instruction off the task; what was recorded stays. */
export async function unlinkTask(ref: TaskLinkRef) {
  const removed = await db.transaction(async (tx) => {
    await assertTaskUnlocked(ref.taskId, tx);
    const link = await currentLink(tx, ref.taskId);
    if (!link) return null;
    assertMayLoosen(ref, link);
    await tx
      .delete(workInstructionTaskTable)
      .where(
        and(
          eq(workInstructionTaskTable.taskId, ref.taskId),
          eq(workInstructionTaskTable.workspaceId, ref.workspaceId),
        ),
      );
    return link;
  });
  if (removed) await announceLink(ref, removed.instructionId);
}
