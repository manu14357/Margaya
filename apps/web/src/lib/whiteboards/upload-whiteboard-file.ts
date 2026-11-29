import {
  createWhiteboardAssetUpload,
  finalizeWhiteboardAsset,
} from "@/fetchers/whiteboard/whiteboard-assets";

// A file for a file card: the same upload as board images (ask for a URL,
// PUT the bytes, finalize), with any media type. The server keeps files as
// downloads, so nothing here needs to trust the file.

const MEDIA_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;

/** The declared type, or a generic one when the browser has none. */
export function fileMediaType(file: { type: string }): string {
  const type = file.type.split(";")[0]?.trim() ?? "";
  return MEDIA_TYPE.test(type) && type.length <= 255
    ? type.toLowerCase()
    : "application/octet-stream";
}

export async function uploadWhiteboardFile(
  whiteboardId: string,
  file: File,
  { fetchImpl = fetch }: { fetchImpl?: typeof fetch } = {},
): Promise<{ assetId: string; mimeType: string; size: number }> {
  if (file.size <= 0) throw new Error("The file is empty.");
  const contentType = fileMediaType(file);
  const { assetId, upload } = await createWhiteboardAssetUpload(whiteboardId, {
    kind: "file",
    filename: (file.name || "file").slice(0, 255),
    contentType,
    size: file.size,
  });
  // A presigned storage URL, as for board images: not a typed client route.
  const response = await fetchImpl(upload.uploadUrl, {
    method: "PUT",
    headers: upload.headers,
    body: file,
  });
  if (!response.ok) throw new Error("Failed to upload the file to storage.");
  const asset = await finalizeWhiteboardAsset(whiteboardId, assetId, {
    kind: "file",
    contentType,
    size: file.size,
  });
  return { assetId, mimeType: asset.mimeType, size: asset.size };
}
