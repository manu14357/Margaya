import { createId } from "@paralleldrive/cuid2";
import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { getAppRecordType } from "../app-record/registry";
import db from "../database";
import {
  geometryModelTable,
  itemFileMetaTable,
  recordAttachmentTable,
  recordCommentTable,
  recordFieldValueTable,
  recordFileModelTable,
  recordTagTable,
  storageUploadTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import { geometryColumns, geometryKey } from "../geometry/files";
import { geometryReads } from "../geometry/settings";
import { type GeometryRow, geometryState } from "../geometry/state";
import {
  cancelModels,
  modelObjectKeys,
  queueModels,
} from "../model-conversion/queue";
import { convertsFile } from "../model-conversion/settings";
import type {
  ModelFailure,
  ModelStatus,
  RecordModelFacts,
} from "../model-conversion/types";
import { recordEvent } from "../record-event/service";
import { deleteS3Keys } from "../storage/cleanup-assets";
import {
  assertStorageConfigured,
  buildPrivateObjectKey,
  createObjectUploadUrl,
  getFileExtension,
  InvalidUploadedAssetError,
  isImageContentType,
  isModelFileName,
  maxUploadBytes,
  maxUploadBytesFor,
  putPrivateObject,
  sanitizePathSegment,
  validateTaskAssetUploadInput,
  verifyTaskAssetUpload,
} from "../storage/s3";
import { recordPendingUpload } from "../storage/upload-sweep";
import {
  normalizeAttachmentContentType,
  sanitizeAttachmentFilename,
} from "../task-attachment/filename";
import { splitRoles } from "../utils/role-ceiling";
import type { FileRole, RecordFileKind } from "./schema";
import { removeStoredObjects } from "./stored-objects";

// Files on app records (record_attachment). The bytes take the same three
// steps as task attachments: the API hands out a presigned PUT (or local
// upload link) under the record's own key folder, the browser sends the
// bytes, then finalize checks the key and the stored object and writes the
// row. Model and CAD files get the model cap. Rows have no foreign key to
// their record: removeRecordFileData() runs inside the record's delete.
// Authorization (the record type's permissions, its app switch, visibility
// and `canEdit`) is the caller's job; see access.ts.

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Writer = Pick<Transaction, "select" | "insert" | "delete" | "update">;

/** Files one record may hold, thumbnails and stored PDFs included. */
export const MAX_RECORD_FILES = 200;
export const RECORD_FILE_NOT_FOUND = "File not found";
export const UPLOADS_NOT_CONFIGURED =
  "File uploads are not configured on this instance";
export const KEY_MISMATCH = "Upload key does not match this record";
export const RECORD_FILE_CAP_MESSAGE = `A record can have at most ${MAX_RECORD_FILES} files`;
export const RELEASED_FILE_MESSAGE =
  "The file is released; unrelease it before changing or deleting it";
export const FILE_IN_USE_MESSAGE =
  "The record shows this file; take it off there before deleting it";

const THUMBNAIL_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

export type RecordRef = {
  workspaceId: string;
  recordType: string;
  recordId: string;
};

/** The object folder of a record's files (before S3_KEY_PREFIX). */
export function recordFileKeyPrefix(ref: RecordRef): string {
  return [
    "workspace",
    sanitizePathSegment(ref.workspaceId),
    "records",
    sanitizePathSegment(ref.recordType),
    sanitizePathSegment(ref.recordId),
  ].join("/");
}

/** A fresh object key for a file of the record, S3_KEY_PREFIX applied. */
export function newRecordFileKey(ref: RecordRef, fileName: string): string {
  const extension = getFileExtension(fileName);
  const base =
    sanitizePathSegment(fileName.replace(/\.[^/.]+$/, "") || "file")
      .replace(/^\.+/, "")
      .slice(0, 64) || "file";
  const name = `${Date.now()}-${createId()}-${base}${extension ? `.${extension}` : ""}`;
  return buildPrivateObjectKey(`${recordFileKeyPrefix(ref)}/${name}`);
}

/**
 * Whether `key` was issued for this record: under its folder, one plain
 * segment after it (a traversal suffix could walk into another record).
 */
export function keyBelongsToRecord(key: string, ref: RecordRef): boolean {
  const prefix = `${buildPrivateObjectKey(recordFileKeyPrefix(ref))}/`;
  if (!key.startsWith(prefix)) return false;
  const suffix = key.slice(prefix.length);
  return /^[A-Za-z0-9._-]+$/.test(suffix) && !suffix.startsWith(".");
}

/** The upload limits a client shows before it sends anything. */
export function recordFileLimits() {
  return {
    maxFiles: MAX_RECORD_FILES,
    maxBytes: maxUploadBytes(),
    maxModelBytes: maxUploadBytesFor("model.step"),
  };
}

function badRequest(message: string): never {
  throw new HTTPException(400, { message });
}

/** Name, type and size checks shared by upload and finalize. */
export function validateRecordUpload(input: {
  fileName: string;
  contentType: string;
  size: number;
  kind: RecordFileKind;
}) {
  const name = sanitizeAttachmentFilename(input.fileName);
  const type = normalizeAttachmentContentType(input.contentType).toLowerCase();
  if (input.kind === "thumbnail") {
    if (!THUMBNAIL_TYPES.has(type)) {
      badRequest("A thumbnail must be a PNG, JPEG or WebP picture");
    }
    if (input.size > maxUploadBytes()) {
      badRequest(
        `Upload exceeds the maximum upload size of ${Math.floor(maxUploadBytes() / (1024 * 1024))}MB.`,
      );
    }
  }
  try {
    validateTaskAssetUploadInput(
      type,
      input.size,
      input.kind === "thumbnail" ? undefined : name,
    );
  } catch (error) {
    badRequest(error instanceof Error ? error.message : "Invalid upload");
  }
  return { name, type };
}

/** 400 unless the record type takes this kind of file (`fileTypes`). */
export function assertRecordFileType(
  fileTypes: readonly string[] | undefined,
  contentType: string,
) {
  if (!fileTypes) return;
  const type = normalizeAttachmentContentType(contentType).toLowerCase();
  const taken = fileTypes.some((allowed) =>
    allowed.endsWith("/*")
      ? type.startsWith(allowed.slice(0, -1))
      : type === allowed,
  );
  if (!taken) {
    badRequest(`This record takes only these files: ${fileTypes.join(", ")}`);
  }
}

function storageReady() {
  try {
    assertStorageConfigured();
  } catch {
    // The storage error can name the configuration; never echo it.
    throw new HTTPException(503, { message: UPLOADS_NOT_CONFIGURED });
  }
}

export async function countRecordFiles(
  ref: RecordRef,
  reader: Pick<Transaction, "select"> = db,
) {
  const [row] = await reader
    .select({ total: count() })
    .from(recordAttachmentTable)
    .where(recordWhere(ref));
  return Number(row?.total ?? 0);
}

function recordWhere(ref: RecordRef) {
  return and(
    eq(recordAttachmentTable.workspaceId, ref.workspaceId),
    eq(recordAttachmentTable.recordType, ref.recordType),
    eq(recordAttachmentTable.recordId, ref.recordId),
  );
}

/** Step 1 of 3: a presigned PUT for the bytes, under the record's folder. */
export async function createRecordFileUpload(
  ref: RecordRef,
  input: {
    fileName: string;
    contentType: string;
    size: number;
    kind: RecordFileKind;
  },
) {
  const { name, type } = validateRecordUpload(input);
  if ((await countRecordFiles(ref)) >= MAX_RECORD_FILES) {
    badRequest(RECORD_FILE_CAP_MESSAGE);
  }
  storageReady();
  let upload: Awaited<ReturnType<typeof createObjectUploadUrl>>;
  try {
    upload = await createObjectUploadUrl(
      newRecordFileKey(ref, name),
      type,
      input.size,
    );
  } catch {
    throw new HTTPException(503, { message: UPLOADS_NOT_CONFIGURED });
  }
  await recordPendingUpload(upload.key);
  return upload;
}

export type RecordFileRow = {
  id: string;
  workspaceId: string;
  recordType: string;
  recordId: string;
  objectKey: string;
  fileName: string;
  mimeType: string;
  size: number;
  kind: string;
  createdAt: Date;
  creatorId: string | null;
  creatorName: string | null;
  creatorImage: string | null;
  role: string | null;
  revisionLabel: string | null;
  released: boolean | null;
  releasedAt: Date | null;
  readRoles: string[] | null;
  writeRoles: string[] | null;
  /** The web model made of the file; all null without one. */
  modelStatus: ModelStatus | null;
  modelReason: ModelFailure | null;
  modelFinishedAt: Date | null;
  modelWebKey: string | null;
  modelWebSize: number | null;
  modelPosterKey: string | null;
  modelFacts: RecordModelFacts | null;
  /** What the geometry service made of it; all null without one. */
  geometry: GeometryRow | null;
};

const fileColumns = {
  id: recordAttachmentTable.id,
  workspaceId: recordAttachmentTable.workspaceId,
  recordType: recordAttachmentTable.recordType,
  recordId: recordAttachmentTable.recordId,
  objectKey: recordAttachmentTable.objectKey,
  fileName: recordAttachmentTable.fileName,
  mimeType: recordAttachmentTable.mimeType,
  size: recordAttachmentTable.size,
  kind: recordAttachmentTable.kind,
  createdAt: recordAttachmentTable.createdAt,
  creatorId: userTable.id,
  creatorName: userTable.name,
  creatorImage: userTable.image,
  role: itemFileMetaTable.role,
  revisionLabel: itemFileMetaTable.revisionLabel,
  released: itemFileMetaTable.released,
  releasedAt: itemFileMetaTable.releasedAt,
  readRoles: itemFileMetaTable.readRoles,
  writeRoles: itemFileMetaTable.writeRoles,
  modelStatus: recordFileModelTable.status,
  modelReason: recordFileModelTable.reason,
  modelFinishedAt: recordFileModelTable.finishedAt,
  modelWebKey: recordFileModelTable.webKey,
  modelWebSize: recordFileModelTable.webSize,
  modelPosterKey: recordFileModelTable.posterKey,
  modelFacts: recordFileModelTable.facts,
  geometry: geometryColumns,
};

export function selectRecordFiles(reader: Pick<Transaction, "select"> = db) {
  return reader
    .select(fileColumns)
    .from(recordAttachmentTable)
    .leftJoin(userTable, eq(userTable.id, recordAttachmentTable.createdBy))
    .leftJoin(
      itemFileMetaTable,
      eq(itemFileMetaTable.fileId, recordAttachmentTable.id),
    )
    .leftJoin(
      recordFileModelTable,
      eq(recordFileModelTable.fileId, recordAttachmentTable.id),
    )
    .leftJoin(
      geometryModelTable,
      eq(geometryModelTable.fileId, recordAttachmentTable.id),
    );
}

/** A record's files, newest first. */
export async function listRecordFileRows(ref: RecordRef) {
  return (await selectRecordFiles()
    .where(recordWhere(ref))
    .orderBy(
      desc(recordAttachmentTable.createdAt),
      desc(recordAttachmentTable.id),
    )) as RecordFileRow[];
}

/** One file of the workspace, or null. */
export async function loadRecordFile(
  workspaceId: string,
  fileId: string,
  reader: Pick<Transaction, "select"> = db,
) {
  const [row] = (await selectRecordFiles(reader)
    .where(
      and(
        eq(recordAttachmentTable.id, fileId),
        eq(recordAttachmentTable.workspaceId, workspaceId),
      ),
    )
    .limit(1)) as RecordFileRow[];
  return row ?? null;
}

// --- who may open and change a file ----------------------------------------

/** The caller's workspace role name, or null when not a member. */
export async function memberRole(
  userId: string,
  workspaceId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ role: workspaceUserTable.role })
    .from(workspaceUserTable)
    .where(
      and(
        eq(workspaceUserTable.userId, userId),
        eq(workspaceUserTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  return row?.role ?? null;
}

/**
 * Whether the member's role, which may name several ("member,auditor"),
 * overlaps the groups. No groups means everyone; owners always pass.
 */
export function inGroups(
  groups: readonly string[] | null,
  role: string | null,
): boolean {
  if (!groups || groups.length === 0) return true;
  const roles = splitRoles(role);
  if (roles.includes("owner")) return true;
  return roles.some((name) => groups.includes(name));
}

/** Read roles, or write roles (who may change a file may also open it). */
export function canReadFile(
  file: Pick<RecordFileRow, "readRoles" | "writeRoles">,
  role: string | null,
): boolean {
  if (inGroups(file.readRoles, role)) return true;
  return Boolean(file.writeRoles?.length) && inGroups(file.writeRoles, role);
}

/** The record is editable for the caller and the file's write roles allow. */
export function canWriteFile(
  file: Pick<RecordFileRow, "writeRoles">,
  role: string | null,
  recordEditable: boolean,
): boolean {
  return recordEditable && inGroups(file.writeRoles, role);
}

/**
 * Queues the models of these rows that were never converted: files from
 * before the server converted any, or from a restored backup. The rows
 * answer "queued" from here on.
 */
export async function queueMissingModels(rows: RecordFileRow[]) {
  const missing = rows.filter((row) =>
    geometryReads(row)
      ? row.geometry === null
      : row.modelStatus === null && row.geometry?.status !== "ready",
  );
  const [first] = missing;
  if (!first) return;
  const { sent, converting } = await queueModels(first.workspaceId, missing);
  for (const row of missing) {
    // A model it already has stays in use until the new one is there.
    if (converting.has(row.id)) row.modelStatus ??= "queued";
    row.geometry ??= sent.get(row.id) ?? null;
  }
}

/** Where the bytes of the file's web model and picture are stored. */
export function modelKeysOf(row: RecordFileRow) {
  const made = row.geometry;
  return {
    webKey: (made && geometryKey(made, "web")) ?? row.modelWebKey,
    posterKey: (made && geometryKey(made, "poster")) ?? row.modelPosterKey,
    /** Changes whenever either is made again. */
    version: Math.max(
      row.modelFinishedAt?.getTime() ?? 0,
      row.geometry?.finishedAt?.getTime() ?? 0,
    ),
  };
}

/** How far the file's web model is, or null when the server makes none. */
function modelOf(row: RecordFileRow, url: string) {
  const { geometry } = row;
  const made = geometry?.summary ?? null;
  const facts = made ?? row.modelFacts;
  const { webKey, posterKey, version } = modelKeysOf(row);
  const waiting = (status: string | null | undefined) =>
    status === "queued" || status === "running";
  let status = row.modelStatus;
  if (webKey || made) status = "ready";
  else if (waiting(geometry?.status) && !waiting(status)) {
    status = geometry?.status ?? null;
  }
  if (!status) return null;
  // Conversion was turned off meanwhile: nothing will come of waiting.
  if (waiting(status) && !convertsFile(row) && !geometryReads(row)) {
    if (!facts) return null;
    status = "ready";
  }
  return {
    status,
    reason: status === "failed" ? row.modelReason : null,
    webUrl: webKey ? `${url}/model?v=${version}` : null,
    webSize:
      Number((made ? geometry?.webBytes : null) ?? row.modelWebSize ?? 0) ||
      null,
    posterUrl: posterKey ? `${url}/poster?v=${version}` : null,
    size: facts?.size ?? null,
    area: facts?.area ?? null,
    volume: facts?.volume ?? null,
    triangles: facts?.triangles ?? 0,
    parts: facts?.parts ?? 0,
    geometry: geometryState(geometry, geometryReads(row)),
  };
}

/** The public shape; `apiBaseUrl` already ends in /api. */
export function toRecordFile(
  row: RecordFileRow,
  apiBaseUrl: string,
  canEdit: boolean,
) {
  const url = `${apiBaseUrl}/workspace/${row.workspaceId}/record-files/${row.id}`;
  return {
    id: row.id,
    recordType: row.recordType,
    recordId: row.recordId,
    fileName: row.fileName,
    mimeType: row.mimeType,
    size: Number(row.size),
    kind: (["file", "thumbnail", "pdf"].includes(row.kind)
      ? row.kind
      : "file") as RecordFileKind,
    url,
    model: modelOf(row, url),
    role: (row.role ?? defaultRole(row)) as FileRole,
    revisionLabel: row.revisionLabel ?? null,
    released: Boolean(row.released),
    releasedAt: row.releasedAt ?? null,
    readRoles: row.readRoles ?? [],
    writeRoles: row.writeRoles ?? [],
    canEdit,
    createdBy:
      row.creatorId && row.creatorName !== null
        ? { id: row.creatorId, name: row.creatorName, image: row.creatorImage }
        : null,
    createdAt: row.createdAt,
  };
}

/** A file without metadata reads as a model when it is one. */
function defaultRole(row: Pick<RecordFileRow, "fileName">): FileRole {
  return isModelFileName(row.fileName) ? "model" : "other";
}

// --- writes ----------------------------------------------------------------

/**
 * Step 3 of 3: records an uploaded file after checking that its key belongs
 * to this record and that storage holds exactly the declared file. A retry
 * with the same key answers with the same file.
 */
export async function finalizeRecordFile(
  ref: RecordRef,
  input: {
    key: string;
    fileName: string;
    contentType: string;
    size: number;
    kind: RecordFileKind;
    actorId: string;
  },
): Promise<{ row: RecordFileRow; created: boolean }> {
  const { name, type } = validateRecordUpload(input);
  storageReady();
  const objectKey = input.key.trim();
  if (!keyBelongsToRecord(objectKey, ref)) badRequest(KEY_MISMATCH);

  const existing = await fileByKey(ref, objectKey);
  if (existing) return { row: existing, created: false };

  let uploaded: { size: number; contentType: string };
  try {
    uploaded = await verifyTaskAssetUpload(objectKey, {
      size: input.size,
      contentType: type,
    });
  } catch (error) {
    if (error instanceof InvalidUploadedAssetError) badRequest(error.message);
    throw new HTTPException(503, {
      message: "Unable to verify uploaded object.",
    });
  }
  if (input.kind === "thumbnail" && !isImageContentType(uploaded.contentType)) {
    badRequest("A thumbnail must be a PNG, JPEG or WebP picture");
  }

  const result = await db.transaction(async (tx) => {
    // Serializes finalizes of one record, so two uploads can't both take
    // the last slot.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`record-files:${ref.recordType}:${ref.recordId}`}))`,
    );
    const [sameKey] = await tx
      .select({ id: recordAttachmentTable.id })
      .from(recordAttachmentTable)
      .where(
        and(recordWhere(ref), eq(recordAttachmentTable.objectKey, objectKey)),
      )
      .limit(1);
    if (sameKey) return { status: "conflict" as const };
    if ((await countRecordFiles(ref, tx)) >= MAX_RECORD_FILES) {
      return { status: "full" as const };
    }
    const [row] = await tx
      .insert(recordAttachmentTable)
      .values({
        ...ref,
        objectKey,
        fileName: name,
        mimeType: uploaded.contentType,
        size: uploaded.size,
        kind: input.kind,
        createdBy: input.actorId,
      })
      .returning({ id: recordAttachmentTable.id });
    if (!row) return { status: "conflict" as const };
    await recordEvent(tx, {
      ...ref,
      action: input.kind === "thumbnail" ? "thumbnail_added" : "file_added",
      actorId: input.actorId,
      changes: { fileId: row.id, fileName: name, size: uploaded.size },
    });
    return { status: "inserted" as const, id: row.id };
  });

  if (result.status === "full") {
    await removeStoredObjects([objectKey]);
    badRequest(RECORD_FILE_CAP_MESSAGE);
  }
  if (result.status === "conflict") {
    const winner = await fileByKey(ref, objectKey);
    if (!winner) badRequest(KEY_MISMATCH);
    return { row: winner, created: false };
  }
  await queueModels(ref.workspaceId, [
    { id: result.id, fileName: name, kind: input.kind },
  ]);
  const row = await loadRecordFile(ref.workspaceId, result.id);
  if (!row) throw new HTTPException(404, { message: RECORD_FILE_NOT_FOUND });
  return { row, created: true };
}

/** The record's file stored under this key; a later revision may share it. */
async function fileByKey(ref: RecordRef, objectKey: string) {
  const [row] = (await selectRecordFiles()
    .where(
      and(recordWhere(ref), eq(recordAttachmentTable.objectKey, objectKey)),
    )
    .limit(1)) as RecordFileRow[];
  return row ?? null;
}

/**
 * Stores a file the server made itself (a PDF, an import) with a record, in
 * one call: bytes first, then the row and a history entry. Returns the new
 * file's id. Throws when storage is off or the write fails; callers that
 * must not fail (a print after a release) catch it.
 */
export async function storeRecordFile(input: {
  workspaceId: string;
  recordType: string;
  recordId: string;
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  kind?: RecordFileKind;
  actorId: string | null;
}): Promise<{ fileId: string; objectKey: string }> {
  const ref = {
    workspaceId: input.workspaceId,
    recordType: input.recordType,
    recordId: input.recordId,
  };
  if (input.bytes.byteLength === 0) throw new Error("Empty file");
  assertStorageConfigured();
  const name = sanitizeAttachmentFilename(input.fileName);
  const objectKey = newRecordFileKey(ref, name);
  await putPrivateObject(objectKey, input.bytes, input.mimeType);
  try {
    const fileId = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(recordAttachmentTable)
        .values({
          ...ref,
          objectKey,
          fileName: name,
          mimeType: input.mimeType,
          size: input.bytes.byteLength,
          kind: input.kind ?? "file",
          createdBy: input.actorId,
        })
        .returning({ id: recordAttachmentTable.id });
      if (!row) throw new Error("The file row was not written");
      await recordEvent(tx, {
        ...ref,
        action: "file_added",
        actorId: input.actorId,
        changes: {
          fileId: row.id,
          fileName: name,
          size: input.bytes.byteLength,
        },
      });
      return row.id;
    });
    await queueModels(ref.workspaceId, [
      { id: fileId, fileName: name, kind: input.kind ?? "file" },
    ]).catch((error) => {
      // The file is stored; listing it queues its model again.
      console.error("models: queueing failed", error);
    });
    return { fileId, objectKey };
  } catch (error) {
    await deleteS3Keys([objectKey]).catch(() => undefined);
    throw error;
  }
}

/**
 * Removes one file: its row (and metadata) and history entry in one
 * transaction, then its bytes, unless another revision's file still uses
 * them. Released files are refused (409).
 */
export async function deleteRecordFile(
  ref: RecordRef,
  fileId: string,
  actorId: string,
): Promise<{ deleted: boolean; fileName: string | null }> {
  const outcome = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: recordAttachmentTable.id,
        objectKey: recordAttachmentTable.objectKey,
        fileName: recordAttachmentTable.fileName,
        released: itemFileMetaTable.released,
        readRoles: itemFileMetaTable.readRoles,
      })
      .from(recordAttachmentTable)
      .leftJoin(
        itemFileMetaTable,
        eq(itemFileMetaTable.fileId, recordAttachmentTable.id),
      )
      .where(and(eq(recordAttachmentTable.id, fileId), recordWhere(ref)))
      .for("update", { of: recordAttachmentTable })
      .limit(1);
    if (!row) return null;
    if (row.released) {
      throw new HTTPException(409, { message: RELEASED_FILE_MESSAGE });
    }
    if (
      await getAppRecordType(ref.recordType)?.fileInUse?.(
        tx,
        ref.recordId,
        row.id,
      )
    ) {
      throw new HTTPException(409, { message: FILE_IN_USE_MESSAGE });
    }
    const modelKeys = await modelObjectKeys(tx, { fileIds: [row.id] });
    await tx
      .delete(recordAttachmentTable)
      .where(eq(recordAttachmentTable.id, row.id));
    await recordEvent(tx, {
      ...ref,
      action: "file_removed",
      actorId,
      // Its roles go with the file, so a restricted name is not kept.
      changes: row.readRoles?.length
        ? { fileId: row.id }
        : { fileId: row.id, fileName: row.fileName },
    });
    return { ...row, modelKeys };
  });
  if (!outcome) return { deleted: false, fileName: null };
  cancelModels([fileId]);
  await removeStoredObjects([outcome.objectKey, ...outcome.modelKeys]);
  return { deleted: true, fileName: outcome.fileName };
}

export type FileMetaPatch = {
  role?: FileRole;
  revisionLabel?: string | null;
  released?: boolean;
  readRoles?: string[];
  writeRoles?: string[];
};

/**
 * Updates a file's engineering metadata. While a file is released only
 * `released: false` may change it. Returns the changed fields for history.
 */
export async function updateRecordFileMeta(
  ref: RecordRef,
  fileId: string,
  patch: FileMetaPatch,
  actorId: string,
) {
  return db.transaction(async (tx) => {
    const [file] = await tx
      .select({
        id: recordAttachmentTable.id,
        fileName: recordAttachmentTable.fileName,
      })
      .from(recordAttachmentTable)
      .where(and(eq(recordAttachmentTable.id, fileId), recordWhere(ref)))
      .for("update")
      .limit(1);
    if (!file) throw new HTTPException(404, { message: RECORD_FILE_NOT_FOUND });
    const [current] = await tx
      .select()
      .from(itemFileMetaTable)
      .where(eq(itemFileMetaTable.fileId, fileId))
      .limit(1);
    const before = {
      role: current?.role ?? "other",
      revisionLabel: current?.revisionLabel ?? null,
      released: current?.released ?? false,
      readRoles: current?.readRoles ?? [],
      writeRoles: current?.writeRoles ?? [],
    };
    const otherChanges = (
      ["role", "revisionLabel", "readRoles", "writeRoles"] as const
    ).some((field) => patch[field] !== undefined);
    if (before.released && patch.released !== false && otherChanges) {
      throw new HTTPException(409, { message: RELEASED_FILE_MESSAGE });
    }
    const clean = (list: string[] | undefined) =>
      list === undefined
        ? undefined
        : [...new Set(list.map((value) => value.trim()).filter(Boolean))];
    const after = {
      role: patch.role ?? before.role,
      revisionLabel:
        patch.revisionLabel === undefined
          ? before.revisionLabel
          : patch.revisionLabel?.trim() || null,
      released: patch.released ?? before.released,
      readRoles: clean(patch.readRoles) ?? before.readRoles,
      writeRoles: clean(patch.writeRoles) ?? before.writeRoles,
    };
    const releasing = !before.released && after.released;
    await tx
      .insert(itemFileMetaTable)
      .values({
        fileId,
        workspaceId: ref.workspaceId,
        ...after,
        releasedAt: after.released ? new Date() : null,
        releasedBy: after.released ? actorId : null,
        updatedBy: actorId,
      })
      .onConflictDoUpdate({
        target: itemFileMetaTable.fileId,
        set: {
          ...after,
          ...(releasing
            ? { releasedAt: new Date(), releasedBy: actorId }
            : after.released
              ? {}
              : { releasedAt: null, releasedBy: null }),
          updatedBy: actorId,
        },
      });
    const changes: Record<string, unknown> = {};
    for (const field of Object.keys(after) as (keyof typeof after)[]) {
      if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) {
        changes[field] = { from: before[field], to: after[field] };
      }
    }
    if (Object.keys(changes).length > 0) {
      await recordEvent(tx, {
        ...ref,
        action: "file_updated",
        actorId,
        changes: { fileId: file.id, fileName: file.fileName, ...changes },
      });
    }
    return changes;
  });
}

/**
 * Inside a record's delete transaction (record-link's removeRecordData):
 * the record's files, field values, tags and comments go; the files' bytes
 * are queued for the upload sweep, which deletes keys no row references.
 */
export async function removeRecordFileData(
  tx: Pick<Transaction, "select" | "insert" | "delete">,
  workspaceId: string,
  recordType: string,
  recordIds: readonly string[],
) {
  if (recordIds.length === 0) return;
  const ids = [...recordIds];
  const where = and(
    eq(recordAttachmentTable.workspaceId, workspaceId),
    eq(recordAttachmentTable.recordType, recordType),
    inArray(recordAttachmentTable.recordId, ids),
  );
  const files = await tx
    .select({
      id: recordAttachmentTable.id,
      objectKey: recordAttachmentTable.objectKey,
    })
    .from(recordAttachmentTable)
    .where(where);
  if (files.length > 0) {
    const modelKeys = await modelObjectKeys(tx, {
      fileIds: files.map((file) => file.id),
    });
    await tx
      .insert(storageUploadTable)
      .values(
        [...files.map((file) => file.objectKey), ...modelKeys].map(
          (objectKey) => ({ objectKey }),
        ),
      )
      .onConflictDoNothing();
    await tx.delete(recordAttachmentTable).where(where);
    cancelModels(files.map((file) => file.id));
  }
  // Fields, tags and comments of the records (record-field, record-comment).
  for (const table of [
    recordFieldValueTable,
    recordTagTable,
    recordCommentTable,
  ] as const) {
    await tx
      .delete(table)
      .where(
        and(
          eq(table.workspaceId, workspaceId),
          eq(table.recordType, recordType),
          inArray(table.recordId, ids),
        ),
      );
  }
}

/** The newest thumbnail file of each record, for lists without their own. */
export async function latestThumbnails(
  workspaceId: string,
  recordType: string,
  recordIds: readonly string[],
): Promise<Map<string, string>> {
  if (recordIds.length === 0) return new Map();
  const rows = await db
    .select({
      id: recordAttachmentTable.id,
      recordId: recordAttachmentTable.recordId,
    })
    .from(recordAttachmentTable)
    .where(
      and(
        eq(recordAttachmentTable.workspaceId, workspaceId),
        eq(recordAttachmentTable.recordType, recordType),
        inArray(recordAttachmentTable.recordId, [...recordIds]),
        eq(recordAttachmentTable.kind, "thumbnail"),
      ),
    )
    .orderBy(asc(recordAttachmentTable.createdAt));
  const out = new Map<string, string>();
  for (const row of rows) out.set(row.recordId, row.id);
  return out;
}

export type { Writer as RecordFileWriter };
