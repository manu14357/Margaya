import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

export const appRecordSummarySchema = z
  .object({
    recordType: z.string(),
    id: z.string(),
    number: z.string().nullable(),
    title: z.string(),
    status: z.string().nullable(),
    path: z.string().openapi({
      description:
        "The record's web path below /dashboard/workspace/{workspaceId}/.",
    }),
    archived: z.boolean(),
  })
  .openapi("AppRecordSummary");

export const recordTaskSchema = z
  .object({
    taskId: z.string(),
    key: z
      .string()
      .openapi({ description: "The task key, for example WEB-12." }),
    title: z.string(),
    status: z.string(),
    statusName: z.string().nullable(),
    group: z
      .string()
      .openapi({ description: "The status group of the task's column." }),
    dueDate: nullableResponseTimestamp,
    archived: z.boolean(),
    projectId: z.string(),
    projectName: z.string(),
    role: z.enum(["related", "created_from"]),
    linkedAt: responseTimestamp,
  })
  .openapi("RecordTask");

export const recordTaskListSchema = z
  .object({ tasks: z.array(recordTaskSchema) })
  .openapi("RecordTaskList");

export const recordLinkResultSchema = z
  .object({
    linked: z.boolean().openapi({
      description: "False when the link already existed (nothing changed).",
    }),
  })
  .openapi("RecordLinkResult");

export const recordUnlinkResultSchema = z
  .object({ removed: z.boolean() })
  .openapi("RecordUnlinkResult");

export const createdRecordTaskSchema = z
  .object({
    taskId: z.string(),
    projectId: z.string(),
    number: z.number().nullable(),
    title: z.string(),
  })
  .openapi("CreatedRecordTask");

export const taskRecordSchema = appRecordSummarySchema
  .extend({
    role: z.enum(["related", "created_from"]),
    linkedAt: responseTimestamp,
  })
  .openapi("TaskRecord");

export const taskRecordListSchema = z
  .object({ records: z.array(taskRecordSchema) })
  .openapi("TaskRecordList");

export const recordEventSchema = z
  .object({
    id: z.string(),
    action: z.string().openapi({
      description:
        "created, updated, status_changed, task_linked, task_unlinked, warnings_acknowledged, or an app's own action.",
    }),
    changes: z.record(z.string(), z.unknown()).openapi({
      description:
        "Changed fields as { field: { from, to } }, plus details the action needs; display values are saved as they were.",
    }),
    createdAt: responseTimestamp,
    actor: z
      .object({
        id: z.string(),
        name: z.string().nullable(),
        image: z.string().nullable(),
      })
      .nullable(),
  })
  .openapi("RecordEvent");

export const recordHistorySchema = z
  .object({
    events: z.array(recordEventSchema),
    nextCursor: z.string().nullable().openapi({
      description: "Pass as `cursor` for older entries; null at the end.",
    }),
  })
  .openapi("RecordHistory");
