import { packZip, type ZipInput } from "./zip";

// What the page import dialog accepts, checked before anything is sent. The
// server enforces the same limits.

export const MAX_PAGE_IMPORT_BYTES = 25 * 1024 * 1024;
export const MAX_PAGE_IMPORT_FILES = 2000;

const PAGE_FILE = /\.(md|markdown|html|htm)$/i;

export type PageImportProblem = "noPages" | "tooLarge" | "tooMany";

export type PageImportUpload =
  | { ok: true; file: Blob; fileName: string }
  | { ok: false; problem: PageImportProblem };

function isZip(file: File) {
  return /\.zip$/i.test(file.name);
}

/** The path a picked file keeps: its folder path when a folder was picked. */
function pathOf(file: File) {
  return file.webkitRelativePath || file.name;
}

/**
 * Turns the picked files into the one zip the import takes: a single .zip
 * as it is, anything else packed together with its folder paths.
 */
export async function preparePageImport(
  files: readonly File[],
): Promise<PageImportUpload> {
  const [only] = files;
  if (files.length === 1 && only && isZip(only)) {
    if (only.size > MAX_PAGE_IMPORT_BYTES) {
      return { ok: false, problem: "tooLarge" };
    }
    return { ok: true, file: only, fileName: only.name };
  }
  const loose = files.filter((file) => !isZip(file));
  if (!loose.some((file) => PAGE_FILE.test(file.name))) {
    return { ok: false, problem: "noPages" };
  }
  if (loose.length > MAX_PAGE_IMPORT_FILES) {
    return { ok: false, problem: "tooMany" };
  }
  // Each file adds about 76 bytes and its name twice.
  const total = loose.reduce(
    (sum, file) => sum + file.size + 76 + pathOf(file).length * 8,
    22,
  );
  if (total > MAX_PAGE_IMPORT_BYTES) return { ok: false, problem: "tooLarge" };

  const inputs: ZipInput[] = loose.map((file) => ({
    path: pathOf(file),
    file,
  }));
  const first = pathOf(loose[0] as File);
  const folder = first.includes("/") ? first.split("/")[0] : "";
  const pages = loose.filter((file) => PAGE_FILE.test(file.name));
  const fileName =
    folder ||
    (pages.length === 1 ? (pages[0] as File).name : `${pages.length} files`);
  return { ok: true, file: await packZip(inputs), fileName };
}
