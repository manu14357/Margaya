import { pipeline, Readable } from "node:stream";
import type { ReadableStream } from "node:stream/web";
import { createGunzip } from "node:zlib";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { assertRecordAccess } from "../app-record/access";
import { requireEntitlement } from "../billing/require-entitlement-middleware";
import { fileInForce } from "../controlled-document/body";
import { CONTROLLED_DOCUMENT_RECORD_TYPE } from "../controlled-document/types";
import { publishEvent } from "../events";
import { requeueModel } from "../model-conversion/queue";
import { convertsFile } from "../model-conversion/settings";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { deviceOpensFilesOf } from "../shared-device/scope";
import { storageReadError } from "../storage/read-errors";
import { getPrivateObject } from "../storage/s3";
import {
  assetResponseType,
  PDF_TYPE,
  pdfPreviewPolicy,
} from "../utils/asset-response";
import { normalizeApiServerUrl } from "../utils/openapi-spec";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { stepFileInWork } from "../work-instruction/lifecycle";
import { WORK_INSTRUCTION_RECORD_TYPE } from "../work-instruction/types";
import { assertRecordWriteAccess, storedFileFilter } from "./access";
import { contentDisposition } from "./disposition";
import { listFileLibrary } from "./library";
import {
  fileLibraryPageSchema,
  recordFileDeletedSchema,
  recordFileListSchema,
  recordFileSchema,
  recordFileUploadSchema,
} from "./response";
import {
  createRecordFileUploadBody,
  downloadQuery,
  fileLibraryQuery,
  finalizeRecordFileBody,
  recordFileParam,
  recordFilesParam,
  updateRecordFileBody,
  workspaceFileParam,
  workspaceParam,
} from "./schema";
import {
  canReadFile,
  canWriteFile,
  createRecordFileUpload,
  deleteRecordFile,
  finalizeRecordFile,
  inGroups,
  listRecordFileRows,
  loadRecordFile,
  memberRole,
  queueMissingModels,
  RECORD_FILE_NOT_FOUND,
  type RecordFileRow,
  recordFileLimits,
  toRecordFile,
  updateRecordFileMeta,
} from "./service";
import "./subscribers";

// Files on app records (tag "Record files"), mounted under /workspace.
// Every route runs the record gate (app-record/access.ts: the record type's
// read or update permission, its app switch and the record's visibility),
// then the record type's `canEdit` for writes and each file's restriction
// groups. A file the caller may not open answers 404, like a missing one.

const TAGS = ["Record files"];
const ERRORS = {
  403: errorResponse(
    "No workspace access, missing the record type's permission, or its app is off (code APP_DISABLED)",
  ),
  404: errorResponse(
    "Unknown record type, a record or file not in the workspace, or a file the caller may not open",
  ),
} as const;
const WRITE_ERRORS = {
  ...ERRORS,
  409: errorResponse(
    "The record can't be changed in its current state, or the file is released",
  ),
} as const;

type Variables = BaseVariables & { workspaceId: string };

/** Where file URLs point: MARGAYA_API_URL, else this request's origin. */
function apiBaseUrl(c: Context) {
  return normalizeApiServerUrl(
    process.env.MARGAYA_API_URL || new URL(c.req.url).origin,
  );
}

function jsonBody<T>(schema: T) {
  return { required: true, content: { "application/json": { schema } } };
}

const listRoute = createRoute({
  method: "get",
  operationId: "listRecordFiles",
  path: "/{workspaceId}/records/{recordType}/{recordId}/files",
  tags: TAGS,
  summary: "List a record's files",
  description:
    "The record's files, newest first, with their engineering metadata (role, printed revision, released, restriction roles) and the upload limits. Files whose read roles leave the caller out are not listed. Needs the record type's read permission and its app on.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: recordFilesParam },
  responses: {
    200: jsonResponse("The record's files", recordFileListSchema),
    ...ERRORS,
  },
});

const uploadRoute = createRoute({
  method: "post",
  operationId: "createRecordFileUpload",
  path: "/{workspaceId}/records/{recordType}/{recordId}/files/upload",
  tags: TAGS,
  summary: "Start a record file upload",
  description:
    "Step 1 of 3: checks the name, type and size (3D model and CAD files may reach the model cap, S3_MAX_MODEL_UPLOAD_BYTES; thumbnails must be PNG, JPEG or WebP within the image cap) and answers with a presigned PUT for the bytes. Send the bytes there with the given headers, then finalize. Needs the record type's update permission, a record that allows edits and the app on.",
  middleware: [workspaceAccess.fromParam(), requireEntitlement] as const,
  request: {
    params: recordFilesParam,
    body: jsonBody(createRecordFileUploadBody),
  },
  responses: {
    200: jsonResponse("Where to send the bytes", recordFileUploadSchema),
    400: errorResponse("An invalid name, type or size, or the record is full"),
    ...WRITE_ERRORS,
    503: errorResponse("File uploads are not configured on this instance"),
  },
});

const finalizeRoute = createRoute({
  method: "post",
  operationId: "finalizeRecordFile",
  path: "/{workspaceId}/records/{recordType}/{recordId}/files",
  tags: TAGS,
  summary: "Finish a record file upload",
  description:
    "Step 3 of 3: checks that the key was issued for this record and that storage holds exactly the declared file, then lists it on the record and writes the record's history. Finalizing the same key again answers with the same file. Needs the record type's update permission, a record that allows edits and the app on.",
  middleware: [workspaceAccess.fromParam(), requireEntitlement] as const,
  request: { params: recordFilesParam, body: jsonBody(finalizeRecordFileBody) },
  responses: {
    200: jsonResponse("The recorded file", recordFileSchema),
    400: errorResponse(
      "A key of another record, an object that doesn't match, or the record is full",
    ),
    ...WRITE_ERRORS,
    503: errorResponse("File uploads are not configured on this instance"),
  },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateRecordFile",
  path: "/{workspaceId}/records/{recordType}/{recordId}/files/{fileId}",
  tags: TAGS,
  summary: "Update a record file's metadata",
  description:
    "Sets the file's role (drawing, model, spec, certificate, other), the revision printed on it, its released flag and its read and write roles. A released file only accepts released: false. Needs the record type's update permission, a record that allows edits, the file's write roles and the app on.",
  middleware: [workspaceAccess.fromParam(), requireEntitlement] as const,
  request: { params: recordFileParam, body: jsonBody(updateRecordFileBody) },
  responses: {
    200: jsonResponse("The updated file", recordFileSchema),
    ...WRITE_ERRORS,
  },
});

const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteRecordFile",
  path: "/{workspaceId}/records/{recordType}/{recordId}/files/{fileId}",
  tags: TAGS,
  summary: "Delete a record file",
  description:
    "Removes the file and its bytes and writes the record's history. Released files are refused until unreleased. Needs the record type's update permission, a record that allows edits, the file's write roles and the app on.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: recordFileParam },
  responses: {
    200: jsonResponse("Whether a file was removed", recordFileDeletedSchema),
    ...WRITE_ERRORS,
  },
});

const downloadRoute = createRoute({
  method: "get",
  operationId: "getRecordFile",
  path: "/{workspaceId}/record-files/{fileId}",
  tags: TAGS,
  summary: "Download a record file",
  description:
    "The file's bytes. Images, PDFs, audio and video are served inline with their own type, plain-text files inline as text/plain, and everything else as an application/octet-stream attachment; add ?download=1 to always download. Needs the read permission of the file's record type, the record visible to the caller, the file's read roles and the app on.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: workspaceFileParam, query: downloadQuery },
  responses: {
    200: {
      description: "The file",
      content: { "*/*": { schema: { type: "string", format: "binary" } } },
    },
    ...ERRORS,
    503: errorResponse(
      "File storage can't be reached; try again after Retry-After seconds",
    ),
  },
});

const NO_WEB_MODEL = "The file has no web model";

const webModelRoute = createRoute({
  method: "get",
  operationId: "getRecordFileModel",
  path: "/{workspaceId}/record-files/{fileId}/model",
  tags: TAGS,
  summary: "Download a record file's web model",
  description:
    "The compact binary glTF the server made of a 3D or CAD file: metres, Y up, the file's parts by name, gzip-compressed on the way when the client accepts it. 404 while there is none (see the file's `model`), and for glTF files, which are shown as they are. Supports If-None-Match. Needs the same access as the file itself.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: workspaceFileParam, query: downloadQuery },
  responses: {
    200: {
      description: "The web model",
      content: {
        "model/gltf-binary": { schema: { type: "string", format: "binary" } },
      },
    },
    304: { description: "Not modified since the ETag in If-None-Match" },
    ...ERRORS,
  },
});

const posterRoute = createRoute({
  method: "get",
  operationId: "getRecordFilePoster",
  path: "/{workspaceId}/record-files/{fileId}/poster",
  tags: TAGS,
  summary: "Get a record file's picture",
  description:
    "A 512 px PNG the server drew of a 3D or CAD file, on a transparent background. 404 while there is none. Supports If-None-Match. Needs the same access as the file itself.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: workspaceFileParam },
  responses: {
    200: {
      description: "The picture",
      content: {
        "image/png": { schema: { type: "string", format: "binary" } },
      },
    },
    304: { description: "Not modified since the ETag in If-None-Match" },
    ...ERRORS,
  },
});

const convertRoute = createRoute({
  method: "post",
  operationId: "convertRecordFileModel",
  path: "/{workspaceId}/records/{recordType}/{recordId}/files/{fileId}/model",
  tags: TAGS,
  summary: "Make a record file's web model again",
  description:
    "Queues the conversion of a 3D or CAD file, after a failure or to make it again. The file itself doesn't change, so it works on locked records and released files too; what the file already has stays until the new model is ready. Does nothing while a conversion is under way. Needs the record type's update permission and the app on.",
  middleware: [workspaceAccess.fromParam(), requireEntitlement] as const,
  request: { params: recordFileParam },
  responses: {
    200: jsonResponse("The file, with its model queued", recordFileSchema),
    ...ERRORS,
    409: errorResponse(
      "The server doesn't convert this file: not a 3D or CAD file, or model conversion is off",
    ),
  },
});

const libraryRoute = createRoute({
  method: "get",
  operationId: "listFileLibrary",
  path: "/{workspaceId}/files",
  tags: TAGS,
  summary: "List the workspace file library",
  description:
    "Every record file the caller may open (thumbnails left out), newest first, each with its record's number, title and web path. Filter by words in the name, record type and type family. Record types whose permission the caller lacks or whose app is off are left out, as are records hidden from the caller and files whose read roles leave the caller out; a page may hold fewer entries than `limit`, so follow `nextCursor` until it is null.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: workspaceParam, query: fileLibraryQuery },
  responses: {
    200: jsonResponse("A page of files", fileLibraryPageSchema),
    400: errorResponse("An invalid cursor"),
    403: errorResponse("No workspace access"),
  },
});

/** The file of the record, opened by the caller, or 404. */
async function fileOf(
  c: Context,
  ref: { workspaceId: string; recordType: string; recordId: string },
  fileId: string,
  role: string | null,
) {
  const row = await loadRecordFile(ref.workspaceId, fileId);
  if (
    !row ||
    row.recordType !== ref.recordType ||
    row.recordId !== ref.recordId ||
    !canReadFile(row, role) ||
    !(await storedFileFilter(c, [row.recordType]))(row)
  ) {
    throw new HTTPException(404, { message: RECORD_FILE_NOT_FOUND });
  }
  return row;
}

/**
 * The path names no record, so a shared device's path check can't tell the
 * floor's files from a stock document's: that is decided here.
 */
async function openOnDevice(c: Context, row: RecordFileRow) {
  if (!c.get("apiKey")?.sharedDevice) return true;
  if (row.recordType === WORK_INSTRUCTION_RECORD_TYPE) {
    return stepFileInWork(row.recordId, row.id);
  }
  // The floor's documents: the text in force, no draft and no other file.
  if (row.recordType === CONTROLLED_DOCUMENT_RECORD_TYPE) {
    return fileInForce(row.recordId, row.id);
  }
  return deviceOpensFilesOf(row.recordType);
}

/** One file by its id alone, for a caller who may open it, else 404. */
async function openableFile(c: Context, workspaceId: string, fileId: string) {
  const row = await loadRecordFile(workspaceId, fileId);
  if (!row || !(await openOnDevice(c, row))) {
    throw new HTTPException(404, { message: RECORD_FILE_NOT_FOUND });
  }
  try {
    await assertRecordAccess(c, {
      workspaceId,
      recordType: row.recordType,
      recordId: row.recordId,
      need: "read",
    });
  } catch (error) {
    // A caller without access learns nothing about the file.
    // A switched-off app still answers APP_DISABLED (its own response).
    if (error instanceof HTTPException && error.status === 403 && !error.res) {
      throw new HTTPException(404, { message: RECORD_FILE_NOT_FOUND });
    }
    throw error;
  }
  if (
    !canReadFile(row, await memberRole(c.get("userId"), workspaceId)) ||
    !(await storedFileFilter(c, [row.recordType]))(row)
  ) {
    throw new HTTPException(404, { message: RECORD_FILE_NOT_FOUND });
  }
  return row;
}

/** Headers of what the server made from a file, or a 304 for a fresh copy. */
function madeFileHeaders(c: Context, row: RecordFileRow) {
  const etag = `"${row.id}-${row.modelFinishedAt?.getTime() ?? 0}"`;
  return {
    // A compressing proxy may mark the tag as weak.
    fresh: (c.req.header("If-None-Match") ?? "")
      .split(",")
      .some((tag) => tag.trim().replace(/^W\//, "") === etag),
    headers: {
      "Cache-Control": "private, max-age=120",
      ETag: etag,
      "X-Content-Type-Options": "nosniff",
    },
  };
}

const recordFile = apiRouter<Variables>()
  .openapi(libraryRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const query = c.req.valid("query");
    return c.json(
      await listFileLibrary(c, {
        workspaceId,
        apiBaseUrl: apiBaseUrl(c),
        ...query,
      }),
      200,
    );
  })
  .openapi(listRoute, async (c) => {
    const params = c.req.valid("param");
    const access = await assertRecordWriteAccess(c, {
      ...params,
      need: "read",
    });
    const base = apiBaseUrl(c);
    const storedVisible = await storedFileFilter(c, [params.recordType]);
    const rows = (await listRecordFileRows(params)).filter(
      (row) => canReadFile(row, access.role) && storedVisible(row),
    );
    await queueMissingModels(rows);
    const files = rows.map((row) =>
      toRecordFile(row, base, canWriteFile(row, access.role, access.editable)),
    );
    return c.json(
      { files, canEdit: access.editable, ...recordFileLimits() },
      200,
    );
  })
  .openapi(uploadRoute, async (c) => {
    const params = c.req.valid("param");
    const body = c.req.valid("json");
    await assertRecordWriteAccess(c, { ...params, need: "update" });
    const upload = await createRecordFileUpload(params, body);
    return c.json(upload, 200);
  })
  .openapi(finalizeRoute, async (c) => {
    const params = c.req.valid("param");
    const body = c.req.valid("json");
    const access = await assertRecordWriteAccess(c, {
      ...params,
      need: "update",
    });
    const userId = c.get("userId");
    const { row, created } = await finalizeRecordFile(params, {
      ...body,
      actorId: userId,
    });
    if (created) {
      await publishEvent("record.file_added", {
        ...params,
        fileId: row.id,
        kind: row.kind,
        userId,
      });
    }
    return c.json(
      toRecordFile(row, apiBaseUrl(c), canWriteFile(row, access.role, true)),
      200,
    );
  })
  .openapi(updateRoute, async (c) => {
    const { fileId, ...params } = c.req.valid("param");
    const body = c.req.valid("json");
    const access = await assertRecordWriteAccess(c, {
      ...params,
      need: "update",
    });
    const before = await fileOf(c, params, fileId, access.role);
    if (!canWriteFile(before, access.role, true)) {
      throw new HTTPException(403, {
        message: "The file's write roles leave you out",
      });
    }
    // Restricting a file needs its new write roles to keep the caller in,
    // so nobody (but an owner) removes their own access by mistake.
    if (
      body.writeRoles &&
      body.writeRoles.length > 0 &&
      !inGroups(body.writeRoles, access.role)
    ) {
      throw new HTTPException(400, {
        message: "writeRoles: must include your own role",
      });
    }
    const userId = c.get("userId");
    const changes = await updateRecordFileMeta(params, fileId, body, userId);
    if (Object.keys(changes).length > 0) {
      await publishEvent("record.file_updated", {
        ...params,
        fileId,
        userId,
        released: "released" in changes ? body.released : undefined,
      });
    }
    const after = await fileOf(c, params, fileId, access.role);
    return c.json(
      toRecordFile(
        after,
        apiBaseUrl(c),
        canWriteFile(after, access.role, true),
      ),
      200,
    );
  })
  .openapi(deleteRoute, async (c) => {
    const { fileId, ...params } = c.req.valid("param");
    const access = await assertRecordWriteAccess(c, {
      ...params,
      need: "update",
    });
    const file = await fileOf(c, params, fileId, access.role);
    if (!canWriteFile(file, access.role, true)) {
      throw new HTTPException(403, {
        message: "The file's write roles leave you out",
      });
    }
    const userId = c.get("userId");
    const { deleted } = await deleteRecordFile(params, fileId, userId);
    if (deleted) {
      await publishEvent("record.file_removed", {
        ...params,
        fileId,
        userId,
      });
    }
    return c.json({ deleted }, 200);
  })
  .openapi(convertRoute, async (c) => {
    const { fileId, ...params } = c.req.valid("param");
    // Only the stand-in is rebuilt, so the record's lock doesn't apply.
    const access = await assertRecordWriteAccess(c, {
      ...params,
      need: "read",
    });
    if (
      !(await hasWorkspacePermission(c, access.definition.permissions.update))
    ) {
      throw new HTTPException(403, {
        message: "You don't have permission to change this record",
      });
    }
    const before = await fileOf(c, params, fileId, access.role);
    if (!convertsFile(before)) {
      throw new HTTPException(409, {
        message: "This server doesn't convert this file",
      });
    }
    if (await requeueModel(params.workspaceId, fileId)) {
      await publishEvent("record.file_model_changed", { ...params, fileId });
    }
    const after = await fileOf(c, params, fileId, access.role);
    return c.json(
      toRecordFile(
        after,
        apiBaseUrl(c),
        canWriteFile(after, access.role, access.editable),
      ),
      200,
    );
  })
  .openapi(webModelRoute, async (c) => {
    const { workspaceId, fileId } = c.req.valid("param");
    const row = await openableFile(c, workspaceId, fileId);
    if (!row.modelWebKey) {
      throw new HTTPException(404, { message: NO_WEB_MODEL });
    }
    const { fresh, headers } = madeFileHeaders(c, row);
    const vary = { ...headers, Vary: "Accept-Encoding" };
    if (fresh) return c.body(null, 304, vary);
    let object: Awaited<ReturnType<typeof getPrivateObject>>;
    try {
      object = await getPrivateObject(row.modelWebKey);
    } catch (error) {
      throw storageReadError(error, NO_WEB_MODEL);
    }
    // Stored gzipped; unpacked for a download or a client without gzip.
    const download = c.req.valid("query").download;
    const saves = download === "1" || download === "true";
    const packed = /\bgzip\b/i.test(c.req.header("Accept-Encoding") ?? "");
    let body: unknown = object.body;
    if (!packed) {
      const gunzip = createGunzip();
      // `pipeline` ends both streams when either fails or the client leaves;
      // the reader of `gunzip` sees the error.
      pipeline(
        Readable.fromWeb(object.body as ReadableStream),
        gunzip,
        () => {},
      );
      body = Readable.toWeb(gunzip);
    }
    return new Response(body as BodyInit, {
      headers: {
        ...vary,
        "Content-Type": "model/gltf-binary",
        "Content-Disposition": contentDisposition(
          `${row.fileName.replace(/\.[^.]+$/, "")}.glb`,
          !saves,
        ),
        ...(packed
          ? {
              "Content-Encoding": "gzip",
              ...(object.contentLength
                ? { "Content-Length": String(object.contentLength) }
                : {}),
            }
          : {}),
      },
    });
  })
  .openapi(posterRoute, async (c) => {
    const { workspaceId, fileId } = c.req.valid("param");
    const row = await openableFile(c, workspaceId, fileId);
    const missing = () =>
      new HTTPException(404, { message: "The file has no picture" });
    if (!row.modelPosterKey) throw missing();
    const { fresh, headers } = madeFileHeaders(c, row);
    if (fresh) return c.body(null, 304, headers);
    const object = await getPrivateObject(row.modelPosterKey).catch((error) => {
      throw storageReadError(error, missing().message);
    });
    return new Response(object.body as BodyInit, {
      headers: { ...headers, "Content-Type": "image/png" },
    });
  })
  .openapi(downloadRoute, async (c) => {
    const { workspaceId, fileId } = c.req.valid("param");
    const row = await openableFile(c, workspaceId, fileId);
    let object: Awaited<ReturnType<typeof getPrivateObject>>;
    try {
      object = await getPrivateObject(row.objectKey);
    } catch (error) {
      throw storageReadError(error, "File object not found");
    }
    const stored =
      (object.contentType || row.mimeType)
        .toLowerCase()
        .split(";")[0]
        ?.trim() ?? "";
    const download = c.req.valid("query").download;
    const { inline, contentType } = assetResponseType(
      stored,
      download === "1" || download === "true",
    );
    const framable = inline && contentType === PDF_TYPE;
    return new Response(object.body as BodyInit, {
      headers: {
        "Cache-Control": "private, max-age=120",
        "Content-Disposition": contentDisposition(row.fileName, inline),
        "Content-Length": object.contentLength?.toString() || "",
        "Content-Type": contentType,
        "X-Content-Type-Options": "nosniff",
        ...(framable
          ? {
              "Content-Security-Policy": pdfPreviewPolicy(),
              "X-Frame-Options": "SAMEORIGIN",
            }
          : {}),
        ETag: object.etag || "",
        "Last-Modified": object.lastModified?.toUTCString() || "",
      },
    });
  });

export default recordFile;
