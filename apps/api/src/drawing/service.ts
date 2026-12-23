import { createId } from "@paralleldrive/cuid2";
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  lt,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  type DrawingBox,
  drawingBalloonTable,
  drawingTable,
  inspectionPlanCharacteristicTable,
  inspectionPlanTable,
  itemFileMetaTable,
  itemTable,
  recordAttachmentTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { assertItemsAppOn } from "../item/platform";
import { takeNextNumber } from "../numbering/service";
import { recordEvent } from "../record-event";
import { copyRecordFiles } from "../record-file/carry";
import { canReadFile, loadRecordFile } from "../record-file/service";
import { removeRecordData } from "../record-link/service";
import { escapeLikePattern } from "../search/like-pattern";
import { isModelFileName } from "../storage/s3";
import type { SourceFile } from "./access";
import { mergeBalloons } from "./merge";
import { type DrawingFeature, parseDimension } from "./parse-dimension";
import type { ToleranceClass } from "./tolerances";
import {
  type BalloonRow,
  DRAWING_CHANGED,
  DRAWING_RECORD_TYPE,
  type DrawingEvent,
  type DrawingRow,
  MAX_BALLOONS,
} from "./types";

// Drawings with numbered balloons. Everything that finds callouts (a person,
// the file's text, the AI, a 3D model's tolerances) ends in the same rows;
// findings wait as "proposed" until a person keeps them. Only the newest
// revision of a drawing is edited.

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type Reader = Pick<typeof db, "select">;

export const DRAWING_NOT_FOUND = "Drawing not found";
export const BALLOON_NOT_FOUND = "Balloon not found";

export const conflict = (message: string) =>
  new HTTPException(409, { message });
export const bad = (message: string) => new HTTPException(400, { message });
export const notFound = (message: string) =>
  new HTTPException(404, { message });

export async function findDrawing(
  drawingId: string,
  reader: Reader = db,
): Promise<DrawingRow | null> {
  const [row] = await reader
    .select()
    .from(drawingTable)
    .where(eq(drawingTable.id, drawingId))
    .limit(1);
  return row ?? null;
}

export function announceDrawing(
  drawing: DrawingRow,
  userId: string | null,
  change: DrawingEvent["change"],
) {
  const event: DrawingEvent = {
    workspaceId: drawing.workspaceId,
    userId,
    drawingId: drawing.id,
    number: drawing.number,
    change,
  };
  void publishEvent(DRAWING_CHANGED, event);
}

export function drawingHistory(
  tx: Transaction,
  drawing: Pick<DrawingRow, "workspaceId" | "id">,
  actorId: string | null,
  action: string,
  changes: Record<string, unknown> | null = null,
) {
  return recordEvent(tx, {
    workspaceId: drawing.workspaceId,
    recordType: DRAWING_RECORD_TYPE,
    recordId: drawing.id,
    action,
    actorId,
    changes,
  });
}

/**
 * Runs a change to the newest revision, one at a time per drawing (numbers
 * are given out inside). An older revision answers 409: plans show it as it
 * was.
 */
export async function changeDrawing<T>(
  drawing: DrawingRow,
  work: (tx: Transaction, drawing: DrawingRow) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    const family = await tx
      .select()
      .from(drawingTable)
      .where(eq(drawingTable.familyId, drawing.familyId))
      .orderBy(asc(drawingTable.revision))
      .for("update");
    const current = family.find((row) => row.id === drawing.id);
    if (!current) throw notFound(DRAWING_NOT_FOUND);
    if (family.at(-1)?.id !== current.id) {
      throw conflict("A newer revision of this drawing exists. Change that.");
    }
    return work(tx, current);
  });
}

export async function balloonsOf(
  drawingId: string,
  reader: Reader = db,
): Promise<BalloonRow[]> {
  return reader
    .select()
    .from(drawingBalloonTable)
    .where(eq(drawingBalloonTable.drawingId, drawingId))
    .orderBy(asc(drawingBalloonTable.number), asc(drawingBalloonTable.id));
}

/** The next number no revision of the drawing has used. */
export async function nextBalloonNumber(tx: Reader, familyId: string) {
  const [row] = await tx
    .select({
      last: sql<number>`coalesce(max(${drawingBalloonTable.number}), 0)::int`,
    })
    .from(drawingBalloonTable)
    .innerJoin(drawingTable, eq(drawingTable.id, drawingBalloonTable.drawingId))
    .where(eq(drawingTable.familyId, familyId));
  return (row?.last ?? 0) + 1;
}

export const touchDrawing = (tx: Transaction, drawingId: string) =>
  tx
    .update(drawingTable)
    .set({ updatedAt: new Date() })
    .where(eq(drawingTable.id, drawingId));

// --- drawings ----------------------------------------------------------------

async function assertItem(workspaceId: string, itemId: string | null) {
  if (!itemId) return;
  await assertItemsAppOn(workspaceId);
  const [item] = await db
    .select({ id: itemTable.id })
    .from(itemTable)
    .where(
      and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!item) throw notFound("Item not found");
}

async function copySource(
  tx: Transaction,
  drawing: DrawingRow,
  source: SourceFile | null | undefined,
) {
  if (!source) return null;
  const copies = await copyRecordFiles(tx, {
    from: {
      workspaceId: drawing.workspaceId,
      recordType: source.recordType,
      recordId: source.recordId,
    },
    toRecordType: DRAWING_RECORD_TYPE,
    toRecordId: drawing.id,
    fileIds: [source.fileId],
  });
  const fileId = copies.get(source.fileId);
  if (!fileId) throw notFound("File not found");
  return fileId;
}

export type DrawingInput = {
  title: string;
  itemId?: string | null;
  revisionLabel?: string | null;
  unit?: "mm" | "in";
  toleranceClass?: ToleranceClass | null;
};

/**
 * A new drawing. With `source`, a file of another record (an item's drawing
 * or 3D model) the caller has checked they may open, it starts with a copy of
 * that file: the stored bytes are shared, its read roles come along, and
 * deleting it there leaves the drawing whole. `fileToSet` is that copy, to
 * hand to setDrawingFile().
 */
export async function createDrawing(
  workspaceId: string,
  userId: string,
  input: DrawingInput & { source?: SourceFile | null },
): Promise<{ drawing: DrawingRow; fileToSet: string | null }> {
  await assertItem(workspaceId, input.itemId ?? null);
  const created = await db.transaction(async (tx) => {
    const id = createId();
    const number = await takeNextNumber(tx, {
      workspaceId,
      sequenceKey: DRAWING_RECORD_TYPE,
    });
    const [row] = await tx
      .insert(drawingTable)
      .values({
        id,
        workspaceId,
        familyId: id,
        number,
        title: input.title.trim(),
        itemId: input.itemId ?? null,
        revisionLabel: input.revisionLabel?.trim() || null,
        unit: input.unit ?? "mm",
        toleranceClass: input.toleranceClass ?? null,
        createdBy: userId,
      })
      .returning();
    if (!row) throw new Error("The drawing was not saved");
    await drawingHistory(tx, row, userId, "created");
    return { drawing: row, fileToSet: await copySource(tx, row, input.source) };
  });
  announceDrawing(created.drawing, userId, "created");
  return created;
}

/**
 * The next revision, still without a file: setDrawingFile() then compares the
 * new sheet with the balloons of this one.
 */
export async function reviseDrawing(
  drawing: DrawingRow,
  userId: string,
  input: { revisionLabel?: string | null; source?: SourceFile | null },
): Promise<{ drawing: DrawingRow; fileToSet: string | null }> {
  const created = await changeDrawing(drawing, async (tx, current) => {
    if (!current.fileId) throw conflict("Add this revision's file first");
    const open = (await balloonsOf(current.id, tx)).filter(
      (row) => row.state === "proposed",
    ).length;
    if (open > 0) {
      throw conflict(`Check the ${open} open balloons of this revision first`);
    }
    const [row] = await tx
      .insert(drawingTable)
      .values({
        workspaceId: current.workspaceId,
        familyId: current.familyId,
        revision: current.revision + 1,
        number: current.number,
        title: current.title,
        revisionLabel: input.revisionLabel?.trim() || null,
        itemId: current.itemId,
        unit: current.unit,
        toleranceClass: current.toleranceClass,
        createdBy: userId,
      })
      .returning();
    if (!row) throw new Error("The revision was not saved");
    await drawingHistory(tx, row, userId, "revised", {
      from: current.revision,
    });
    return { drawing: row, fileToSet: await copySource(tx, row, input.source) };
  });
  announceDrawing(created.drawing, userId, "revised");
  return created;
}

/** The revision before this one, or null. */
export async function previousRevision(
  drawing: DrawingRow,
  reader: Reader = db,
): Promise<DrawingRow | null> {
  const [row] = await reader
    .select()
    .from(drawingTable)
    .where(
      and(
        eq(drawingTable.familyId, drawing.familyId),
        lt(drawingTable.revision, drawing.revision),
      ),
    )
    .orderBy(desc(drawingTable.revision))
    .limit(1);
  return row ?? null;
}

export async function updateDrawing(
  drawing: DrawingRow,
  userId: string,
  input: Partial<DrawingInput>,
): Promise<DrawingRow> {
  if (input.itemId !== undefined && input.itemId !== drawing.itemId) {
    await assertItem(drawing.workspaceId, input.itemId);
  }
  const values = {
    ...(input.title === undefined ? {} : { title: input.title.trim() }),
    ...(input.itemId === undefined ? {} : { itemId: input.itemId }),
    ...(input.revisionLabel === undefined
      ? {}
      : { revisionLabel: input.revisionLabel?.trim() || null }),
    ...(input.unit === undefined ? {} : { unit: input.unit }),
    ...(input.toleranceClass === undefined
      ? {}
      : { toleranceClass: input.toleranceClass }),
  };
  const saved = await changeDrawing(drawing, async (tx, current) => {
    const [row] = await tx
      .update(drawingTable)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(drawingTable.id, current.id))
      .returning();
    if (!row) throw notFound(DRAWING_NOT_FOUND);
    await drawingHistory(
      tx,
      row,
      userId,
      "updated",
      Object.fromEntries(Object.keys(values).map((key) => [key, true])),
    );
    return row;
  });
  announceDrawing(saved, userId, "updated");
  return saved;
}

/** Whether a plan nobody may change any more shows the drawing. */
async function inActivatedPlan(tx: Reader, drawingId: string) {
  const [row] = await tx
    .select({ id: inspectionPlanTable.id })
    .from(inspectionPlanCharacteristicTable)
    .innerJoin(
      inspectionPlanTable,
      eq(inspectionPlanTable.id, inspectionPlanCharacteristicTable.planId),
    )
    .where(
      and(
        eq(inspectionPlanCharacteristicTable.drawingId, drawingId),
        ne(inspectionPlanTable.status, "draft"),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Deletes the newest revision, unless an activated plan shows it. */
export async function deleteDrawing(drawing: DrawingRow, userId: string) {
  await changeDrawing(drawing, async (tx, current) => {
    if (await inActivatedPlan(tx, current.id)) {
      throw conflict("An inspection plan shows this drawing");
    }
    // Before the files: the row names one of them.
    await tx.delete(drawingTable).where(eq(drawingTable.id, current.id));
    await removeRecordData(tx, {
      workspaceId: current.workspaceId,
      recordType: DRAWING_RECORD_TYPE,
      recordId: current.id,
    });
  });
  announceDrawing(drawing, userId, "deleted");
  return { deleted: true as const };
}

// --- balloons ----------------------------------------------------------------

export type BalloonPlace = { page: number; x: number; y: number };

export type BalloonInput = {
  place?: BalloonPlace | null;
  boxes?: DrawingBox[];
  text?: string;
  name?: string | null;
  feature?: DrawingFeature;
  kind?: "number" | "pass_fail";
  quantity?: number;
  nominal?: number | null;
  lowerLimit?: number | null;
  upperLimit?: number | null;
  unit?: string | null;
  note?: string | null;
};

type BalloonValues = Partial<typeof drawingBalloonTable.$inferInsert>;

/** What of the input is stored; checks its pages against the file's. */
export function balloonValues(
  drawing: DrawingRow,
  input: BalloonInput,
): BalloonValues {
  const pages = drawing.pages.length;
  for (const place of [input.place, ...(input.boxes ?? [])]) {
    if (place && place.page > pages) {
      throw bad(`place.page: the file has ${pages} pages`);
    }
  }
  const text = (value: string | null | undefined) =>
    value === undefined ? undefined : value?.trim() || null;
  const values: BalloonValues = {
    ...(input.place === undefined
      ? {}
      : (input.place ?? { page: null, x: null, y: null })),
    boxes: input.boxes,
    text: input.text?.trim(),
    name: text(input.name),
    feature: input.feature,
    kind: input.kind,
    quantity: input.quantity,
    nominal: input.nominal,
    lowerLimit: input.lowerLimit,
    upperLimit: input.upperLimit,
    unit: text(input.unit),
    note: text(input.note),
  };
  // Pass or fail has no sizes to be inside of.
  if (values.kind === "pass_fail") {
    values.nominal = null;
    values.lowerLimit = null;
    values.upperLimit = null;
  }
  return Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== undefined),
  );
}

/**
 * A balloon given only its callout gets the sizes the callout says, as the
 * screen does when the text is typed. Anything given wins.
 */
function readText(drawing: DrawingRow, input: BalloonInput): BalloonValues {
  const given = [
    input.feature,
    input.kind,
    input.nominal,
    input.lowerLimit,
    input.upperLimit,
    input.unit,
  ].some((value) => value !== undefined);
  const read =
    input.text && !given
      ? parseDimension(input.text, {
          unit: drawing.unit,
          toleranceClass: drawing.toleranceClass,
        })
      : null;
  if (!read) return {};
  return {
    feature: read.feature,
    kind: read.kind,
    quantity: input.quantity ?? read.quantity,
    nominal: read.nominal,
    lowerLimit: read.lower,
    upperLimit: read.upper,
    unit: read.unit,
  };
}

function checkLimits(row: BalloonValues) {
  if (
    row.lowerLimit != null &&
    row.upperLimit != null &&
    row.lowerLimit > row.upperLimit
  ) {
    throw bad("lowerLimit: above the upper limit");
  }
}

export async function assertRoom(
  tx: Reader,
  drawingId: string,
  adding: number,
) {
  const [row] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(drawingBalloonTable)
    .where(eq(drawingBalloonTable.drawingId, drawingId));
  if ((row?.count ?? 0) + adding > MAX_BALLOONS) {
    throw conflict(`A drawing holds ${MAX_BALLOONS} balloons at most`);
  }
}

/** A balloon a person placed: kept from the start. */
export async function addBalloon(
  drawing: DrawingRow,
  userId: string,
  input: BalloonInput,
): Promise<BalloonRow> {
  const saved = await changeDrawing(drawing, async (tx, current) => {
    const values = {
      ...readText(current, input),
      ...balloonValues(current, input),
    };
    checkLimits(values);
    await assertRoom(tx, current.id, 1);
    const [row] = await tx
      .insert(drawingBalloonTable)
      .values({
        ...values,
        workspaceId: current.workspaceId,
        drawingId: current.id,
        key: createId(),
        number: await nextBalloonNumber(tx, current.familyId),
        state: "kept",
        source: "hand",
        createdBy: userId,
      })
      .returning();
    if (!row) throw new Error("The balloon was not saved");
    await touchDrawing(tx, current.id);
    return row;
  });
  announceDrawing(drawing, userId, "balloons");
  return saved;
}

/**
 * Changes a balloon. A number another one has swaps with it, so numbers stay
 * unique without a dead end. Editing a finding does not keep it: that is its
 * own decision.
 */
export async function updateBalloon(
  drawing: DrawingRow,
  userId: string,
  balloonId: string,
  input: BalloonInput & { number?: number },
): Promise<BalloonRow> {
  const saved = await changeDrawing(drawing, async (tx, current) => {
    const rows = await balloonsOf(current.id, tx);
    const before = rows.find((row) => row.id === balloonId);
    if (!before) throw notFound(BALLOON_NOT_FOUND);
    const values = balloonValues(current, input);
    checkLimits({ ...before, ...values });
    if (input.number !== undefined && input.number !== before.number) {
      const holder = rows.find((row) => row.number === input.number);
      if (holder) {
        await tx
          .update(drawingBalloonTable)
          .set({ number: before.number })
          .where(eq(drawingBalloonTable.id, holder.id));
      }
      values.number = input.number;
    }
    const [row] = await tx
      .update(drawingBalloonTable)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(drawingBalloonTable.id, before.id))
      .returning();
    if (!row) throw notFound(BALLOON_NOT_FOUND);
    await touchDrawing(tx, current.id);
    return row;
  });
  announceDrawing(drawing, userId, "balloons");
  return saved;
}

/** What a callout says, without its place, name and note. */
export const balloonFacts = (row: BalloonRow) => ({
  text: row.text,
  feature: row.feature,
  kind: row.kind,
  quantity: row.quantity,
  nominal: row.nominal,
  lowerLimit: row.lowerLimit,
  upperLimit: row.upperLimit,
  unit: row.unit,
});

/** The two versions of a changed balloon, exchanged. */
function swapped(row: BalloonRow, restored: boolean): BalloonValues {
  if (!row.previous) return {};
  const { restored: _, ...before } = row.previous;
  return { ...before, previous: { ...balloonFacts(row), restored } };
}

export type Decision = "accept" | "reject" | "reopen";

/** What a person's decision does to one balloon; null for nothing. */
export function decideBalloon(
  row: BalloonRow,
  decision: Decision,
): BalloonValues | null {
  if (decision === "reopen") {
    // A balloon a person placed has nothing to wait for: it comes back.
    if (row.source === "hand" && !row.change) {
      return row.state === "removed" ? { state: "kept" } : null;
    }
    if (row.state === "proposed") return null;
    return {
      state: "proposed",
      ...(row.previous?.restored ? swapped(row, false) : {}),
    };
  }
  if (row.state !== "proposed") return null;
  const accept = decision === "accept";
  switch (row.change) {
    // "It is gone": yes takes it off, no keeps it.
    case "removed":
      return { state: accept ? "removed" : "kept" };
    // "It changed": yes takes the new sizes, no puts the old ones back.
    case "changed":
      return { state: "kept", ...(accept ? {} : swapped(row, true)) };
    default:
      return { state: accept ? "kept" : "removed" };
  }
}

/** Settles waiting balloons, or puts settled ones back to waiting. */
export async function decideBalloons(
  drawing: DrawingRow,
  userId: string,
  input: Partial<Record<Decision, string[]>>,
) {
  await changeDrawing(drawing, async (tx, current) => {
    const rows = new Map(
      (await balloonsOf(current.id, tx)).map((row) => [row.id, row]),
    );
    const counts: Record<string, number> = {};
    // Reopening first: "take back the removal and keep it" is one call.
    for (const decision of ["reopen", "accept", "reject"] as const) {
      for (const id of new Set(input[decision] ?? [])) {
        const row = rows.get(id);
        if (!row) throw notFound(BALLOON_NOT_FOUND);
        const values = decideBalloon(row, decision);
        if (!values) continue;
        const [saved] = await tx
          .update(drawingBalloonTable)
          .set({ ...values, updatedAt: new Date() })
          .where(eq(drawingBalloonTable.id, id))
          .returning();
        if (saved) rows.set(id, saved);
        counts[decision] = (counts[decision] ?? 0) + 1;
      }
    }
    if (Object.keys(counts).length === 0) return;
    await touchDrawing(tx, current.id);
    await drawingHistory(tx, current, userId, "balloons_checked", counts);
  });
  announceDrawing(drawing, userId, "balloons");
}

/**
 * Makes several balloons one: the target stays with its number, the others
 * are taken off (they can be put back).
 */
export async function mergeIntoBalloon(
  drawing: DrawingRow,
  userId: string,
  targetId: string,
  otherIds: readonly string[],
) {
  await changeDrawing(drawing, async (tx, current) => {
    const rows = await balloonsOf(current.id, tx);
    const target = rows.find((row) => row.id === targetId);
    const wanted = new Set(otherIds.filter((id) => id !== targetId));
    const others = rows.filter((row) => wanted.has(row.id));
    if (!target || others.length !== wanted.size) {
      throw notFound(BALLOON_NOT_FOUND);
    }
    if (others.length === 0) throw bad("otherIds: choose another balloon");
    const merged = mergeBalloons(target, others, {
      unit: current.unit,
      toleranceClass: current.toleranceClass,
    });
    await tx
      .update(drawingBalloonTable)
      .set({
        text: merged.text,
        boxes: merged.boxes,
        quantity: merged.quantity,
        nominal: merged.nominal,
        lowerLimit: merged.lowerLimit,
        upperLimit: merged.upperLimit,
        unit: merged.unit,
        note: merged.note,
        updatedAt: new Date(),
      })
      .where(eq(drawingBalloonTable.id, target.id));
    await tx
      .update(drawingBalloonTable)
      .set({ state: "removed", updatedAt: new Date() })
      .where(inArray(drawingBalloonTable.id, [...wanted]));
    await touchDrawing(tx, current.id);
    await drawingHistory(tx, current, userId, "balloons_merged", {
      into: target.number,
      from: others.map((row) => row.number),
    });
  });
  announceDrawing(drawing, userId, "balloons");
}

/**
 * Takes balloons off the drawing. They stay as "removed", so the delete can
 * be undone and their numbers are not given to other callouts.
 */
export async function removeBalloons(
  drawing: DrawingRow,
  userId: string,
  ids: readonly string[],
) {
  await changeDrawing(drawing, async (tx, current) => {
    const wanted = new Set(ids);
    const rows = (await balloonsOf(current.id, tx)).filter((row) =>
      wanted.has(row.id),
    );
    if (rows.length !== wanted.size) throw notFound(BALLOON_NOT_FOUND);
    await tx
      .update(drawingBalloonTable)
      .set({ state: "removed", updatedAt: new Date() })
      .where(inArray(drawingBalloonTable.id, [...wanted]));
    await touchDrawing(tx, current.id);
    await drawingHistory(tx, current, userId, "balloons_removed", {
      numbers: rows.map((row) => row.number),
    });
  });
  announceDrawing(drawing, userId, "balloons");
}

/**
 * Numbers the balloons 1, 2, 3 by page and reading order, taken-off ones
 * last. Refused on a later revision and once an activated plan shows the
 * drawing: people know those numbers.
 */
export async function renumberBalloons(drawing: DrawingRow, userId: string) {
  await changeDrawing(drawing, async (tx, current) => {
    if (current.revision > 1) {
      throw conflict("A later revision keeps the numbers people know");
    }
    if (await inActivatedPlan(tx, current.id)) {
      throw conflict("An inspection plan shows these numbers");
    }
    const spot = (row: BalloonRow) => {
      const box = row.boxes[0];
      return {
        page: box?.page ?? row.page ?? Number.MAX_SAFE_INTEGER,
        x: box?.x ?? row.x ?? 0,
        // Rows of a thirtieth of the page, each read from left to right.
        line: Math.floor((box ? box.y + box.height / 2 : (row.y ?? 0)) * 30),
      };
    };
    const rows = (await balloonsOf(current.id, tx))
      .map((row) => ({ row, at: spot(row), gone: row.state === "removed" }))
      .sort(
        (a, b) =>
          Number(a.gone) - Number(b.gone) ||
          a.at.page - b.at.page ||
          a.at.line - b.at.line ||
          a.at.x - b.at.x ||
          a.row.number - b.row.number,
      );
    for (const [index, { row }] of rows.entries()) {
      if (row.number === index + 1) continue;
      await tx
        .update(drawingBalloonTable)
        .set({ number: index + 1 })
        .where(eq(drawingBalloonTable.id, row.id));
    }
    // A draft plan's own copy of the numbers follows.
    await tx.execute(sql`
      update ${inspectionPlanCharacteristicTable} c
      set balloon_number = b.number
      from ${drawingBalloonTable} b
      where c.drawing_id = ${current.id} and b.drawing_id = c.drawing_id
        and b.key = c.key`);
    await touchDrawing(tx, current.id);
    await drawingHistory(tx, current, userId, "balloons_renumbered");
  });
  announceDrawing(drawing, userId, "balloons");
}

// --- reading -----------------------------------------------------------------

const itemRef = {
  id: itemTable.id,
  number: itemTable.number,
  name: itemTable.name,
  revision: itemTable.revision,
};

/** Only the newest revision of each drawing. */
export const newestRevision = sql`not exists (select 1 from "drawing" newer where newer.family_id = ${drawingTable.familyId} and newer.revision > ${drawingTable.revision})`;

/** The newest revision of each drawing whose file this role may open. */
export async function listDrawings(
  workspaceId: string,
  query: { q?: string; itemId?: string },
  role: string | null,
) {
  const conditions: (SQL | undefined)[] = [
    eq(drawingTable.workspaceId, workspaceId),
    newestRevision,
  ];
  if (query.itemId) conditions.push(eq(drawingTable.itemId, query.itemId));
  if (query.q?.trim()) {
    const pattern = `%${escapeLikePattern(query.q.trim())}%`;
    conditions.push(
      or(
        ilike(drawingTable.number, pattern),
        ilike(drawingTable.title, pattern),
        ilike(itemTable.number, pattern),
        ilike(itemTable.name, pattern),
      ),
    );
  }
  const count = (state: "kept" | "proposed") =>
    sql<number>`(select count(*)::int from "drawing_balloon" b where b.drawing_id = ${drawingTable.id} and b.state = ${state})`;
  const rows = await db
    .select({
      drawing: drawingTable,
      item: itemRef,
      fileName: recordAttachmentTable.fileName,
      readRoles: itemFileMetaTable.readRoles,
      writeRoles: itemFileMetaTable.writeRoles,
      balloonCount: count("kept"),
      openCount: count("proposed"),
    })
    .from(drawingTable)
    .leftJoin(itemTable, eq(itemTable.id, drawingTable.itemId))
    .leftJoin(
      recordAttachmentTable,
      eq(recordAttachmentTable.id, drawingTable.fileId),
    )
    .leftJoin(
      itemFileMetaTable,
      eq(itemFileMetaTable.fileId, drawingTable.fileId),
    )
    .where(and(...conditions))
    .orderBy(desc(drawingTable.updatedAt), desc(drawingTable.id))
    .limit(500);
  return {
    drawings: rows
      .filter((row) => canReadFile(row, role))
      .map((row) => ({
        id: row.drawing.id,
        number: row.drawing.number,
        title: row.drawing.title,
        revision: row.drawing.revision,
        revisionLabel: row.drawing.revisionLabel,
        item: row.item,
        fileName: row.fileName,
        balloonCount: row.balloonCount,
        openCount: row.openCount,
        updatedAt: row.drawing.updatedAt,
      })),
  };
}

export function balloonView(row: BalloonRow) {
  return {
    id: row.id,
    key: row.key,
    number: row.number,
    state: row.state,
    source: row.source,
    confidence: row.confidence,
    place:
      row.page === null
        ? null
        : { page: row.page, x: row.x as number, y: row.y as number },
    boxes: row.boxes,
    text: row.text,
    name: row.name,
    feature: row.feature,
    kind: row.kind,
    quantity: row.quantity,
    nominal: row.nominal,
    lowerLimit: row.lowerLimit,
    upperLimit: row.upperLimit,
    unit: row.unit,
    note: row.note,
    change: row.change,
    previous: row.previous,
  };
}

export function drawingFileKind(file: { fileName: string; mimeType: string }) {
  if (isModelFileName(file.fileName)) return "model" as const;
  return file.mimeType === "application/pdf" || /\.pdf$/i.test(file.fileName)
    ? ("pdf" as const)
    : ("image" as const);
}

/** A drawing with its balloons, its revisions and the plans that show it. */
export async function drawingDetail(drawingId: string) {
  const drawing = await findDrawing(drawingId);
  if (!drawing) throw notFound(DRAWING_NOT_FOUND);
  const [balloons, revisions, file, items, plans] = await Promise.all([
    balloonsOf(drawing.id),
    db
      .select({
        id: drawingTable.id,
        revision: drawingTable.revision,
        revisionLabel: drawingTable.revisionLabel,
        createdAt: drawingTable.createdAt,
      })
      .from(drawingTable)
      .where(eq(drawingTable.familyId, drawing.familyId))
      .orderBy(desc(drawingTable.revision)),
    drawing.fileId ? loadRecordFile(drawing.workspaceId, drawing.fileId) : null,
    drawing.itemId
      ? db
          .select(itemRef)
          .from(itemTable)
          .where(eq(itemTable.id, drawing.itemId))
          .limit(1)
      : [],
    db
      .select({
        id: inspectionPlanTable.id,
        number: inspectionPlanTable.number,
        name: inspectionPlanTable.name,
        revision: inspectionPlanTable.revision,
        status: inspectionPlanTable.status,
        characteristicCount: sql<number>`count(*)::int`,
      })
      .from(inspectionPlanCharacteristicTable)
      .innerJoin(
        inspectionPlanTable,
        eq(inspectionPlanTable.id, inspectionPlanCharacteristicTable.planId),
      )
      .where(eq(inspectionPlanCharacteristicTable.drawingId, drawing.id))
      .groupBy(inspectionPlanTable.id)
      .orderBy(
        desc(inspectionPlanTable.number),
        desc(inspectionPlanTable.revision),
      ),
  ]);
  return {
    id: drawing.id,
    familyId: drawing.familyId,
    number: drawing.number,
    title: drawing.title,
    revision: drawing.revision,
    revisionLabel: drawing.revisionLabel,
    newest: revisions[0]?.id === drawing.id,
    unit: drawing.unit,
    toleranceClass: drawing.toleranceClass,
    item: items[0] ?? null,
    pages: drawing.pages,
    file: file
      ? {
          id: file.id,
          fileName: file.fileName,
          mimeType: file.mimeType,
          size: Number(file.size),
          kind: drawingFileKind(file),
        }
      : null,
    balloons: balloons.map(balloonView),
    revisions,
    plans,
    createdAt: drawing.createdAt,
    updatedAt: drawing.updatedAt,
  };
}
