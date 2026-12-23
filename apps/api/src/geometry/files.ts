import { and, eq, inArray, isNotNull } from "drizzle-orm";
import db from "../database";
import { geometryModelTable } from "../database/schema";
import { deleteS3Keys } from "../storage/cleanup-assets";
import { recordPendingUpload } from "../storage/upload-sweep";

// The stored files of a geometry_model row: fixed names in one folder of its
// own, below the source file's folder, a level uploads can't name. Rows of
// two revisions with the same file share a folder, so the rows are the
// reference count.

/** Stored gzipped, except the picture. */
export const GEOMETRY_FILES = {
  web: "model.glb.gz",
  poster: "thumbnail.png",
  tree: "tree.json.gz",
  pmi: "pmi.json.gz",
} as const;
export type GeometryFile = keyof typeof GEOMETRY_FILES;

export type GeometryFiles = {
  folderKey: string | null;
  webBytes: number | null;
  posterBytes: number | null;
  treeBytes: number | null;
  pmiBytes: number | null;
};

const SIZE_OF = {
  web: "webBytes",
  poster: "posterBytes",
  tree: "treeBytes",
  pmi: "pmiBytes",
} as const satisfies Record<GeometryFile, keyof GeometryFiles>;

export const geometryFileColumns = {
  folderKey: geometryModelTable.folderKey,
  webBytes: geometryModelTable.webBytes,
  posterBytes: geometryModelTable.posterBytes,
  treeBytes: geometryModelTable.treeBytes,
  pmiBytes: geometryModelTable.pmiBytes,
};

/** All a file's own answer needs of the row. */
export const geometryColumns = {
  id: geometryModelTable.id,
  status: geometryModelTable.status,
  reason: geometryModelTable.reason,
  finishedAt: geometryModelTable.finishedAt,
  summary: geometryModelTable.summary,
  ...geometryFileColumns,
};

export function geometryFolderKey(sourceKey: string, name: string): string {
  return `${sourceKey.slice(0, sourceKey.lastIndexOf("/"))}/geometry/${name}`;
}

/** Where one of the row's files is stored, or null when it has none. */
export function geometryKey(
  row: GeometryFiles,
  file: GeometryFile,
): string | null {
  return row.folderKey && row[SIZE_OF[file]] !== null
    ? `${row.folderKey}/${GEOMETRY_FILES[file]}`
    : null;
}

/** Every key a folder may hold; deleting one that isn't there is harmless. */
function keysOfFolder(folder: string): string[] {
  return Object.values(GEOMETRY_FILES).map((name) => `${folder}/${name}`);
}

/** Of these keys, the ones a row still names (the upload sweep). */
export async function geometryKeysInUse(
  keys: readonly string[],
): Promise<string[]> {
  const folders = new Map<string, string[]>();
  for (const key of keys) {
    const at = key.lastIndexOf("/");
    if (at < 0 || !key.slice(0, at).includes("/geometry/")) continue;
    const folder = key.slice(0, at);
    folders.set(folder, [...(folders.get(folder) ?? []), key]);
  }
  if (folders.size === 0) return [];
  const rows = await db
    .selectDistinct({ folder: geometryModelTable.folderKey })
    .from(geometryModelTable)
    .where(inArray(geometryModelTable.folderKey, [...folders.keys()]));
  return rows.flatMap((row) => folders.get(row.folder ?? "") ?? []);
}

/** The stored files of a workspace, to delete along with it. */
export async function workspaceGeometryKeys(
  workspaceId: string,
): Promise<string[]> {
  const rows = await db
    .selectDistinct({ folder: geometryModelTable.folderKey })
    .from(geometryModelTable)
    .where(
      and(
        eq(geometryModelTable.workspaceId, workspaceId),
        isNotNull(geometryModelTable.folderKey),
      ),
    );
  return rows.flatMap((row) => keysOfFolder(row.folder as string));
}

/**
 * Deletes the folders no row names any more; call it after the rows are
 * gone or changed. What storage refuses is left to the upload sweep.
 */
export async function removeGeometryFolders(
  folders: ReadonlyArray<string | null>,
): Promise<void> {
  const list = [...new Set(folders.filter((key): key is string => !!key))];
  if (list.length === 0) return;
  const used = await db
    .selectDistinct({ folder: geometryModelTable.folderKey })
    .from(geometryModelTable)
    .where(inArray(geometryModelTable.folderKey, list));
  const kept = new Set(used.map((row) => row.folder));
  const keys = list.filter((folder) => !kept.has(folder)).flatMap(keysOfFolder);
  const results = await deleteS3Keys(keys);
  for (const [at, result] of results.entries()) {
    if (result.status === "rejected") {
      await recordPendingUpload(keys[at] as string);
    }
  }
}
