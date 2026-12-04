import { HTTPException } from "hono/http-exception";
import db from "../database";
import { assetTable } from "../database/schema";
import {
  buildStorageObjectKey,
  deleteS3Object,
  isImageContentType,
  maxUploadBytes,
  putPrivateObject,
  storageDriver,
} from "../storage/s3";
import { recordPendingUpload } from "../storage/upload-sweep";
import { sanitizeAttachmentFilename } from "../task-attachment/filename";
import { ATTACHMENT_SURFACE } from "../task-attachment/queries";

// Photos and PDFs sent with a public request form. Nobody is signed in, so
// the limits are strict: a few files, each capped, typed by their first
// bytes (never by name or the browser's claim), stored only on the request
// being created and never listed publicly.

export const MAX_FORM_FILES = 5;
const MAX_FORM_FILE_BYTES = 10 * 1024 * 1024;
/** The whole multipart body; below the bundled proxy's 25 MB cap. */
export const MAX_FORM_UPLOAD_BODY_BYTES = 24 * 1024 * 1024;

/** The largest file a form accepts: 10 MB, or the server's lower limit. */
export function formFileLimitBytes() {
  return Math.min(MAX_FORM_FILE_BYTES, maxUploadBytes());
}

/** Whether this server can store form files at all. */
export function formFilesAvailable() {
  return storageDriver() !== "none";
}

export type SniffedType = { mime: string; extension: string };

function startsWith(bytes: Uint8Array, signature: number[], offset = 0) {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

function ascii(bytes: Uint8Array, from: number, to: number) {
  return String.fromCharCode(...bytes.subarray(from, to));
}

const HEIF_BRANDS: Record<string, SniffedType> = {
  heic: { mime: "image/heic", extension: "heic" },
  heix: { mime: "image/heic", extension: "heic" },
  hevc: { mime: "image/heic", extension: "heic" },
  heim: { mime: "image/heic", extension: "heic" },
  heis: { mime: "image/heic", extension: "heic" },
  mif1: { mime: "image/heif", extension: "heif" },
  msf1: { mime: "image/heif", extension: "heif" },
  avif: { mime: "image/avif", extension: "avif" },
  avis: { mime: "image/avif", extension: "avif" },
};

/**
 * The file's type from its first bytes: JPEG, PNG, GIF, WebP, HEIC/HEIF,
 * AVIF or PDF. Anything else, an SVG or HTML page included, is null.
 */
export function sniffFormFileType(bytes: Uint8Array): SniffedType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return { mime: "image/jpeg", extension: "jpg" };
  }
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { mime: "image/png", extension: "png" };
  }
  if (bytes.length >= 6) {
    const gif = ascii(bytes, 0, 6);
    if (gif === "GIF87a" || gif === "GIF89a") {
      return { mime: "image/gif", extension: "gif" };
    }
  }
  if (
    bytes.length >= 12 &&
    ascii(bytes, 0, 4) === "RIFF" &&
    ascii(bytes, 8, 12) === "WEBP"
  ) {
    return { mime: "image/webp", extension: "webp" };
  }
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === "ftyp") {
    const brand = HEIF_BRANDS[ascii(bytes, 8, 12)];
    if (brand) return brand;
  }
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return { mime: "application/pdf", extension: "pdf" };
  }
  return null;
}

export type CheckedFormFile = {
  filename: string;
  mime: string;
  bytes: Uint8Array;
};

/** The stored name: the reporter's name with the extension of the real type. */
function storedName(original: string, type: SniffedType) {
  const base = sanitizeAttachmentFilename(original).replace(/\.[^.]*$/, "");
  return sanitizeAttachmentFilename(`${base || "photo"}.${type.extension}`);
}

/** Checks count, size and type of every file before anything is stored. */
export async function checkFormFiles(
  files: File[],
): Promise<CheckedFormFile[]> {
  if (files.length > MAX_FORM_FILES) {
    throw new HTTPException(400, {
      message: `Send at most ${MAX_FORM_FILES} files`,
    });
  }
  const limit = formFileLimitBytes();
  const checked: CheckedFormFile[] = [];
  for (const file of files) {
    if (file.size === 0) {
      throw new HTTPException(400, { message: "A file is empty" });
    }
    if (file.size > limit) {
      throw new HTTPException(413, {
        message: `Each file can be at most ${Math.floor(limit / (1024 * 1024))} MB`,
      });
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = sniffFormFileType(bytes);
    if (!type) {
      throw new HTTPException(400, {
        message: "Only photos (JPEG, PNG, GIF, WebP, HEIC, AVIF) and PDFs",
      });
    }
    checked.push({
      filename: storedName(file.name || "photo", type),
      mime: type.mime,
      bytes,
    });
  }
  return checked;
}

/**
 * Stores checked files as attachments of the new request's task. A file that
 * fails to store is skipped (the request itself is kept); its key stays in
 * the abandoned-upload sweep. Returns how many were saved.
 */
export async function storeFormFiles({
  workspaceId,
  projectId,
  taskId,
  files,
}: {
  workspaceId: string;
  projectId: string;
  taskId: string;
  files: CheckedFormFile[];
}): Promise<number> {
  let saved = 0;
  for (const file of files) {
    const key = buildStorageObjectKey({
      workspaceId,
      projectId,
      taskId,
      surface: ATTACHMENT_SURFACE,
      filename: file.filename,
      contentType: file.mime,
    });
    // Recorded first: a crash between the write and the row leaves bytes
    // the sweep deletes a day later.
    await recordPendingUpload(key);
    try {
      await putPrivateObject(key, file.bytes, file.mime);
      await db.insert(assetTable).values({
        workspaceId,
        projectId,
        taskId,
        objectKey: key,
        filename: file.filename,
        mimeType: file.mime,
        size: file.bytes.byteLength,
        kind: isImageContentType(file.mime) ? "image" : "attachment",
        surface: ATTACHMENT_SURFACE,
        createdBy: null,
      });
      saved += 1;
    } catch (error) {
      console.error("Couldn't store a request form file", {
        error: error instanceof Error ? error.name : "unknown",
      });
      await deleteS3Object(key).catch(() => {});
    }
  }
  return saved;
}
