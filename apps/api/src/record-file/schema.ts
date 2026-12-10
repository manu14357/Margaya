import { z } from "../openapi";

const recordType = z.string().max(64).openapi({
  description: "The app record type, for example item.",
});

export const RECORD_FILE_KINDS = ["file", "thumbnail", "pdf"] as const;
export type RecordFileKind = (typeof RECORD_FILE_KINDS)[number];

export const FILE_ROLES = [
  "drawing",
  "model",
  "spec",
  "certificate",
  "other",
] as const;
export type FileRole = (typeof FILE_ROLES)[number];

export const recordFilesParam = z.object({
  workspaceId: z.string(),
  recordType,
  recordId: z.string().max(64),
});

export const recordFileParam = recordFilesParam.extend({
  fileId: z.string().max(64),
});

export const workspaceFileParam = z.object({
  workspaceId: z.string(),
  fileId: z.string().max(64),
});

export const workspaceParam = z.object({ workspaceId: z.string() });

const fileFields = {
  fileName: z.string().trim().min(1).max(1024),
  contentType: z.string().max(255),
  size: z.number().int().positive(),
};

export const createRecordFileUploadBody = z
  .object({
    ...fileFields,
    kind: z.enum(["file", "thumbnail"]).optional().default("file").openapi({
      description:
        "thumbnail: a PNG, JPEG or WebP picture of the record (usually captured from its 3D model), within the image cap.",
    }),
  })
  .openapi("CreateRecordFileUploadRequest");

export const finalizeRecordFileBody = z
  .object({
    ...fileFields,
    key: z.string().min(1).max(1024),
    kind: z.enum(["file", "thumbnail"]).optional().default("file"),
  })
  .openapi("FinalizeRecordFileRequest");

export const updateRecordFileBody = z
  .object({
    role: z.enum(FILE_ROLES).optional(),
    revisionLabel: z.string().trim().max(40).nullable().optional().openapi({
      description: "The revision printed on the file, for example B.",
    }),
    released: z.boolean().optional().openapi({
      description:
        "A released file can't be deleted, renamed or restricted until it is unreleased.",
    }),
    readRoles: z.array(z.string().min(1).max(100)).max(20).optional().openapi({
      description:
        "Workspace roles that may open the file; empty for everyone with the record's read permission. Owners always may.",
    }),
    writeRoles: z.array(z.string().min(1).max(100)).max(20).optional().openapi({
      description:
        "Workspace roles that may change or delete the file; empty for everyone with the record's update permission. Owners always may.",
    }),
  })
  .openapi("UpdateRecordFileRequest");

export const downloadQuery = z.object({
  download: z.string().optional().openapi({
    description:
      "1 or true forces an attachment Content-Disposition, even for files that are otherwise shown inline.",
  }),
});

export const fileLibraryQuery = z.object({
  q: z.string().max(200).optional().openapi({
    description: "Words in the file name.",
  }),
  recordType: z.string().max(64).optional(),
  type: z
    .enum(["model", "drawing", "pdf", "image", "document", "other"])
    .optional()
    .openapi({
      description:
        "A family of file types: model (3D and CAD), pdf, image, document (office and text) or other. drawing is a file whose role is drawing.",
    }),
  cursor: z.string().max(200).optional(),
  limit: z
    .string()
    .optional()
    .default("50")
    .transform(Number)
    .pipe(z.number().int().min(1).max(100)),
});
