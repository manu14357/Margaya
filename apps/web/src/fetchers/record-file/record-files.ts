import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";
import { putFile } from "@/lib/put-file";

// Files on app records (items first): list, the three upload steps, file
// metadata, delete and the workspace file library. The API checks the
// record type's permissions, its app switch, the record's own edit rule
// and each file's restriction roles.

// Read on use, so modules that mock @margaya/libs can still import this file.
const workspace = () => client.workspace[":workspaceId"];
const files = () => workspace().records[":recordType"][":recordId"].files;

export type RecordFileRef = {
  workspaceId: string;
  recordType: string;
  recordId: string;
};

export type RecordFileList = InferResponseType<
  ReturnType<typeof files>["$get"],
  200
>;
export type RecordFile = RecordFileList["files"][number];
/** What the server made of a 3D or CAD file. */
export type RecordFileModel = NonNullable<RecordFile["model"]>;
export type RecordFileKind = RecordFile["kind"];
export type RecordFileRole = RecordFile["role"];
export type UpdateRecordFileInput = InferRequestType<
  ReturnType<typeof files>[":fileId"]["$patch"]
>["json"];
export type FileLibraryPage = InferResponseType<
  ReturnType<typeof workspace>["files"]["$get"],
  200
>;
export type FileLibraryEntry = FileLibraryPage["entries"][number];
export type FileLibraryFilters = {
  q?: string;
  recordType?: string;
  type?: "model" | "drawing" | "pdf" | "image" | "document" | "other";
};

async function ok(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function listRecordFiles(ref: RecordFileRef) {
  const response = await files().$get({ param: ref });
  await ok(response);
  return (await response.json()) as RecordFileList;
}

type NewRecordFile = {
  fileName: string;
  contentType: string;
  size: number;
  kind: "file" | "thumbnail";
};

/** Step 1 of 3: where the bytes go, as a presigned PUT. */
export async function startRecordFileUpload(
  ref: RecordFileRef,
  json: NewRecordFile,
) {
  const response = await files().upload.$post({ param: ref, json });
  await ok(response);
  return response.json();
}

/** Step 3 of 3: records the stored bytes; the same key, the same file. */
export async function finalizeRecordFile(
  ref: RecordFileRef,
  json: NewRecordFile & { key: string },
): Promise<RecordFile> {
  const response = await files().$post({ param: ref, json });
  await ok(response);
  return (await response.json()) as RecordFile;
}

/**
 * Adds one file to the record: a presigned PUT from the API, the bytes to
 * storage, then finalize. Returns the recorded file.
 */
export async function uploadRecordFile(
  ref: RecordFileRef,
  file: Blob & { name?: string },
  options: {
    kind?: "file" | "thumbnail";
    signal?: AbortSignal;
    name?: string;
    /** Bytes sent so far; falls back to 0 when a broken send starts over. */
    onProgress?: (sent: number) => void;
  } = {},
): Promise<RecordFile> {
  const fileName = options.name || file.name || "file";
  const contentType = file.type || "application/octet-stream";
  const kind = options.kind ?? "file";
  const about = { fileName, contentType, size: file.size, kind };
  const upload = await startRecordFileUpload(ref, about);
  // Presigned storage URL, not an API route: the client would add JSON headers.
  await putFile(upload.uploadUrl, upload.headers, file, {
    signal: options.signal,
    onProgress: options.onProgress,
  });
  return finalizeRecordFile(ref, { ...about, key: upload.key });
}

export async function updateRecordFile(
  ref: RecordFileRef,
  fileId: string,
  json: UpdateRecordFileInput,
) {
  const response = await files()[":fileId"].$patch({
    param: { ...ref, fileId },
    json,
  });
  await ok(response);
  return (await response.json()) as RecordFile;
}

/** Makes the file's web model again; what it has stays until then. */
export async function convertRecordFileModel(
  ref: RecordFileRef,
  fileId: string,
) {
  const response = await files()[":fileId"].model.$post({
    param: { ...ref, fileId },
  });
  await ok(response);
  return (await response.json()) as RecordFile;
}

export async function deleteRecordFile(ref: RecordFileRef, fileId: string) {
  const response = await files()[":fileId"].$delete({
    param: { ...ref, fileId },
  });
  await ok(response);
  return response.json();
}

export async function listFileLibrary(
  workspaceId: string,
  filters: FileLibraryFilters,
  cursor?: string,
) {
  const response = await workspace().files.$get({
    param: { workspaceId },
    query: {
      ...(filters.q ? { q: filters.q } : {}),
      ...(filters.recordType ? { recordType: filters.recordType } : {}),
      ...(filters.type ? { type: filters.type } : {}),
      ...(cursor ? { cursor } : {}),
    },
  });
  await ok(response);
  return (await response.json()) as FileLibraryPage;
}
