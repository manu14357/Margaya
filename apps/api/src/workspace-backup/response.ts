import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { taskExportSchema } from "../task-export/response";

export const workspaceBackupListSchema = z
  .object({ items: z.array(taskExportSchema) })
  .openapi("WorkspaceBackupList");

const count = z.number().int().min(0);

export const restoreReportSchema = z
  .object({
    dryRun: z.boolean(),
    backup: z.object({
      workspaceName: z.string(),
      createdAt: z.string(),
      version: z.number().int(),
      includeFiles: z.boolean(),
    }),
    tables: z.array(
      z.object({
        name: z.string(),
        rows: count,
        restored: count,
        skipped: count,
      }),
    ),
    rows: z.object({ total: count, restored: count, skipped: count }),
    skipped: z
      .object({
        missingParent: count,
        missingPerson: count,
        missingFile: count,
        badValue: count,
        rejected: count,
      })
      .openapi({
        description:
          "Why rows were left out: their parent wasn't in the backup, their person isn't in the new workspace, their file wasn't in the backup, a value didn't fit, or the database refused them.",
      }),
    files: z.object({ total: count, restored: count, missing: count }),
    people: z
      .object({ total: count, joined: count, notJoined: count })
      .openapi({
        description:
          "People in the backup, and how many join the new workspace: you, plus (for instance admins) people with an account on this server, matched by email. Invite the others afterwards.",
      }),
    attributedToYou: count.openapi({
      description:
        "Records whose author can't come along and that need one, now credited to you.",
    }),
    clearedReferences: count,
    disabledRules: count.openapi({
      description: "Automation rules restored switched off, to review first.",
    }),
    unknownTables: z.array(z.string()),
    skippedEntries: count,
    workspaceId: z.string().nullable(),
  })
  .openapi("WorkspaceRestoreReport");

export const workspaceRestoreSchema = z
  .object({
    id: z.string(),
    dryRun: z.boolean(),
    status: z.enum(["running", "completed", "failed"]),
    source: z.string(),
    workspaceName: z.string().nullable(),
    phase: z.string().openapi({
      description: "reading, checking, restoring or finished.",
    }),
    done: count,
    total: count.nullable(),
    report: restoreReportSchema.nullable(),
    error: z.string().nullable(),
    workspaceId: z.string().nullable().openapi({
      description:
        "The workspace a completed restore created, while it exists.",
    }),
    createdAt: responseTimestamp,
    completedAt: nullableResponseTimestamp,
  })
  .openapi("WorkspaceRestore");

export const workspaceRestoreListSchema = z
  .object({ items: z.array(workspaceRestoreSchema) })
  .openapi("WorkspaceRestoreList");

export const deletedWorkspaceRestoreSchema = z
  .object({ id: z.string(), deleted: z.literal(true) })
  .openapi("DeletedWorkspaceRestore");
