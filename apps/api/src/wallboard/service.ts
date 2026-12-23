import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  columnTable,
  projectTable,
  savedViewTable,
  userTable,
  wallboardTable,
  wallboardTileTable,
  workCenterTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { WALLBOARD_NOT_FOUND } from "./access";
import type {
  CreateWallboardInput,
  UpdateWallboardInput,
  WallboardSlideInput,
  WallboardTileInput,
} from "./schema";
import {
  generateWallboardToken,
  hashWallboardToken,
  wallboardScreenPath,
  wallboardTokenStart,
} from "./token";
import {
  DEFAULT_DWELL_SECONDS,
  MAX_WALLBOARDS_PER_PROJECT,
  type WallboardSlide,
} from "./types";

// Managing wallboards: create, edit, delete, the screen link and pushed
// tile values. Callers have passed wallboardAccess (or a project resolver)
// and the wallboard permission.

export const TOO_MANY_WALLBOARDS = `A project can have at most ${MAX_WALLBOARDS_PER_PROJECT} wallboards`;
export const UNKNOWN_VIEW =
  "A slide's view must be a view of this project shared with the workspace";
export const UNKNOWN_WORK_CENTER =
  "A slide's work center must be an active one of this workspace";
export const UNKNOWN_COLUMN = "A column tile needs a column of this project";
export const LABEL_REQUIRED = "A label tile needs a label name";
export const NOTHING_TO_SHOW = "Add at least one slide or tile";
export const NOT_A_MANUAL_TILE = "Only manual tiles take a value";
export const TILE_NOT_FOUND = "Tile not found";
export const UNKNOWN_TILE = "Unknown tile id";

type WallboardRow = typeof wallboardTable.$inferSelect;
type TileRow = typeof wallboardTileTable.$inferSelect;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function bad(message: string): never {
  throw new HTTPException(400, { message });
}

async function announce(
  row: { id: string; projectId: string; workspaceId: string; name: string },
  userId: string,
  action: "created" | "updated" | "deleted" | "link_rotated" | "link_revoked",
) {
  // Names no token. Audited as a project settings change.
  await publishEvent("project.wallboards_updated", {
    projectId: row.projectId,
    workspaceId: row.workspaceId,
    userId,
    wallboardId: row.id,
    wallboardName: row.name,
    action,
  });
}

/** A work-center slide names an active work center of the workspace. */
async function checkWorkCenters(
  projectId: string,
  slides: readonly WallboardSlide[],
) {
  const wanted = slides.filter((slide) => slide.source === "work_center");
  if (wanted.length === 0) return;
  const ids = [...new Set(wanted.flatMap((slide) => slide.workCenterId ?? []))];
  const found = ids.length
    ? await db
        .select({ id: workCenterTable.id })
        .from(workCenterTable)
        .innerJoin(
          projectTable,
          eq(projectTable.workspaceId, workCenterTable.workspaceId),
        )
        .where(
          and(
            eq(projectTable.id, projectId),
            inArray(workCenterTable.id, ids),
            eq(workCenterTable.active, true),
          ),
        )
    : [];
  if (wanted.some((slide) => !slide.workCenterId)) bad(UNKNOWN_WORK_CENTER);
  if (found.length !== ids.length) bad(UNKNOWN_WORK_CENTER);
}

/** Slides as stored; every view must be a shared view of the project. */
async function checkedSlides(
  projectId: string,
  slides: readonly WallboardSlideInput[],
): Promise<WallboardSlide[]> {
  const out: WallboardSlide[] = slides.map((slide) => ({
    source: slide.source,
    viewId: slide.source === "view" ? (slide.viewId ?? null) : null,
    ...(slide.source === "work_center" && slide.workCenterId
      ? { workCenterId: slide.workCenterId }
      : {}),
    dwellSeconds: slide.dwellSeconds ?? DEFAULT_DWELL_SECONDS,
  }));
  const viewIds = [
    ...new Set(out.map((slide) => slide.viewId).filter(Boolean)),
  ] as string[];
  if (out.some((slide) => slide.source === "view" && !slide.viewId)) {
    bad(UNKNOWN_VIEW);
  }
  await checkWorkCenters(projectId, out);
  if (viewIds.length > 0) {
    const found = await db
      .select({ id: savedViewTable.id })
      .from(savedViewTable)
      .where(
        and(
          inArray(savedViewTable.id, viewIds),
          eq(savedViewTable.projectId, projectId),
          eq(savedViewTable.access, "workspace"),
        ),
      );
    if (found.length !== viewIds.length) bad(UNKNOWN_VIEW);
  }
  return out;
}

async function checkTiles(
  projectId: string,
  tiles: readonly WallboardTileInput[],
) {
  const columnIds = [
    ...new Set(
      tiles
        .filter((tile) => tile.kind === "column")
        .map((tile) => tile.columnId ?? ""),
    ),
  ];
  if (columnIds.includes("")) bad(UNKNOWN_COLUMN);
  if (columnIds.length > 0) {
    const found = await db
      .select({ id: columnTable.id })
      .from(columnTable)
      .where(
        and(
          inArray(columnTable.id, columnIds),
          eq(columnTable.projectId, projectId),
          ne(columnTable.group, "triage"),
        ),
      );
    if (found.length !== columnIds.length) bad(UNKNOWN_COLUMN);
  }
  if (tiles.some((tile) => tile.kind === "label" && !tile.labelName)) {
    bad(LABEL_REQUIRED);
  }
}

function tileValues(tile: WallboardTileInput, position: number, now: Date) {
  const manual = tile.kind === "manual";
  return {
    position,
    label: tile.label,
    kind: tile.kind,
    columnId: tile.kind === "column" ? (tile.columnId ?? null) : null,
    labelName: tile.kind === "label" ? (tile.labelName ?? null) : null,
    unit: tile.unit ?? "",
    target: tile.target ?? null,
    goodWhen: tile.goodWhen ?? "above",
    warnAt: tile.warnAt ?? null,
    alertAt: tile.alertAt ?? null,
    // Only a manual tile holds a value; one sent for it replaces the old.
    ...(manual
      ? tile.value !== undefined
        ? { value: tile.value, valueUpdatedAt: now }
        : {}
      : { value: null, valueUpdatedAt: null }),
  };
}

async function writeTiles(
  tx: Tx,
  wallboardId: string,
  tiles: readonly WallboardTileInput[],
) {
  const existing = await tx
    .select({ id: wallboardTileTable.id })
    .from(wallboardTileTable)
    .where(eq(wallboardTileTable.wallboardId, wallboardId));
  const existingIds = new Set(existing.map((tile) => tile.id));
  const kept = new Set<string>();
  for (const tile of tiles) {
    if (tile.id === undefined) continue;
    if (!existingIds.has(tile.id) || kept.has(tile.id)) bad(UNKNOWN_TILE);
    kept.add(tile.id);
  }
  const removed = [...existingIds].filter((id) => !kept.has(id));
  if (removed.length > 0) {
    await tx
      .delete(wallboardTileTable)
      .where(inArray(wallboardTileTable.id, removed));
  }
  const now = new Date();
  for (const [position, tile] of tiles.entries()) {
    const values = tileValues(tile, position, now);
    if (tile.id) {
      await tx
        .update(wallboardTileTable)
        .set(values)
        .where(eq(wallboardTileTable.id, tile.id));
    } else {
      await tx.insert(wallboardTileTable).values({ wallboardId, ...values });
    }
  }
}

function tileOut(tile: TileRow) {
  return {
    id: tile.id,
    label: tile.label,
    kind: tile.kind,
    columnId: tile.columnId,
    labelName: tile.labelName,
    value: tile.kind === "manual" ? tile.value : null,
    valueUpdatedAt: tile.kind === "manual" ? tile.valueUpdatedAt : null,
    unit: tile.unit,
    target: tile.target,
    goodWhen: tile.goodWhen,
    warnAt: tile.warnAt,
    alertAt: tile.alertAt,
  };
}

/** The API shape of wallboards: never the token or its hash. */
async function present(rows: readonly WallboardRow[]) {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const ownerIds = [
    ...new Set(rows.map((row) => row.ownerId).filter(Boolean)),
  ] as string[];
  const [tiles, owners] = await Promise.all([
    db
      .select()
      .from(wallboardTileTable)
      .where(inArray(wallboardTileTable.wallboardId, ids))
      .orderBy(asc(wallboardTileTable.position), asc(wallboardTileTable.id)),
    ownerIds.length === 0
      ? []
      : db
          .select({ id: userTable.id, name: userTable.name })
          .from(userTable)
          .where(inArray(userTable.id, ownerIds)),
  ]);
  const ownerById = new Map(owners.map((owner) => [owner.id, owner]));
  return rows.map((row) => ({
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    theme: row.theme,
    showClock: row.showClock,
    slides: row.slides,
    tiles: tiles.filter((tile) => tile.wallboardId === row.id).map(tileOut),
    owner: (row.ownerId && ownerById.get(row.ownerId)) || null,
    link: {
      active: row.tokenHash !== null,
      tokenStart: row.tokenStart,
      createdAt: row.tokenCreatedAt,
      lastSeenAt: row.lastSeenAt,
    },
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}

async function presentOne(row: WallboardRow) {
  const [out] = await present([row]);
  if (!out) throw new HTTPException(404, { message: WALLBOARD_NOT_FOUND });
  return out;
}

async function loadWallboard(id: string) {
  const [row] = await db
    .select()
    .from(wallboardTable)
    .where(eq(wallboardTable.id, id))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: WALLBOARD_NOT_FOUND });
  return row;
}

function freshLink() {
  const token = generateWallboardToken();
  return {
    token,
    values: {
      tokenHash: hashWallboardToken(token),
      tokenStart: wallboardTokenStart(token),
      tokenCreatedAt: new Date(),
      lastSeenAt: null,
    },
  };
}

export async function listWallboards(projectId: string) {
  const rows = await db
    .select()
    .from(wallboardTable)
    .where(eq(wallboardTable.projectId, projectId))
    .orderBy(asc(wallboardTable.createdAt), asc(wallboardTable.id));
  return present(rows);
}

export async function createWallboard(
  workspaceId: string,
  projectId: string,
  userId: string,
  input: CreateWallboardInput,
) {
  if (input.slides.length === 0 && input.tiles.length === 0) {
    bad(NOTHING_TO_SHOW);
  }
  const slides = await checkedSlides(projectId, input.slides);
  await checkTiles(projectId, input.tiles);
  const link = freshLink();
  const row = await db.transaction(async (tx) => {
    // Serializes concurrent creates in one project for the cap.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`wallboard:${projectId}`}))`,
    );
    const [{ count } = { count: 0 }] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(wallboardTable)
      .where(eq(wallboardTable.projectId, projectId));
    if (count >= MAX_WALLBOARDS_PER_PROJECT) bad(TOO_MANY_WALLBOARDS);
    const [created] = await tx
      .insert(wallboardTable)
      .values({
        workspaceId,
        projectId,
        name: input.name,
        theme: input.theme,
        showClock: input.showClock,
        slides,
        ownerId: userId,
        ...link.values,
      })
      .returning();
    if (!created) throw new Error("Wallboard insert returned nothing");
    await writeTiles(tx, created.id, input.tiles);
    return created;
  });
  await announce(row, userId, "created");
  return {
    wallboard: await presentOne(row),
    token: link.token,
    path: wallboardScreenPath(link.token),
  };
}

export async function updateWallboard(
  id: string,
  userId: string,
  input: UpdateWallboardInput,
) {
  const current = await loadWallboard(id);
  const slides =
    input.slides === undefined
      ? undefined
      : await checkedSlides(current.projectId, input.slides);
  if (input.tiles) await checkTiles(current.projectId, input.tiles);
  const row = await db.transaction(async (tx) => {
    if (input.tiles) await writeTiles(tx, id, input.tiles);
    const [updated] = await tx
      .update(wallboardTable)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.theme !== undefined ? { theme: input.theme } : {}),
        ...(input.showClock !== undefined
          ? { showClock: input.showClock }
          : {}),
        ...(slides !== undefined ? { slides } : {}),
        // The screen reads with the rights of whoever saved it last.
        ownerId: userId,
        updatedAt: new Date(),
      })
      .where(eq(wallboardTable.id, id))
      .returning();
    if (!updated)
      throw new HTTPException(404, { message: WALLBOARD_NOT_FOUND });
    const [{ slideCount, tileCount } = { slideCount: 0, tileCount: 0 }] =
      await tx
        .select({
          slideCount: sql<number>`jsonb_array_length(${wallboardTable.slides})::int`,
          tileCount: sql<number>`(select count(*)::int from ${wallboardTileTable} where ${wallboardTileTable.wallboardId} = ${wallboardTable.id})`,
        })
        .from(wallboardTable)
        .where(eq(wallboardTable.id, id));
    if (slideCount === 0 && tileCount === 0) bad(NOTHING_TO_SHOW);
    return updated;
  });
  await announce(row, userId, "updated");
  return presentOne(row);
}

export async function deleteWallboard(id: string, userId: string) {
  const [row] = await db
    .delete(wallboardTable)
    .where(eq(wallboardTable.id, id))
    .returning();
  if (!row) throw new HTTPException(404, { message: WALLBOARD_NOT_FOUND });
  await announce(row, userId, "deleted");
  return { id: row.id };
}

/** A new screen link; the old one stops working at once. */
export async function rotateWallboardLink(id: string, userId: string) {
  const link = freshLink();
  const [row] = await db
    .update(wallboardTable)
    .set({ ...link.values, ownerId: userId })
    .where(eq(wallboardTable.id, id))
    .returning();
  if (!row) throw new HTTPException(404, { message: WALLBOARD_NOT_FOUND });
  await announce(row, userId, "link_rotated");
  return {
    wallboard: await presentOne(row),
    token: link.token,
    path: wallboardScreenPath(link.token),
  };
}

export async function revokeWallboardLink(id: string, userId: string) {
  const [row] = await db
    .update(wallboardTable)
    .set({
      tokenHash: null,
      tokenStart: null,
      tokenCreatedAt: null,
      lastSeenAt: null,
    })
    .where(eq(wallboardTable.id, id))
    .returning();
  if (!row) throw new HTTPException(404, { message: WALLBOARD_NOT_FOUND });
  await announce(row, userId, "link_revoked");
  return presentOne(row);
}

/** A script (or a person) sets a manual tile's value. */
export async function setTileValue(
  wallboardId: string,
  tileId: string,
  value: number | null,
) {
  const [tile] = await db
    .select()
    .from(wallboardTileTable)
    .where(
      and(
        eq(wallboardTileTable.id, tileId),
        eq(wallboardTileTable.wallboardId, wallboardId),
      ),
    )
    .limit(1);
  if (!tile) throw new HTTPException(404, { message: TILE_NOT_FOUND });
  if (tile.kind !== "manual") {
    throw new HTTPException(409, { message: NOT_A_MANUAL_TILE });
  }
  const [updated] = await db
    .update(wallboardTileTable)
    .set({ value, valueUpdatedAt: new Date() })
    .where(eq(wallboardTileTable.id, tileId))
    .returning();
  if (!updated) throw new HTTPException(404, { message: TILE_NOT_FOUND });
  return tileOut(updated);
}
