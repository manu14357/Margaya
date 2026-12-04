// Photos on the public request form. The API checks every file by its
// content; these checks only spare the reporter a failed send.

const ACCEPTED_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/heic",
  "image/heif",
  "image/avif",
  "application/pdf",
]);
const ACCEPTED_EXTENSIONS = /\.(jpe?g|png|gif|webp|heic|heif|avif|pdf)$/i;

export const REQUEST_FORM_ACCEPT =
  "image/jpeg,image/png,image/gif,image/webp,image/heic,image/heif,image/avif,application/pdf";

export type FileProblem =
  | { kind: "tooMany"; count: number }
  | { kind: "tooLarge"; name: string }
  | { kind: "type"; name: string };

/** Whether a picked file looks like a photo or PDF (type or extension). */
export function isAcceptedFormFile(file: { name: string; type: string }) {
  return (
    ACCEPTED_TYPES.has(file.type.toLowerCase()) ||
    (file.type === "" && ACCEPTED_EXTENSIONS.test(file.name))
  );
}

/** The files to keep after a pick, and the first problem with the rest. */
export function addPickedFiles<
  T extends { name: string; type: string; size: number },
>(
  current: readonly T[],
  picked: readonly T[],
  { maxFiles, maxBytes }: { maxFiles: number; maxBytes: number },
): { files: T[]; problem: FileProblem | null } {
  const files = [...current];
  let problem: FileProblem | null = null;
  for (const file of picked) {
    if (!isAcceptedFormFile(file)) {
      problem ??= { kind: "type", name: file.name };
      continue;
    }
    if (file.size > maxBytes) {
      problem ??= { kind: "tooLarge", name: file.name };
      continue;
    }
    if (files.length >= maxFiles) {
      problem ??= { kind: "tooMany", count: maxFiles };
      continue;
    }
    files.push(file);
  }
  return { files, problem };
}

const MAX_EDGE = 2560;

/**
 * A JPEG photo redrawn without its metadata (camera location included) and
 * at most 2560 px on its longest side, so phone photos stay small. Other
 * files, and anything the browser can't decode, go as they are.
 */
export async function prepareFormFile(
  file: File,
  maxBytes: number,
): Promise<File> {
  if (
    file.type.toLowerCase() !== "image/jpeg" ||
    typeof createImageBitmap !== "function"
  ) {
    return file;
  }
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85),
    );
    if (!blob || blob.size > maxBytes) return file;
    const name = file.name.replace(/\.[^.]*$/, "") || "photo";
    return new File([blob], `${name}.jpg`, { type: "image/jpeg" });
  } catch {
    return file;
  }
}
