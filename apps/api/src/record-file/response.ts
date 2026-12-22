import { geometryStateSchema } from "../geometry/response";
import { MODEL_FAILURES, MODEL_STATUSES } from "../model-conversion/types";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { FILE_ROLES, RECORD_FILE_KINDS } from "./schema";

const person = z
  .object({ id: z.string(), name: z.string(), image: z.string().nullable() })
  .nullable();

export const recordFileModelSchema = z
  .object({
    status: z.enum(MODEL_STATUSES),
    reason: z.enum(MODEL_FAILURES).nullable().openapi({
      description: "Why the last conversion failed.",
    }),
    webUrl: z.string().nullable().openapi({
      description:
        "The optimised web model (binary glTF, metres, Y up). Null while there is none, and for glTF files, which are shown as they are.",
    }),
    webSize: z.number().nullable().openapi({
      description: "Bytes sent for the web model (gzip-compressed).",
    }),
    posterUrl: z.string().nullable().openapi({
      description: "A 512 px PNG of the model on a transparent background.",
    }),
    size: z.array(z.number()).length(3).nullable().openapi({
      description: "Width, depth and height in mm, along the file's own axes.",
    }),
    area: z.number().nullable().openapi({ description: "Surface, in mm2." }),
    volume: z.number().nullable().openapi({
      description:
        "Volume in mm3; null when a body's surface isn't closed, so it has none.",
    }),
    triangles: z.number(),
    parts: z.number(),
    geometry: geometryStateSchema.nullable().openapi({
      description:
        "What the optional geometry service made of the file: ask GET /geometry/models/{id} for the parts tree and the dimensions. Null without the service, and for files it doesn't read.",
    }),
  })
  .openapi("RecordFileModel");

export const recordFileSchema = z
  .object({
    id: z.string(),
    recordType: z.string(),
    recordId: z.string(),
    fileName: z.string(),
    mimeType: z.string(),
    size: z.number(),
    kind: z.enum(RECORD_FILE_KINDS),
    url: z.string().openapi({
      description:
        "Where the file's bytes are served (needs the session or a key); add ?download=1 to download.",
    }),
    model: recordFileModelSchema.nullable().openapi({
      description:
        "The web model the server makes of a 3D or CAD file; null for other files and when model conversion is off.",
    }),
    role: z.enum(FILE_ROLES),
    revisionLabel: z.string().nullable(),
    released: z.boolean(),
    releasedAt: nullableResponseTimestamp,
    readRoles: z.array(z.string()),
    writeRoles: z.array(z.string()),
    canEdit: z.boolean().openapi({
      description:
        "Whether the caller may change or delete this file (the record's update permission, the record's own edit rule and the file's write roles).",
    }),
    createdBy: person,
    createdAt: responseTimestamp,
  })
  .openapi("RecordFile");

export const recordFileListSchema = z
  .object({
    files: z.array(recordFileSchema),
    canEdit: z.boolean().openapi({
      description: "Whether the caller may add files to the record.",
    }),
    maxFiles: z.number(),
    maxBytes: z.number().openapi({
      description: "The largest file (not 3D or CAD) an upload may carry.",
    }),
    maxModelBytes: z.number().openapi({
      description: "The largest 3D model or CAD file an upload may carry.",
    }),
  })
  .openapi("RecordFileList");

export const recordFileUploadSchema = z
  .object({
    key: z.string(),
    uploadUrl: z.string(),
    headers: z.record(z.string(), z.string()),
  })
  .openapi("RecordFileUpload");

export const recordFileDeletedSchema = z
  .object({ deleted: z.boolean() })
  .openapi("RecordFileDeleted");

export const fileLibraryEntrySchema = z
  .object({
    file: recordFileSchema,
    record: z.object({
      recordType: z.string(),
      id: z.string(),
      number: z.string().nullable(),
      title: z.string(),
      path: z.string().openapi({
        description:
          "The record's web path below /dashboard/workspace/{workspaceId}/.",
      }),
      archived: z.boolean(),
    }),
  })
  .openapi("FileLibraryEntry");

export const fileLibraryPageSchema = z
  .object({
    entries: z.array(fileLibraryEntrySchema),
    nextCursor: z.string().nullable(),
    recordTypes: z.array(z.string()).openapi({
      description: "The record types the caller may read, for the filter.",
    }),
  })
  .openapi("FileLibraryPage");
