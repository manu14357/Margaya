import { desc, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type * as Y from "yjs";
import db from "../../database";
import { whiteboardVersionTable } from "../../database/schema";
import { publishEvent } from "../../events";
import {
  type BoardElement,
  pageIdsOf,
  readSettings,
  renderToSvg,
  taskIdsOf,
  writeSettings,
} from "../board";
import {
  applyBoardChange,
  currentBoardContent,
  writeServerElements,
} from "../content";
import { BOARD_DOC_ORIGIN, liveElements } from "../persistence";
import type { WhiteboardCaller } from "../rules";
import {
  loadWhiteboard,
  type WhiteboardRecord,
  whiteboardEventPayload,
} from "../shared";
import { loadTaskCards } from "../task-cards";
import {
  type BoardSnapshot,
  findBoardVersion,
  insertBoardVersion,
  readVersionContent,
  snapshotHash,
  type WhiteboardVersionKind,
} from "../versions";
import type { PreviewOptions } from "./content";
import { assertCanEdit } from "./update-whiteboard";

// Version history of a board: list, view, save, restore and delete. A
// restore goes through the same server-change path as REST element writes,
// so everyone with the board open sees it at once, and it is recorded as
// two versions: the board as it was (so the restore can be undone) and the
// restored content.

type VersionRow = typeof whiteboardVersionTable.$inferSelect;

const summaryColumns = {
  id: whiteboardVersionTable.id,
  whiteboardId: whiteboardVersionTable.whiteboardId,
  kind: whiteboardVersionTable.kind,
  name: whiteboardVersionTable.name,
  createdById: whiteboardVersionTable.createdById,
  contributorIds: whiteboardVersionTable.contributorIds,
  elementCount: whiteboardVersionTable.elementCount,
  restoredFromId: whiteboardVersionTable.restoredFromId,
  savedAt: whiteboardVersionTable.savedAt,
  createdAt: whiteboardVersionTable.createdAt,
};

type VersionSummaryRow = Pick<VersionRow, keyof typeof summaryColumns>;

export const VERSION_MESSAGES = {
  notFound: "Version not found",
  deleteKind: "Only saved versions can be deleted",
  deleteForbidden:
    "Only the person who saved this version or an admin can delete it",
} as const;

function kindOf(value: string): WhiteboardVersionKind {
  return value === "manual" || value === "restore" ? value : "auto";
}

/** A manual version: its author with whiteboard:update, or a manager. */
export function canDeleteVersion(
  version: Pick<VersionRow, "kind" | "createdById">,
  caller: WhiteboardCaller,
): boolean {
  if (version.kind !== "manual" || !caller.canRead) return false;
  if (caller.isManager) return true;
  return (
    caller.canUpdate &&
    version.createdById !== null &&
    version.createdById === caller.userId
  );
}

function toSummary(row: VersionSummaryRow, caller: WhiteboardCaller) {
  return {
    id: row.id,
    whiteboardId: row.whiteboardId,
    kind: kindOf(row.kind),
    name: row.name,
    createdById: row.createdById,
    contributorIds: row.contributorIds,
    elementCount: row.elementCount,
    restoredFromId: row.restoredFromId,
    savedAt: row.savedAt,
    createdAt: row.createdAt,
    canDelete: canDeleteVersion(row, caller),
  };
}

async function loadVersion(whiteboardId: string, versionId: string) {
  const version = await findBoardVersion(db, whiteboardId, versionId);
  if (!version) {
    throw new HTTPException(404, { message: VERSION_MESSAGES.notFound });
  }
  return version;
}

function publishVersionsChanged(board: WhiteboardRecord, userId: string) {
  return publishEvent(
    "whiteboard.versions_changed",
    whiteboardEventPayload(board, userId),
  );
}

/** The board's versions, newest first. */
export async function listWhiteboardVersions(
  whiteboardId: string,
  caller: WhiteboardCaller,
) {
  await loadWhiteboard(db, whiteboardId);
  const rows = await db
    .select(summaryColumns)
    .from(whiteboardVersionTable)
    .where(eq(whiteboardVersionTable.whiteboardId, whiteboardId))
    .orderBy(
      desc(whiteboardVersionTable.createdAt),
      desc(whiteboardVersionTable.id),
    );
  return { versions: rows.map((row) => toSummary(row, caller)) };
}

/** One version with its elements and settings. */
export async function getWhiteboardVersion(
  whiteboardId: string,
  versionId: string,
  caller: WhiteboardCaller,
) {
  await loadWhiteboard(db, whiteboardId);
  const version = await loadVersion(whiteboardId, versionId);
  const content = readVersionContent(version.contentJson);
  return {
    ...toSummary(version, caller),
    elements: content.elements,
    settings: content.settings,
  };
}

/** Saves the board as it is now (live edits included) as a manual version. */
export async function saveWhiteboardVersion({
  whiteboardId,
  name,
  caller,
}: {
  whiteboardId: string;
  name?: string | null;
  caller: WhiteboardCaller;
}) {
  const board = await loadWhiteboard(db, whiteboardId);
  assertCanEdit(board, caller);
  const content = await currentBoardContent(board);
  const now = new Date();
  const id = await db.transaction((tx) =>
    insertBoardVersion(tx, {
      board,
      kind: "manual",
      snapshot: { elements: content.elements, settings: content.settings },
      createdById: caller.userId,
      name: name?.trim() || null,
      savedAt: now,
      createdAt: now,
    }),
  );
  if (!id) throw new HTTPException(500, { message: "Couldn't save version" });
  await publishVersionsChanged(board, caller.userId);
  const [row] = await db
    .select(summaryColumns)
    .from(whiteboardVersionTable)
    .where(eq(whiteboardVersionTable.id, id))
    .limit(1);
  if (!row)
    throw new HTTPException(404, { message: VERSION_MESSAGES.notFound });
  return toSummary(row, caller);
}

/** Bookkeeping fields left out when telling whether an element changed. */
function sameElement(a: BoardElement, b: BoardElement): boolean {
  const strip = ({
    version: _v,
    nonce: _n,
    updatedAt: _u,
    updatedBy: _b,
    ...rest
  }: BoardElement) => rest;
  return JSON.stringify(strip(a)) === JSON.stringify(strip(b));
}

/**
 * Turns the doc's content into `target`: elements that differ are written
 * above what the board holds, elements the target lacks become tombstones,
 * and settings follow. Untouched elements keep their versions, so a
 * collaborator's concurrent edit to one of them is not overwritten.
 */
export function applySnapshot(
  doc: Y.Doc,
  target: BoardSnapshot,
  actorId: string,
) {
  const live = new Map(
    liveElements(doc).map((element) => [element.id, element]),
  );
  const writes: BoardElement[] = [];
  for (const element of target.elements) {
    const current = live.get(element.id);
    if (current && sameElement(current, element)) continue;
    // writeServerElements lifts it above the stored copy, tombstones too.
    writes.push({ ...element, deleted: false } as BoardElement);
  }
  const keep = new Set(target.elements.map((element) => element.id));
  for (const element of live.values()) {
    if (!keep.has(element.id)) {
      writes.push({ ...element, deleted: true } as BoardElement);
    }
  }
  if (writes.length > 0) writeServerElements(doc, writes, actorId);
  writeSettings(doc, target.settings, BOARD_DOC_ORIGIN.server);
}

/**
 * Restores a version. The board as it was is kept as a version first
 * (unless the newest version already shows it), then the restored content
 * is recorded as a "restore" version. Restoring the content the board
 * already shows changes nothing.
 */
export async function restoreWhiteboardVersion({
  whiteboardId,
  versionId,
  caller,
}: {
  whiteboardId: string;
  versionId: string;
  caller: WhiteboardCaller;
}) {
  const board = await loadWhiteboard(db, whiteboardId);
  assertCanEdit(board, caller);
  const version = await loadVersion(whiteboardId, versionId);
  const target = readVersionContent(version.contentJson);
  const targetHash = snapshotHash(target);

  let before: BoardSnapshot | null = null;
  const { contentVersion } = await applyBoardChange({
    whiteboardId,
    actorId: caller.userId,
    // Runs under the board's row lock on the merged document, so `before`
    // is exactly what the restore replaces.
    mutate: (doc) => {
      const current = {
        elements: liveElements(doc),
        settings: readSettings(doc),
      };
      if (snapshotHash(current) === targetHash) return;
      before = current;
      applySnapshot(doc, target, caller.userId);
    },
  });

  const previous = before as BoardSnapshot | null;
  if (!previous) {
    return { restored: false, version: null, contentVersion };
  }

  const now = new Date();
  const restoredId = await db.transaction(async (tx) => {
    if (previous.elements.length > 0) {
      await insertBoardVersion(tx, {
        board,
        kind: "auto",
        snapshot: previous,
        createdById: board.updatedById,
        savedAt: now,
        createdAt: now,
        skipIfSameAsNewest: true,
      });
    }
    // One millisecond later, so the restore sorts above the copy before it.
    const later = new Date(now.getTime() + 1);
    return insertBoardVersion(tx, {
      board,
      kind: "restore",
      snapshot: target,
      createdById: caller.userId,
      restoredFromId: version.id,
      savedAt: later,
      createdAt: later,
    });
  });

  await publishEvent("whiteboard.version_restored", {
    ...whiteboardEventPayload(board, caller.userId),
    versionId: version.id,
  });
  await publishVersionsChanged(board, caller.userId);

  const [row] = restoredId
    ? await db
        .select(summaryColumns)
        .from(whiteboardVersionTable)
        .where(eq(whiteboardVersionTable.id, restoredId))
        .limit(1)
    : [];
  return {
    restored: true,
    version: row ? toSummary(row, caller) : null,
    contentVersion,
  };
}

/** Deletes a manual version (its author, or a manager). */
export async function deleteWhiteboardVersion({
  whiteboardId,
  versionId,
  caller,
}: {
  whiteboardId: string;
  versionId: string;
  caller: WhiteboardCaller;
}) {
  const board = await loadWhiteboard(db, whiteboardId);
  const version = await loadVersion(whiteboardId, versionId);
  if (version.kind !== "manual") {
    throw new HTTPException(409, { message: VERSION_MESSAGES.deleteKind });
  }
  if (!canDeleteVersion(version, caller)) {
    throw new HTTPException(403, { message: VERSION_MESSAGES.deleteForbidden });
  }
  await db
    .delete(whiteboardVersionTable)
    .where(eq(whiteboardVersionTable.id, version.id));
  await publishVersionsChanged(board, caller.userId);
  return { id: version.id, whiteboardId };
}

/**
 * A standalone SVG of a version, drawn by the board renderer like the live
 * preview: live task cards of the board's project and the page cards the
 * viewer may read.
 */
export async function renderWhiteboardVersionPreview(
  whiteboardId: string,
  versionId: string,
  options: Pick<PreviewOptions, "pageCards"> = {},
) {
  const board = await loadWhiteboard(db, whiteboardId);
  const version = await loadVersion(whiteboardId, versionId);
  const { elements, settings } = readVersionContent(version.contentJson);
  const [tasks, pages] = await Promise.all([
    loadTaskCards(board.projectId, taskIdsOf(elements)),
    options.pageCards
      ? options.pageCards(board.workspaceId, pageIdsOf(elements))
      : new Map(),
  ]);
  return renderToSvg(elements, {
    background: settings.background,
    padding: 24,
    theme: "light",
    resolveTask: (taskId: string) => tasks[taskId] ?? null,
    resolvePage: (pageId: string) => {
      const page = pages.get(pageId);
      return page ? { ...page, title: page.title || "Untitled" } : null;
    },
    imageHref: () => null,
  });
}
