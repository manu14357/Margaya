import { detectFileType, type PreviewSource } from "@margaya/file-preview";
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

/** A record's 3D models, the newest first. */
export function modelFilesOf(files: readonly RecordFile[] = []): RecordFile[] {
  return files
    .filter(
      (file) =>
        file.kind === "file" &&
        isModelFile({ name: file.fileName, mimeType: file.mimeType }),
    )
    .sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
}

/** The picked one; until somebody picks, the newest that converted. */
export function shownModelFile(
  models: readonly RecordFile[],
  picked: string | null = null,
): RecordFile | undefined {
  return (
    models.find((file) => file.id === picked) ??
    models.find((file) => file.model?.status !== "failed") ??
    models[0]
  );
}

/** A record file for the preview; null when its address isn't usable. */
export function recordPreviewFile(file: RecordFile): PreviewFile | null {
  const url = resolveFileUrl(file.url);
  if (!url) return null;
  const webModelUrl = file.model?.webUrl && resolveFileUrl(file.model.webUrl);
  const posterUrl =
    file.model?.posterUrl && resolveFileUrl(file.model.posterUrl);
  return {
    url,
    name: file.fileName,
    mimeType: file.mimeType,
    size: file.size,
    ...(webModelUrl ? { webModelUrl } : {}),
    ...(posterUrl ? { posterUrl } : {}),
    ...(isPictureFile(file) ? { kind: "image" as const } : {}),
  };
}

/** The file as the 3D viewers take it, with its converted model. */
export function modelViewerSource(preview: PreviewFile): PreviewSource {
  return {
    name: preview.name,
    mimeType: preview.mimeType,
    size: preview.size,
    url: preview.url,
    credentials: "include",
    ...(preview.webModelUrl ? { webModel: { url: preview.webModelUrl } } : {}),
  };
}
