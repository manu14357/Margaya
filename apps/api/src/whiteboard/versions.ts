import { createHash } from "node:crypto";
import { and, desc, eq, gt, inArray, isNotNull } from "drizzle-orm";
import {
  whiteboardActivityTable,
  whiteboardVersionTable,
} from "../database/schema";
import {
  type BoardElement,
  type BoardSettings,
  decodeBoardState,
  parseSettings,
  sanitizeElements,
} from "./board";
import type { Transaction, WhiteboardRecord } from "./shared";

// Board version history. Versions are plain elements and settings, never
// Yjs, so a later change to how the live document stores elements can't
// break old versions.
//
// Automatic versions are taken lazily: when a save changes the board and
// the newest version is older than the interval, the state the board had
// before this save (its last saved state, the end of the previous editing
// session) becomes a version. One small read per save, and at most one
// snapshot per board per interval, however often rooms save.

export const WHITEBOARD_VERSION_KINDS = ["auto", "manual", "restore"] as const;
export type WhiteboardVersionKind = (typeof WHITEBOARD_VERSION_KINDS)[number];

export const WHITEBOARD_VERSION_LIMITS = {
  /** At most one automatic version per board in this window. */
  intervalMs: 10 * 60 * 1000,
  /** Automatic and restore versions kept per board. */
  automatic: 20,
  /** Manual (saved, optionally named) versions kept per board. */
  manual: 20,
  nameLength: 100,
} as const;

export type BoardSnapshot = {
  elements: BoardElement[];
  settings: BoardSettings;
};

/** Fields that change on every write and say nothing about the content. */
const STAMP_FIELDS = new Set(["version", "nonce", "updatedAt", "updatedBy"]);

function stripStamps(element: BoardElement): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(element)) {
    if (!STAMP_FIELDS.has(key)) out[key] = value;
  }
  return out;
}

/**
 * A hash of what a snapshot shows: element stamps are left out, so a
 * restored copy hashes like the version it came from.
 */
export function snapshotHash(snapshot: BoardSnapshot): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        elements: snapshot.elements.map(stripStamps),
        settings: snapshot.settings,
      }),
    )
    .digest("hex");
}

/** Whether a save should snapshot the previous state (pure, for tests). */
export function shouldTakeAutoVersion(
  newestCreatedAt: Date | null,
  now: Date,
): boolean {
  if (!newestCreatedAt) return true;
  return (
    now.getTime() - newestCreatedAt.getTime() >=
    WHITEBOARD_VERSION_LIMITS.intervalMs
  );
}

/**
 * Ids to delete, given a board's versions newest first: each kind group
 * (manual, and automatic with restores) keeps its newest ones.
 */
export function versionsToTrim(
  newestFirst: readonly { id: string; kind: string }[],
): string[] {
  let manual = 0;
  let automatic = 0;
  const excess: string[] = [];
  for (const version of newestFirst) {
    if (version.kind === "manual") {
      manual++;
      if (manual > WHITEBOARD_VERSION_LIMITS.manual) excess.push(version.id);
    } else {
      automatic++;
      if (automatic > WHITEBOARD_VERSION_LIMITS.automatic) {
        excess.push(version.id);
      }
    }
  }
  return excess;
}

/** A stored version's content, validated again (stored JSON is old data). */
export function readVersionContent(contentJson: unknown): BoardSnapshot {
  const raw =
    typeof contentJson === "object" && contentJson !== null
      ? (contentJson as { elements?: unknown; settings?: unknown })
      : {};
  return {
    elements: Array.isArray(raw.elements)
      ? sanitizeElements(raw.elements).filter((element) => !element.deleted)
      : [],
    settings: parseSettings(raw.settings ?? {}),
  };
}

async function newestVersion(tx: Transaction, whiteboardId: string) {
  const [newest] = await tx
    .select({
      id: whiteboardVersionTable.id,
      createdAt: whiteboardVersionTable.createdAt,
      contentHash: whiteboardVersionTable.contentHash,
    })
    .from(whiteboardVersionTable)
    .where(eq(whiteboardVersionTable.whiteboardId, whiteboardId))
    .orderBy(
      desc(whiteboardVersionTable.createdAt),
      desc(whiteboardVersionTable.id),
    )
    .limit(1);
  return newest ?? null;
}

export async function trimBoardVersions(tx: Transaction, whiteboardId: string) {
  const rows = await tx
    .select({
      id: whiteboardVersionTable.id,
      kind: whiteboardVersionTable.kind,
    })
    .from(whiteboardVersionTable)
    .where(eq(whiteboardVersionTable.whiteboardId, whiteboardId))
    .orderBy(
      desc(whiteboardVersionTable.createdAt),
      desc(whiteboardVersionTable.id),
    );
  const excess = versionsToTrim(rows);
  if (excess.length > 0) {
    await tx
      .delete(whiteboardVersionTable)
      .where(inArray(whiteboardVersionTable.id, excess));
  }
}

export type InsertVersionInput = {
  board: Pick<WhiteboardRecord, "id" | "workspaceId">;
  kind: WhiteboardVersionKind;
  snapshot: BoardSnapshot;
  createdById: string | null;
  contributorIds?: readonly string[];
  name?: string | null;
  restoredFromId?: string | null;
  savedAt: Date;
  createdAt: Date;
  /** Skip when the newest version shows exactly this content. */
  skipIfSameAsNewest?: boolean;
};

/** Inserts a version and trims the board's history; null when skipped. */
export async function insertBoardVersion(
  tx: Transaction,
  input: InsertVersionInput,
): Promise<string | null> {
  const hash = snapshotHash(input.snapshot);
  if (input.skipIfSameAsNewest) {
    const newest = await newestVersion(tx, input.board.id);
    if (newest && newest.contentHash === hash) return null;
  }
  const contributors = [
    ...new Set([
      ...(input.contributorIds ?? []),
      ...(input.createdById ? [input.createdById] : []),
    ]),
  ];
  const [row] = await tx
    .insert(whiteboardVersionTable)
    .values({
      whiteboardId: input.board.id,
      workspaceId: input.board.workspaceId,
      kind: input.kind,
      name: input.name ?? null,
      createdById: input.createdById,
      contributorIds: contributors,
      contentJson: {
        elements: input.snapshot.elements,
        settings: input.snapshot.settings,
      },
      contentHash: hash,
      elementCount: input.snapshot.elements.length,
      restoredFromId: input.restoredFromId ?? null,
      savedAt: input.savedAt,
      createdAt: input.createdAt,
    })
    .returning({ id: whiteboardVersionTable.id });
  await trimBoardVersions(tx, input.board.id);
  return row?.id ?? null;
}

/** Who edited the board since `since`, from its "edited" history rows. */
async function editorsSince(
  tx: Transaction,
  whiteboardId: string,
  since: Date | null,
): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ actorId: whiteboardActivityTable.actorId })
    .from(whiteboardActivityTable)
    .where(
      and(
        eq(whiteboardActivityTable.whiteboardId, whiteboardId),
        eq(whiteboardActivityTable.action, "edited"),
        isNotNull(whiteboardActivityTable.actorId),
        ...(since ? [gt(whiteboardActivityTable.createdAt, since)] : []),
      ),
    )
    .limit(50);
  return rows.flatMap((row) => (row.actorId ? [row.actorId] : []));
}

/**
 * Runs inside a persist that changed the board, with the row as it was
 * before the save: snapshots that previous state when the newest version
 * is older than the interval. Empty boards are not worth a version.
 * Returns whether a version was added.
 */
export async function takeAutoVersion(
  tx: Transaction,
  before: Pick<
    WhiteboardRecord,
    "id" | "workspaceId" | "contentYjs" | "updatedAt" | "updatedById"
  >,
  now: Date = new Date(),
): Promise<boolean> {
  if (!before.contentYjs) return false;
  const newest = await newestVersion(tx, before.id);
  if (!shouldTakeAutoVersion(newest?.createdAt ?? null, now)) return false;
  const decoded = decodeBoardState(new Uint8Array(before.contentYjs));
  if (decoded.elements.length === 0) return false;
  const snapshot = { elements: decoded.elements, settings: decoded.settings };
  if (newest && newest.contentHash === snapshotHash(snapshot)) return false;
  const contributors = await editorsSince(
    tx,
    before.id,
    newest?.createdAt ?? null,
  );
  const id = await insertBoardVersion(tx, {
    board: before,
    kind: "auto",
    snapshot,
    createdById: before.updatedById,
    contributorIds: contributors,
    savedAt: before.updatedAt,
    createdAt: now,
  });
  return id !== null;
}

/**
 * `takeAutoVersion` in a savepoint: a failed snapshot is logged and never
 * fails the save it rides on.
 */
export async function takeAutoVersionSafely(
  tx: Transaction,
  before: Parameters<typeof takeAutoVersion>[1],
): Promise<boolean> {
  try {
    return await tx.transaction((savepoint) =>
      takeAutoVersion(savepoint, before),
    );
  } catch (error) {
    console.error(`Board ${before.id}: automatic version failed:`, error);
    return false;
  }
}

/** The version row of a board, or null. */
export async function findBoardVersion(
  tx: Pick<Transaction, "select">,
  whiteboardId: string,
  versionId: string,
) {
  const [row] = await tx
    .select()
    .from(whiteboardVersionTable)
    .where(
      and(
        eq(whiteboardVersionTable.id, versionId),
        eq(whiteboardVersionTable.whiteboardId, whiteboardId),
      ),
    )
    .limit(1);
  return row ?? null;
}
