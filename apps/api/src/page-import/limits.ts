import { PAGE_LIMITS } from "../page/types";

// Bounds of one page import. The archive itself is capped by the upload
// (and by the bundled proxy at 25 MB); these keep what it expands to, and
// the work one run does, within reason.

const MIB = 1024 * 1024;

export const PAGE_IMPORT_LIMITS = {
  /** The uploaded archive. */
  archiveBytes: 25 * MIB,
  /** Files in the archive, of any kind. */
  entries: 2000,
  /** What every entry expands to, together. */
  expandedBytes: 200 * MIB,
  /** One entry; pictures and files are further capped by the upload limit. */
  entryBytes: 25 * MIB,
  /** Pages created by one import. */
  pages: 1000,
  /** A Markdown file, like the editor's own limit. */
  markdownBytes: PAGE_LIMITS.markdownBytes,
  /** An HTML file: markup makes it larger than the text it carries. */
  htmlBytes: 2 * MIB,
} as const;
