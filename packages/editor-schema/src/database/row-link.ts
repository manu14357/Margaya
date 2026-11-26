import type * as Y from "yjs";

// A database row opened as its own page records, in that page's Yjs
// document, which database row it is: the page holding the database, the
// database id and the row id. The row page reads it to show the row's
// properties above its body (read and written live in the source page's
// document, so the source page's own access rules apply). It is a hint, not
// a grant: a row page whose source no longer lists it as the row's page
// shows nothing.

/** The top-level map of a row page's Yjs document naming its row. */
export const DATABASE_ROW_LINK_FIELD = "margaya-database-row";

export type DatabaseRowLink = {
  /** The page whose body holds the database. */
  sourcePageId: string;
  databaseId: string;
  rowId: string;
};

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const PAGE_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** The row this page is, or null when it is no database row. */
export function readDatabaseRowLink(doc: Y.Doc): DatabaseRowLink | null {
  const map = doc.getMap<unknown>(DATABASE_ROW_LINK_FIELD);
  const sourcePageId = map.get("sourcePageId");
  const databaseId = map.get("databaseId");
  const rowId = map.get("rowId");
  if (
    typeof sourcePageId !== "string" ||
    !PAGE_ID.test(sourcePageId) ||
    typeof databaseId !== "string" ||
    !ID.test(databaseId) ||
    typeof rowId !== "string" ||
    !ID.test(rowId)
  ) {
    return null;
  }
  return { sourcePageId, databaseId, rowId };
}

/** Records the row this page is (writes only what differs). */
export function writeDatabaseRowLink(
  doc: Y.Doc,
  link: DatabaseRowLink,
  origin: unknown = null,
): void {
  const map = doc.getMap<unknown>(DATABASE_ROW_LINK_FIELD);
  doc.transact(() => {
    for (const key of ["sourcePageId", "databaseId", "rowId"] as const) {
      if (map.get(key) !== link[key]) map.set(key, link[key]);
    }
  }, origin);
}
