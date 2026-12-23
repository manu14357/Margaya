import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  recordAttachmentTable,
  type StepAnswer,
  workOrderStepRecordTable,
  workOrderStepTable,
  workOrderUnitTable,
} from "../database/schema";
import { operationSkillProblems } from "../skill/gate";
import { assertPreflight, type PostingContext } from "../utils/posting";
import { lockOperation } from "../work-order/service";
import { stateProblems } from "./gates";
import { announce } from "./notes";
import { judgeAnswer } from "./progress";
import { OPERATION_RECORD_TYPE } from "./types";

// The routing's steps, answered at the operation. Insert only: the newest
// answer counts, the ones before stay as history.

const bad = (message: string) => new HTTPException(400, { message });

export async function answerStep(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string;
    operationId: string;
    stepId: string;
    value?: string | number | boolean;
    fileId?: string;
    lotId?: string | null;
    note?: string | null;
    at?: Date;
  },
): Promise<{ id: string; passed: boolean | null }> {
  const { tx } = context;
  const place = await lockOperation(
    context,
    input.workspaceId,
    input.operationId,
  );
  const [step] = await tx
    .select()
    .from(workOrderStepTable)
    .where(
      and(
        eq(workOrderStepTable.id, input.stepId),
        eq(workOrderStepTable.operationId, input.operationId),
      ),
    )
    .limit(1);
  if (!step) throw new HTTPException(404, { message: "Step not found" });
  assertPreflight([
    ...stateProblems(place),
    // Who may not work here may not answer for the work either. A warning
    // was acknowledged when the work began.
    ...(
      await operationSkillProblems(tx, {
        ...place,
        userId: input.userId,
        at: input.at,
      })
    ).filter(({ severity }) => severity === "block"),
  ]);

  if (input.lotId) {
    const [unit] = await tx
      .select({ id: workOrderUnitTable.id })
      .from(workOrderUnitTable)
      .where(
        and(
          eq(workOrderUnitTable.lotId, input.lotId),
          eq(workOrderUnitTable.workOrderId, place.order.id),
        ),
      )
      .limit(1);
    if (!unit) throw bad("lotId: not a unit of this order");
  }
  const answer: StepAnswer =
    step.kind === "photo" ? { fileId: input.fileId } : { value: input.value };
  const passed = judgeAnswer(step, answer);
  if (passed === "invalid") {
    throw bad(`value: "${step.label}" can't take this answer`);
  }
  if (answer.fileId) {
    const [file] = await tx
      .select({ id: recordAttachmentTable.id })
      .from(recordAttachmentTable)
      .where(
        and(
          eq(recordAttachmentTable.id, answer.fileId),
          eq(recordAttachmentTable.workspaceId, input.workspaceId),
          eq(recordAttachmentTable.recordType, OPERATION_RECORD_TYPE),
          eq(recordAttachmentTable.recordId, input.operationId),
        ),
      )
      .limit(1);
    if (!file) throw bad("fileId: add the photo to this operation first");
  }
  const [row] = await tx
    .insert(workOrderStepRecordTable)
    .values({
      workspaceId: input.workspaceId,
      stepId: step.id,
      lotId: input.lotId ?? null,
      answer,
      passed,
      note: input.note?.trim() || null,
      recordedBy: input.userId,
      recordedAt: input.at,
    })
    .returning({ id: workOrderStepRecordTable.id });
  if (!row) throw new HTTPException(500, { message: "Failed to save" });
  announce(context, place, input.userId);
  return { id: row.id, passed };
}
