import { z } from "../openapi";

// Request schemas of the backup and restore routes (index.ts).

export const createWorkspaceBackupBody = z.object({
  workspaceId: z.string().min(1),
  includeFiles: z.boolean().optional().default(true).openapi({
    description:
      "Put stored files (attachments, page and whiteboard pictures, record files) in the archive. Without them, restore leaves those records out.",
  }),
});

export const listWorkspaceBackupsQuery = z.object({
  workspaceId: z.string().min(1),
});

export const restoreQuery = z.object({
  dryRun: z.enum(["true", "false"]).optional().openapi({
    description:
      "`true` (the default) reads the backup and reports what a restore would bring over, writing nothing. `false` restores it into a new workspace.",
  }),
  name: z.string().trim().min(1).max(100).optional().openapi({
    description:
      "The new workspace's name. Left out: the backed-up workspace's name.",
  }),
  fileName: z.string().max(255).optional().openapi({
    description: "The file's name, shown in the restore history.",
  }),
});

export const restoreParam = z.object({
  id: z.string().min(1).max(64),
});

/** The raw archive as the request body, for OpenAPI. */
export const backupBinaryBody = z.string().openapi({ format: "binary" });
