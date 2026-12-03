import { createId } from "@paralleldrive/cuid2";
import { ImportFailure } from "../import-run/failure";
import { PAGE_LIMITS } from "../page/types";
import type { LinkTarget } from "./document";
import { PAGE_IMPORT_LIMITS } from "./limits";
import type { ZipEntry } from "./zip";

// From the files of an archive to the pages an import creates: which files
// are pages, how folders nest them, and what a link written in one file
// points at. Pure: nothing here reads a file or touches the database.

export type PageFormat = "markdown" | "html";

export type PlannedPage = {
  /** The new page's id, known up front so links can point at it. */
  id: string;
  /** Path in the archive: the file, or the folder (with a trailing slash). */
  ref: string;
  /** Null for a folder that has sub-pages but no file of its own. */
  entry: ZipEntry | null;
  format: PageFormat | null;
  /** From the file or folder name; a title inside the file replaces it. */
  title: string;
  parentId: string | null;
  /** 1 for a top-level page. */
  depth: number;
};

export type PagePlan = {
  /** As an outline: each page, then its sub-pages; siblings in name order. */
  pages: PlannedPage[];
  /** Every other usable file, by archive path. */
  files: Map<string, ZipEntry>;
  /** Pages that sat deeper than the limit and were moved up. */
  flattened: number;
  /** A link as written in `fromRef` to what it points at. */
  resolver(fromRef: string): (href: string) => LinkTarget;
  setTitle(page: PlannedPage, title: string): void;
};

const PAGE_EXTENSIONS: Record<string, PageFormat> = {
  md: "markdown",
  markdown: "markdown",
  html: "html",
  htm: "html",
};
const INDEX_NAMES = new Set(["index", "readme"]);
const EXTERNAL_SCHEMES = new Set(["http:", "https:", "mailto:", "tel:"]);
const collator = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
});

function isNoise(path: string) {
  return path
    .split("/")
    .some(
      (segment) =>
        segment.startsWith(".") ||
        segment === "__MACOSX" ||
        segment.toLowerCase() === "thumbs.db",
    );
}

function extensionOf(name: string) {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

function baseName(name: string) {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

/**
 * A readable title from a file or folder name. Exports often end names with
 * a generated id (32 hex characters or a UUID); that part is dropped.
 */
export function titleFromName(name: string): string {
  let title = name;
  try {
    title = decodeURIComponent(name);
  } catch {
    // Not percent-encoded: keep the name as it is.
  }
  title = title
    .replace(
      /[ _-]+(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
      "",
    )
    .replace(/\s+/g, " ")
    .trim();
  return (title || name).slice(0, PAGE_LIMITS.titleLength);
}

/** Folder and file names compare without case and without a trailing id. */
function nameKey(name: string) {
  return titleFromName(name).toLowerCase();
}

type Folder = {
  path: string;
  name: string;
  pages: ZipEntry[];
  folders: Map<string, Folder>;
};

function hasPages(folder: Folder): boolean {
  if (folder.pages.length > 0) return true;
  for (const child of folder.folders.values()) {
    if (hasPages(child)) return true;
  }
  return false;
}

/** Builds the page tree. Throws `ImportFailure` when there is nothing to do. */
export function planPages(entries: readonly ZipEntry[]): PagePlan {
  const usable = entries.filter((entry) => !isNoise(entry.path));
  const root: Folder = { path: "", name: "", pages: [], folders: new Map() };
  const files = new Map<string, ZipEntry>();

  for (const entry of usable) {
    const segments = entry.path.split("/");
    const fileName = segments.pop() ?? "";
    if (!PAGE_EXTENSIONS[extensionOf(fileName)]) {
      files.set(entry.path, entry);
      continue;
    }
    let folder = root;
    for (const segment of segments) {
      let child = folder.folders.get(segment);
      if (!child) {
        child = {
          path: folder.path ? `${folder.path}/${segment}` : segment,
          name: segment,
          pages: [],
          folders: new Map(),
        };
        folder.folders.set(segment, child);
      }
      folder = child;
    }
    folder.pages.push(entry);
  }

  // A single wrapping folder (how most archives are zipped) is not a page.
  let top = root;
  while (top.pages.length === 0 && top.folders.size === 1) {
    const [only] = top.folders.values();
    if (!only) break;
    top = only;
  }

  const pages: PlannedPage[] = [];
  const byPath = new Map<string, PlannedPage>();
  let flattened = 0;

  const addPage = (
    ref: string,
    entry: ZipEntry | null,
    title: string,
    parent: PlannedPage | null,
  ): PlannedPage => {
    if (pages.length >= PAGE_IMPORT_LIMITS.pages) {
      throw new ImportFailure(
        `The archive has more than ${PAGE_IMPORT_LIMITS.pages.toLocaleString("en-US")} pages. Split the export into smaller archives.`,
      );
    }
    // Pages nest up to the editor's limit; deeper ones stay at the last level.
    let placedUnder = parent;
    while (placedUnder && placedUnder.depth >= PAGE_LIMITS.depth) {
      placedUnder =
        pages.find((page) => page.id === placedUnder?.parentId) ?? null;
    }
    if (placedUnder !== parent) flattened += 1;
    const page: PlannedPage = {
      id: createId(),
      ref,
      entry,
      format: entry ? (PAGE_EXTENSIONS[extensionOf(entry.path)] ?? null) : null,
      title,
      parentId: placedUnder?.id ?? null,
      depth: (placedUnder?.depth ?? 0) + 1,
    };
    pages.push(page);
    if (entry) byPath.set(entry.path, page);
    return page;
  };

  const visit = (folder: Folder, owner: PlannedPage | null) => {
    const fileName = (entry: ZipEntry) => entry.path.split("/").pop() ?? "";
    const folders = [...folder.folders.values()].filter(hasPages);
    const folderByKey = new Map<string, Folder>();
    for (const child of folders) {
      const key = nameKey(child.name);
      if (!folderByKey.has(key)) folderByKey.set(key, child);
    }
    // A folder's sub-pages belong to the file named like it, beside it.
    const items: Array<{
      name: string;
      entry: ZipEntry | null;
      folder: Folder | null;
    }> = [];
    const claimed = new Set<Folder>();
    for (const entry of folder.pages) {
      const name = baseName(fileName(entry));
      const match = folderByKey.get(nameKey(name));
      const own = match && !claimed.has(match) ? match : null;
      if (own) claimed.add(own);
      items.push({ name, entry, folder: own });
    }
    for (const child of folders) {
      if (!claimed.has(child)) {
        items.push({ name: child.name, entry: null, folder: child });
      }
    }
    items.sort((a, b) => collator.compare(a.name, b.name));

    for (const item of items) {
      let page: PlannedPage;
      if (item.entry) {
        page = addPage(
          item.entry.path,
          item.entry,
          titleFromName(item.name),
          owner,
        );
      } else {
        // A folder without a file beside it: its own index file is the
        // page, else a page that only holds the folder.
        const child = item.folder as Folder;
        const index = child.pages.find((entry) =>
          INDEX_NAMES.has(baseName(fileName(entry)).toLowerCase()),
        );
        if (index) {
          child.pages = child.pages.filter((entry) => entry !== index);
          page = addPage(index.path, index, titleFromName(child.name), owner);
        } else {
          page = addPage(
            `${child.path}/`,
            null,
            titleFromName(child.name),
            owner,
          );
        }
      }
      if (item.folder) visit(item.folder, page);
    }
  };
  visit(top, null);

  if (pages.length === 0) {
    throw new ImportFailure(
      "The archive has no Markdown or HTML files to import",
    );
  }

  const lowerPaths = new Map<string, PlannedPage>();
  for (const [path, page] of byPath) {
    if (!lowerPaths.has(path.toLowerCase()))
      lowerPaths.set(path.toLowerCase(), page);
  }
  const findPage = (path: string): PlannedPage | null => {
    const exact = byPath.get(path) ?? lowerPaths.get(path.toLowerCase());
    if (exact) return exact;
    // Links written without the file extension.
    for (const extension of Object.keys(PAGE_EXTENSIONS)) {
      const page = lowerPaths.get(`${path}.${extension}`.toLowerCase());
      if (page) return page;
    }
    return null;
  };

  const resolver = (fromRef: string) => {
    const from = fromRef.split("/").slice(0, -1);
    return (rawHref: string): LinkTarget => {
      const href = rawHref.trim();
      if (!href) return { kind: "missing" };
      if (href.startsWith("#")) return { kind: "anchor" };
      if (href.startsWith("//")) return externalTarget(`https:${href}`);
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) return externalTarget(href);

      let path = href.split("#")[0]?.split("?")[0] ?? "";
      try {
        path = decodeURIComponent(path);
      } catch {
        // Not percent-encoded: use it as written.
      }
      path = path.replace(/\\/g, "/").normalize("NFC");
      const segments = path.startsWith("/") ? [] : [...from];
      for (const segment of path.split("/")) {
        if (segment === "" || segment === ".") continue;
        if (segment === "..") {
          // Above the archive's top: nothing of this import is there.
          if (segments.length === 0) return { kind: "missing" };
          segments.pop();
        } else {
          segments.push(segment);
        }
      }
      const resolved = segments.join("/");
      if (!resolved) return { kind: "missing" };
      const page = findPage(resolved);
      if (page) return { kind: "page", pageId: page.id, title: page.title };
      return files.has(resolved)
        ? { kind: "file", path: resolved }
        : { kind: "missing" };
    };
  };

  return {
    pages,
    files,
    flattened,
    resolver,
    setTitle(page, title) {
      page.title = title.slice(0, PAGE_LIMITS.titleLength);
    },
  };
}

function externalTarget(href: string): LinkTarget {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return { kind: "unsafe" };
  }
  if (!EXTERNAL_SCHEMES.has(url.protocol)) return { kind: "unsafe" };
  return { kind: "external", href };
}
