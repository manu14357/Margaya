import { getApiUrl } from "@/fetchers/get-api-url";
import {
  type RecordFile,
  type RecordFileRef,
  uploadRecordFile,
} from "@/fetchers/record-file/record-files";

// Record pictures. A thumbnail is a record file of kind "thumbnail": a 300 px
// PNG of the record's 3D model from the side on screen, or scaled down from a picture. The record keeps which file it shows (the
// item's thumbnailFileId), so setting one is: upload, then save its id.

export const THUMBNAIL_SIZE = 300;

/** Where a record file's bytes are served (needs the session). */
export function recordFileUrl(workspaceId: string, fileId: string): string {
  return getApiUrl(`/workspace/${workspaceId}/record-files/${fileId}`);
}

/**
 * Where a record's picture is served: the thumbnail somebody chose, or the
 * picture the server drew of its 3D model.
 */
export function recordPictureUrl(
  workspaceId: string,
  picture: { fileId: string; source: "thumbnail" | "model" },
): string {
  const url = recordFileUrl(workspaceId, picture.fileId);
  return picture.source === "model" ? `${url}/poster` : url;
}

/**
 * Uploads `image` as the record's thumbnail file and returns the file; the
 * caller stores its id on the record (for items, PATCH thumbnailFileId).
 */
export async function setRecordThumbnail(
  ref: RecordFileRef,
  image: Blob,
): Promise<RecordFile> {
  const type = image.type || "image/png";
  const extension =
    type === "image/jpeg" ? "jpg" : type === "image/webp" ? "webp" : "png";
  return uploadRecordFile(ref, image, {
    kind: "thumbnail",
    name: `thumbnail.${extension}`,
  });
}

/** The size a picture is drawn at to fit a square of `max` pixels. */
export function fitWithin(
  width: number,
  height: number,
  max: number = THUMBNAIL_SIZE,
): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: max, height: max };
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** A picture scaled down to fit 300 px, as a PNG (aspect kept). */
export async function pictureToThumbnail(picture: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(picture);
  try {
    const size = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No 2D canvas");
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("No image"))),
        "image/png",
      ),
    );
  } finally {
    bitmap.close();
  }
}
