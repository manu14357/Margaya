import type { DatabaseData, DatabaseRow } from "@margaya/editor-schema";
import { createContext, useContext } from "react";
import type { MentionMember } from "@/components/task/extensions/mention-list";
import type { DatabaseChange } from "./use-database-store";

export type DatabaseContextValue = {
  data: DatabaseData;
  update: (change: DatabaseChange) => void;
  editable: boolean;
  /** A published copy: no people, no row pages. */
  publicView: boolean;
  /** People a member cell can hold. */
  members: MentionMember[];
  /** A member's live name, else the stored snapshot, else "". */
  memberName: (userId: string) => string;
  /** Who is editing, recorded as a row's author. */
  userId: string | null;
  locale: string;
  /** Opens the row as its own page (made on first open when editable). */
  openRowPage: (row: DatabaseRow) => void;
  /** Whether a row can open as a page here. */
  canOpenRowPage: (row: DatabaseRow) => boolean;
  /** Shows every property of a row in a dialog. */
  expandRow: (rowId: string) => void;
  /** A row just added, whose title is being typed where it appears. */
  titleEditRowId: string | null;
  /** Starts (an id) or ends (null) typing a row's title in place. */
  editRowTitle: (rowId: string | null) => void;
  /** Removes the whole block from the page (undoable); null when read-only. */
  deleteBlock: (() => void) | null;
};

export const DatabaseContext = createContext<DatabaseContextValue | null>(null);

export function useDatabase(): DatabaseContextValue {
  const value = useContext(DatabaseContext);
  if (!value) throw new Error("useDatabase outside a database block");
  return value;
}

/**
 * Where a drag context in the block puts its screen-reader live region:
 * the page body, never inside the editor. A live region inside the page
 * makes a modal dialog (row details) leave the editor's paragraphs visible
 * by marking them `aria-hidden`; the editor sees that as a change to its
 * content, rebuilds the block, the dialog remounts, and the tab locks up.
 */
export const DND_ACCESSIBILITY =
  typeof document === "undefined" ? undefined : { container: document.body };
