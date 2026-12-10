import { detectFileType } from "@margaya/file-preview";
import type { RecordFile } from "@/fetchers/record-file/record-files";
import { type PreviewFile, resolveFileUrl } from "@/lib/file-preview";

const PICTURE = /^image\/(png|jpe?g|webp|gif|bmp)$/i;

export function isPictureFile(file: Pick<RecordFile, "mimeType">) {
  return PICTURE.test(file.mimeType);
}

/** Whether the viewer shows the file as a 3D model. */
export function isModelFile(file: { name: string; mimeType?: string }) {
  return detectFileType(file).kind === "model3d";
}

/** A record file for the preview; null when its address isn't usable. */
export function recordPreviewFile(file: RecordFile): PreviewFile | null {
  const url = resolveFileUrl(file.url);
  if (!url) return null;
  const webModelUrl = file.model?.webUrl && resolveFileUrl(file.model.webUrl);
  return {
    url,
    name: file.fileName,
    mimeType: file.mimeType,
    size: file.size,
    ...(webModelUrl ? { webModelUrl } : {}),
    ...(isPictureFile(file) ? { kind: "image" as const } : {}),
  };
}
