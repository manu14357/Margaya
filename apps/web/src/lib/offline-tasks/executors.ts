import { client } from "@margaya/libs";
import {
  answerOperationStep,
  endShift,
  explainStop,
  finishOperation,
  pauseOperation,
  reportPieces,
  startOperation,
} from "@/fetchers/production/floor";
import {
  answerStep,
  finishRun,
  type StepAnswerInput,
} from "@/fetchers/production/instructions";
import {
  finalizeRecordFile,
  startRecordFileUpload,
} from "@/fetchers/record-file/record-files";
import { type LogTimeInput, logJobTime } from "@/fetchers/service/field";
import {
  type AddPartInput,
  addJobPart,
  type CompleteJobInput,
  completeJob,
  type JobWorkInput,
  moveJob,
  saveJobWork,
} from "@/fetchers/service/jobs";
import createTaskAttachmentUpload from "@/fetchers/task-attachment/create-task-attachment-upload";
import { HttpError } from "@/lib/http-error";
import { StorageUploadError } from "@/lib/upload-task-attachment";
import type { SendContext } from "./outbox";
import { sendStockChange } from "./stock";
import type { OutboxItem } from "./store";

// How each kind of queued change reaches the API: the same routes the app
// uses online, with the change's idempotency key, so a replay after a lost
// answer returns the first answer instead of running again.

export const IDEMPOTENCY_HEADER = "Idempotency-Key";

export type TaskCreatePayload = {
  projectId: string;
  title: string;
  description: string;
  status: string;
  priority: "no-priority" | "low" | "medium" | "high" | "urgent";
  assigneeIds: string[];
  dueDate?: string;
  startDate?: string;
  customFields?: { fieldId: string; value: string }[];
  parentId?: string;
  workspaceId?: string;
  /** Put on the task once it exists, by name (created when missing). */
  labels?: { name: string; color: string }[];
};

export type TaskStatusPayload = { taskId: string; status: string };

export type CommentPayload = {
  taskId: string;
  comment: string;
  parentId?: string;
  visibility?: "internal" | "public";
};

export type AttachmentPayload = {
  taskId: string;
  filename: string;
  contentType: string;
  size: number;
};

export type InspectionStartPayload = {
  runId: string;
  location?: string | null;
  assetId?: string | null;
};

export type InspectionAnswerPayload = {
  runId: string;
  itemId: string;
  answer: {
    result?: "pass" | "fail" | "na" | null;
    numberValue?: number | null;
    textValue?: string | null;
    photoIds?: string[];
    comment?: string | null;
  };
};

export type InspectionCompletePayload = { runId: string; statement: string };

/** A run of a work instruction, followed without a connection. */
type RunPayload = { workspaceId: string; runId: string };
type RunPhotoPayload = RunPayload & {
  fileName: string;
  contentType: string;
  size: number;
};

/** One action at an operation of the shop floor, as its route takes it. */
export type FloorPayload<Input> = {
  workspaceId: string;
  operationId: string;
  input: Input;
  /** Set when a person sends it again after reading its warnings. */
  acknowledgedWarnings?: string[];
};

function floorCall<Input>(item: OutboxItem) {
  const payload = item.payload as FloorPayload<Input>;
  const { workspaceId, operationId, acknowledgedWarnings } = payload;
  return {
    place: { workspaceId, operationId },
    input: {
      ...payload.input,
      ...(acknowledgedWarnings && { acknowledgedWarnings }),
    },
  };
}

async function ok<T>(response: {
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  json: () => Promise<T>;
}): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return response.json();
}

function headers(key: string) {
  return key ? { headers: { [IDEMPOTENCY_HEADER]: key } } : undefined;
}

/** One technician's change to a service job, as its route takes it. */
export type ServiceJobPayload = {
  workspaceId: string;
  jobId: string;
  /** For service.move: start, hold or resume. */
  action?: "start" | "hold" | "resume";
  input: Record<string, unknown>;
  /** Set when a person sends it again after reading its warnings. */
  acknowledgedWarnings?: string[];
};

// The job routes take the key in the body (they post stock); logging time
// takes it as a header.
function sendServiceJobChange(item: OutboxItem) {
  const payload = item.payload as ServiceJobPayload;
  const ref = { workspaceId: payload.workspaceId, jobId: payload.jobId };
  const key = item.idempotencyKey;
  const input = {
    ...payload.input,
    ...(payload.acknowledgedWarnings && {
      acknowledgedWarnings: payload.acknowledgedWarnings,
    }),
  };
  switch (item.kind) {
    case "service.move":
      return moveJob(ref, payload.action ?? "start", {
        ...input,
        idempotencyKey: key,
      });
    case "service.work":
      return saveJobWork(ref, input as JobWorkInput);
    case "service.part":
      return addJobPart(ref, {
        ...(input as AddPartInput),
        idempotencyKey: key,
      });
    case "service.time":
      return logJobTime(ref, input as LogTimeInput, key);
    default:
      return completeJob(ref, {
        ...(input as CompleteJobInput),
        idempotencyKey: key,
      });
  }
}

async function createTask(item: OutboxItem, context: SendContext) {
  const payload = context.resolve(item.payload as TaskCreatePayload);
  const task = await ok(
    await client.task[":projectId"].$post(
      {
        param: { projectId: payload.projectId },
        json: {
          title: payload.title,
          description: payload.description,
          assigneeIds: payload.assigneeIds,
          status: payload.status,
          priority: payload.priority,
          dueDate: payload.dueDate,
          startDate: payload.startDate,
          customFields: payload.customFields,
          parentId: payload.parentId,
        },
      },
      headers(item.idempotencyKey),
    ),
  );
  // Labels go on one by one, each with its own key: a retry after a failed
  // label replays the create (same task) and only redoes what is missing.
  for (const [index, label] of (payload.labels ?? []).entries()) {
    await ok(
      await client.label.$post(
        {
          json: {
            name: label.name,
            color: label.color,
            taskId: task.id,
            workspaceId: payload.workspaceId ?? item.workspaceId ?? "",
          },
        },
        headers(item.idempotencyKey && `${item.idempotencyKey}:label:${index}`),
      ),
    );
  }
  return task;
}

/** Sends a queued photo's bytes to storage; resolves with their key. */
async function storePhoto(
  item: OutboxItem,
  context: SendContext,
  start: () => Promise<{
    key: string;
    uploadUrl: string;
    headers: Record<string, string>;
  }>,
): Promise<string> {
  const stored = item.progress?.key as string | undefined;
  if (stored) return stored;
  const blob = await context.getBlob(item.id);
  if (!blob) {
    throw new HttpError(410, "The photo is no longer stored on this device.");
  }
  const upload = await start();
  const response = await fetch(upload.uploadUrl, {
    method: "PUT",
    headers: upload.headers,
    body: blob,
  });
  if (!response.ok) throw new StorageUploadError(response.status);
  // The bytes are stored: a retry goes straight to finalizing them.
  await context.saveProgress({ key: upload.key });
  return upload.key;
}

async function uploadAttachment(item: OutboxItem, context: SendContext) {
  const payload = context.resolve(item.payload as AttachmentPayload);
  const key = await storePhoto(item, context, () =>
    createTaskAttachmentUpload(payload.taskId, {
      filename: payload.filename,
      contentType: payload.contentType,
      size: payload.size,
    }),
  );
  // Finalizing the same key twice returns the same attachment.
  return ok(
    await client["task-attachment"][":taskId"].finalize.$post(
      {
        param: { taskId: payload.taskId },
        json: {
          key,
          filename: payload.filename,
          contentType: payload.contentType,
          size: payload.size,
        },
      },
      headers(item.idempotencyKey),
    ),
  );
}

/** A photo for an answer of a work instruction. */
async function uploadRunPhoto(item: OutboxItem, context: SendContext) {
  const { workspaceId, runId, ...file } = item.payload as RunPhotoPayload;
  const ref = {
    workspaceId,
    recordType: "work_instruction_run",
    recordId: runId,
  };
  const about = {
    fileName: file.fileName,
    contentType: file.contentType,
    size: file.size,
    kind: "file" as const,
  };
  const key = await storePhoto(item, context, () =>
    startRecordFileUpload(ref, about),
  );
  // Finalizing the same key twice returns the same file.
  return finalizeRecordFile(ref, { ...about, key });
}

/** Sends one queued change and resolves with the server's answer. */
export async function sendOutboxItem(
  item: OutboxItem,
  context: SendContext,
): Promise<unknown> {
  switch (item.kind) {
    case "task.create":
      return createTask(item, context);
    case "task.status": {
      const payload = context.resolve(item.payload as TaskStatusPayload);
      return ok(
        await client.task.status[":id"].$put(
          { param: { id: payload.taskId }, json: { status: payload.status } },
          headers(item.idempotencyKey),
        ),
      );
    }
    case "comment.create": {
      const payload = context.resolve(item.payload as CommentPayload);
      if (payload.visibility === "public") {
        return ok(
          await client.comment[":taskId"].$post(
            {
              param: { taskId: payload.taskId },
              json: {
                content: payload.comment,
                visibility: "public",
                parentId: payload.parentId,
              },
            },
            headers(item.idempotencyKey),
          ),
        );
      }
      return ok(
        await client.activity.comment.$post(
          {
            json: {
              taskId: payload.taskId,
              comment: payload.comment,
              parentId: payload.parentId,
            },
          },
          headers(item.idempotencyKey),
        ),
      );
    }
    case "attachment.upload":
      return uploadAttachment(item, context);
    case "inspection.start": {
      const payload = context.resolve(item.payload as InspectionStartPayload);
      return ok(
        await client.inspection.run[":runId"].start.$post(
          {
            param: { runId: payload.runId },
            json: {
              location: payload.location ?? null,
              assetId: payload.assetId ?? null,
            },
          },
          headers(item.idempotencyKey),
        ),
      );
    }
    case "inspection.answer": {
      const payload = context.resolve(item.payload as InspectionAnswerPayload);
      // The JSON 422 (gauge gate) widens the body type; the result is unused.
      return ok<unknown>(
        await client.inspection.run[":runId"].items[":itemId"].$put(
          {
            param: { runId: payload.runId, itemId: payload.itemId },
            json: payload.answer,
          },
          headers(item.idempotencyKey),
        ),
      );
    }
    case "inspection.complete": {
      const payload = context.resolve(
        item.payload as InspectionCompletePayload,
      );
      return ok(
        await client.inspection.run[":runId"].complete.$post(
          {
            param: { runId: payload.runId },
            json: { statement: payload.statement },
          },
          headers(item.idempotencyKey),
        ),
      );
    }
    case "floor.start": {
      const { place, input } =
        floorCall<Parameters<typeof startOperation>[1]>(item);
      return startOperation(place, input, item.idempotencyKey);
    }
    case "floor.pause": {
      const { place, input } =
        floorCall<Parameters<typeof pauseOperation>[1]>(item);
      return pauseOperation(place, input, item.idempotencyKey);
    }
    case "floor.stop_reason": {
      const { place, input } =
        floorCall<Parameters<typeof explainStop>[1]>(item);
      return explainStop(place, input, item.idempotencyKey);
    }
    case "floor.report": {
      const { place, input } =
        floorCall<Parameters<typeof reportPieces>[1]>(item);
      return reportPieces(place, input, item.idempotencyKey);
    }
    case "floor.finish": {
      const { place, input } =
        floorCall<Parameters<typeof finishOperation>[1]>(item);
      return finishOperation(place, input, item.idempotencyKey);
    }
    case "floor.step": {
      const { place, input } =
        floorCall<Parameters<typeof answerOperationStep>[2]>(item);
      return answerOperationStep(
        place,
        String(item.payload.stepId),
        input,
        item.idempotencyKey,
      );
    }
    case "floor.end_shift": {
      const { workspaceId, input } = item.payload as FloorPayload<
        Parameters<typeof endShift>[1]
      >;
      return endShift(workspaceId, input, item.idempotencyKey);
    }
    case "instruction.photo":
      return uploadRunPhoto(item, context);
    case "instruction.answer": {
      const { workspaceId, runId, stepId, answer } = context.resolve(
        item.payload as RunPayload & {
          stepId: string;
          answer: StepAnswerInput;
        },
      );
      return answerStep({ workspaceId, runId }, stepId, {
        ...answer,
        idempotencyKey: item.idempotencyKey,
      });
    }
    case "instruction.finish": {
      const { workspaceId, runId, overrideReason, occurredAt } =
        item.payload as RunPayload & {
          overrideReason: string | null;
          occurredAt: string;
        };
      // Finishing a finished run does nothing, so it needs no key.
      return finishRun({ workspaceId, runId }, { overrideReason, occurredAt });
    }
    case "service.move":
    case "service.work":
    case "service.part":
    case "service.time":
    case "service.complete":
      return sendServiceJobChange(item);
    case "stock.issue":
    case "stock.return":
    case "stock.move":
    case "stock.count":
    case "stock.pick":
    case "stock.receipt":
      return sendStockChange(item);
  }
}
