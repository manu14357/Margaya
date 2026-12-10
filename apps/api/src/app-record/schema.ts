import { z } from "../openapi";

const recordType = z.string().max(64).openapi({
  description: "The app record type, for example quality_issue.",
});

export const recordParam = z.object({
  workspaceId: z.string(),
  recordType,
  recordId: z.string().max(64),
});

export const recordTaskParam = recordParam.extend({ taskId: z.string() });

export const recordTypeParam = z.object({
  workspaceId: z.string(),
  recordType,
});

export const taskRecordsParam = z.object({
  workspaceId: z.string(),
  taskId: z.string(),
});

export const linkTaskBody = z.object({
  taskId: z.string().min(1),
});

export const createTaskFromRecordBody = z.object({
  projectId: z.string().min(1),
  title: z.string().trim().min(1).max(500),
  description: z.string().max(100_000).optional(),
  dueDate: z.string().optional(),
  status: z.string().max(100).optional().openapi({
    description:
      "The target column's slug; the project's entry column when left out.",
  }),
  assigneeIds: z.array(z.string()).max(20).optional(),
});

export const historyQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: z
    .string()
    .optional()
    .default("50")
    .transform(Number)
    .pipe(z.number().int().min(1).max(100)),
});
