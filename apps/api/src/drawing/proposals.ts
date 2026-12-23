import { createId } from "@paralleldrive/cuid2";
import { eq } from "drizzle-orm";
import {
  type DrawingBox,
  drawingBalloonTable,
  drawingTable,
} from "../database/schema";
import { modelProposals } from "../geometry/findings";
import type { RecordFileRow } from "../record-file/service";
import { type PageBox, placeBalloon } from "./callouts";
import { matchRevision } from "./match";
import {
  type DrawingFeature,
  type ParsedDimension,
  parseDimension,
} from "./parse-dimension";
import { drawingFile, readSheet, type Sheet } from "./reading";
import {
  announceDrawing,
  assertRoom,
  type BalloonPlace,
  bad,
  balloonFacts,
  balloonsOf,
  changeDrawing,
  conflict,
  drawingFileKind,
  drawingHistory,
  nextBalloonNumber,
  previousRevision,
  type Transaction,
  touchDrawing,
} from "./service";
import { type BalloonRow, type DrawingRow, MAX_BALLOONS } from "./types";

// Every finder of characteristics hands its list to proposeCharacteristics():
// the file's text layer, the AI, and the tolerances stored in a 3D model. The
// findings wait on the drawing until a person keeps them.

export type Proposal = {
  /** The finder's own id of this finding, so finding again adds nothing. */
  ref?: string | null;
  /** The callout as written; the numbers left out here are read from it. */
  text: string;
  name?: string | null;
  feature?: DrawingFeature;
  kind?: "number" | "pass_fail";
  quantity?: number;
  /** Given numbers win over the text's; null says "not known". */
  nominal?: number | null;
  lowerLimit?: number | null;
  upperLimit?: number | null;
  unit?: string | null;
  note?: string | null;
  /** 0 to 1; low ones are marked for the person who checks. */
  confidence?: number | null;
  /** Where it stands on the sheet; a finding of a 3D model has no place. */
  place?: { page: number; box: PageBox } | null;
};

export type ProposalResult = {
  /** New balloons that wait for a person. */
  added: number;
  /** Balloons of the revision before that say the same. */
  same: number;
  changed: number;
  removed: number;
  /** Found, but on the drawing already (dismissed ones too). */
  known: number;
  /** Found, but past the most balloons a drawing holds. */
  leftOut: number;
};

type Source = "text" | "ai" | "model";
type Facts = ReturnType<typeof balloonFacts>;
type Found = {
  ref: string | null;
  text: string;
  page: number | null;
  box: PageBox | null;
  name: string | null;
  note: string | null;
  confidence: number | null;
  facts: Facts;
};

const share = (value: number) => Math.min(1, Math.max(0, value));

function readProposal(drawing: DrawingRow, proposal: Proposal): Found | null {
  const written = proposal.text.trim().slice(0, 500);
  if (!written) return null;
  const parsed: ParsedDimension | null =
    proposal.feature === "note"
      ? null
      : parseDimension(written, {
          unit: drawing.unit,
          toleranceClass: drawing.toleranceClass,
        });
  const nominal = proposal.nominal ?? parsed?.nominal ?? null;
  // A stated limit belongs with the other stated one, not with a guess.
  const stated =
    proposal.lowerLimit !== undefined || proposal.upperLimit !== undefined;
  let lower = stated ? (proposal.lowerLimit ?? null) : (parsed?.lower ?? null);
  let upper = stated ? (proposal.upperLimit ?? null) : (parsed?.upper ?? null);
  if (lower !== null && upper !== null && lower > upper) {
    [lower, upper] = [upper, lower];
  }
  const kind =
    proposal.kind ??
    parsed?.kind ??
    (nominal !== null || lower !== null || upper !== null
      ? "number"
      : "pass_fail");
  const isNumber = kind === "number";
  const place = proposal.place;
  const onSheet =
    place && place.page >= 1 && place.page <= drawing.pages.length;
  const box = onSheet
    ? {
        x: share(place.box.x),
        y: share(place.box.y),
        width: Math.min(share(place.box.width), 1 - share(place.box.x)),
        height: Math.min(share(place.box.height), 1 - share(place.box.y)),
      }
    : null;
  const text = parsed?.text ?? written;
  return {
    ref: proposal.ref ?? null,
    text,
    page: onSheet ? place.page : null,
    box,
    name: proposal.name?.trim().slice(0, 200) || null,
    note: proposal.note?.trim().slice(0, 2000) || null,
    confidence:
      proposal.confidence === undefined || proposal.confidence === null
        ? null
        : share(proposal.confidence),
    facts: {
      text,
      feature: proposal.feature ?? parsed?.feature ?? "other",
      kind,
      quantity: Math.max(1, proposal.quantity ?? parsed?.quantity ?? 1),
      nominal: isNumber ? nominal : null,
      lowerLimit: isNumber ? lower : null,
      upperLimit: isNumber ? upper : null,
      unit: isNumber ? (proposal.unit ?? parsed?.unit ?? null) : null,
    },
  };
}

const plain = (text: string) => text.replace(/\s+/g, "").toLowerCase();
/** Two readings of one callout are never exactly on each other. */
const SAME_SPOT = 0.025;

/** The box of a balloon's callout; for a placed one, the balloon itself. */
function boxOf(row: BalloonRow): PageBox | null {
  if (row.boxes[0]) return row.boxes[0];
  return row.x === null || row.y === null
    ? null
    : { x: row.x, y: row.y, width: 0, height: 0 };
}

function isKnown(rows: readonly BalloonRow[], found: Found) {
  return rows.some((row) => {
    if (found.ref && row.sourceRef === found.ref) return true;
    if (plain(row.text) !== plain(found.text)) return false;
    if (!found.box) return !found.ref && row.page === null;
    const page = row.boxes[0]?.page ?? row.page;
    const box = boxOf(row);
    if (page !== found.page || !box) return false;
    const x = box.x + box.width / 2 - found.box.x - found.box.width / 2;
    const y = box.y + box.height / 2 - found.box.y - found.box.height / 2;
    // A placed balloon stands beside its callout, not on it.
    return Math.hypot(x, y) < SAME_SPOT * (row.boxes[0] ? 1 : 2.5);
  });
}

type Spots = { box: PageBox; page: number }[];

/** Balloon places beside their callouts, each clear of the ones before. */
function placer(drawing: DrawingRow, rows: BalloonRow[], found: Spots) {
  const taken = rows.flatMap((row) =>
    row.page === null || row.state === "removed"
      ? []
      : [{ page: row.page, x: row.x as number, y: row.y as number }],
  );
  return (page: number, box: PageBox): BalloonPlace => {
    const size = drawing.pages[page - 1];
    const at = placeBalloon(
      box,
      size ? size.width / size.height : 1.4,
      found.filter((entry) => entry.page === page).map((entry) => entry.box),
      taken.filter((entry) => entry.page === page),
    );
    const place = { page, ...at };
    taken.push(place);
    return place;
  };
}

export type ProposeInput = {
  /** As the caller read it; checked again and locked inside. */
  drawing: DrawingRow;
  userId: string;
  source: Source;
  proposals: readonly Proposal[];
  /**
   * The list is everything the finder can see, on these pages (`"all"` for a
   * model): a balloon of the last revision that is not in it is proposed as
   * removed. Leave out for a finder that may have missed some.
   */
  complete?: readonly number[] | "all";
};

/**
 * Puts findings on a drawing as balloons that wait for a person's decision.
 * On a later revision they are compared with its carried balloons first: a
 * match keeps its number. Nothing here touches an inspection plan. The
 * caller has checked that the person may change the drawing.
 */
export async function proposeCharacteristics(
  input: ProposeInput,
): Promise<ProposalResult> {
  const result = await changeDrawing(input.drawing, (tx, drawing) =>
    applyProposals(tx, drawing, input),
  );
  announceDrawing(input.drawing, input.userId, "balloons");
  return result;
}

async function applyProposals(
  tx: Transaction,
  drawing: DrawingRow,
  input: Omit<ProposeInput, "drawing">,
): Promise<ProposalResult> {
  const rows = await balloonsOf(drawing.id, tx);
  let found = input.proposals.flatMap(
    (proposal) => readProposal(drawing, proposal) ?? [],
  );
  const result: ProposalResult = {
    added: 0,
    same: 0,
    changed: 0,
    removed: 0,
    known: 0,
    leftOut: 0,
  };
  const now = new Date();
  const place = placer(
    drawing,
    rows,
    found.flatMap(({ page, box }) => (page && box ? [{ page, box }] : [])),
  );

  // Carried over and not compared yet. One without a text has nothing to
  // compare: a person looks at it.
  const carried = rows.filter(
    (row) => row.change === "check" && row.state === "proposed" && row.text,
  );
  if (carried.length > 0 && found.length > 0) {
    const byId = new Map(carried.map((row) => [row.id, row]));
    const refs = new Map(found.flatMap((f) => (f.ref ? [[f.ref, f]] : [])));
    // The finder's own ids say more than any text.
    const byRef = carried.flatMap((row) => {
      const entry = row.sourceRef ? refs.get(row.sourceRef) : undefined;
      return entry ? [{ id: row.id, found: entry }] : [];
    });
    const paired = new Set(byRef.map((pair) => pair.id));
    const used = new Set(byRef.map((pair) => pair.found));
    const match = matchRevision(
      carried
        .filter((row) => !paired.has(row.id))
        .map((row) => ({
          id: row.id,
          text: row.text,
          page: row.boxes[0]?.page ?? row.page,
          box: boxOf(row),
        })),
      found.filter((entry) => !used.has(entry)),
    );
    const same = [
      ...match.same,
      ...byRef.filter(
        (pair) =>
          plain(pair.found.text) === plain(byId.get(pair.id)?.text ?? ""),
      ),
    ];
    const isSame = new Set(same.map((pair) => pair.id));
    const changed = [
      ...match.changed,
      ...byRef.filter((pair) => !isSame.has(pair.id)),
    ];
    const moved = (row: BalloonRow, entry: Found) => {
      const sourceRef = entry.ref ?? row.sourceRef;
      if (!entry.page || !entry.box) {
        return { page: null, x: null, y: null, boxes: [], sourceRef };
      }
      // The other places of a merged balloon are not followed.
      const boxes: DrawingBox[] = [{ page: entry.page, ...entry.box }];
      const old = row.boxes[0];
      if (!old || row.x === null || row.y === null) {
        return { ...place(entry.page, entry.box), boxes, sourceRef };
      }
      // Beside its callout as a person left it.
      const by = (key: "x" | "y", side: "width" | "height") =>
        (boxes[0] as DrawingBox)[key] +
        (boxes[0] as DrawingBox)[side] / 2 -
        old[key] -
        old[side] / 2;
      return {
        page: entry.page,
        x: share(row.x + by("x", "width")),
        y: share(row.y + by("y", "height")),
        boxes,
        sourceRef,
      };
    };
    for (const { id, found: entry } of same) {
      const row = byId.get(id) as BalloonRow;
      await tx
        .update(drawingBalloonTable)
        .set({
          ...moved(row, entry),
          state: "kept",
          change: null,
          updatedAt: now,
        })
        .where(eq(drawingBalloonTable.id, id));
    }
    for (const { id, found: entry } of changed) {
      const row = byId.get(id) as BalloonRow;
      await tx
        .update(drawingBalloonTable)
        .set({
          ...moved(row, entry),
          ...entry.facts,
          previous: balloonFacts(row),
          change: "changed",
          source: input.source,
          confidence: entry.confidence,
          updatedAt: now,
        })
        .where(eq(drawingBalloonTable.id, id));
    }
    const { complete } = input;
    const gone = match.removed.filter((id) => {
      const page = byId.get(id)?.page;
      return (
        complete === "all" ||
        (page != null && complete?.includes(page) === true)
      );
    });
    for (const id of gone) {
      await tx
        .update(drawingBalloonTable)
        .set({ change: "removed", updatedAt: now })
        .where(eq(drawingBalloonTable.id, id));
    }
    result.same = same.length;
    result.changed = changed.length;
    result.removed = gone.length;
    found = match.added;
  }

  const others = rows.filter((row) => !carried.includes(row));
  const fresh: Found[] = [];
  for (const entry of found) {
    if (isKnown(others, entry)) result.known += 1;
    else fresh.push(entry);
  }
  const room = Math.max(0, MAX_BALLOONS - rows.length);
  result.leftOut = Math.max(0, fresh.length - room);
  const adding = fresh.slice(0, room);
  if (adding.length > 0) {
    const first = await nextBalloonNumber(tx, drawing.familyId);
    await tx.insert(drawingBalloonTable).values(
      adding.map((entry, index) => ({
        ...entry.facts,
        ...(entry.page && entry.box
          ? {
              ...place(entry.page, entry.box),
              boxes: [{ page: entry.page, ...entry.box }],
            }
          : {}),
        workspaceId: drawing.workspaceId,
        drawingId: drawing.id,
        key: createId(),
        number: first + index,
        name: entry.name,
        note: entry.note,
        state: "proposed" as const,
        source: input.source,
        confidence: entry.confidence,
        change: drawing.revision > 1 ? ("added" as const) : null,
        sourceRef: entry.ref,
        createdBy: input.userId,
      })),
    );
  }
  result.added = adding.length;
  if (result.added + result.same + result.changed + result.removed > 0) {
    await touchDrawing(tx, drawing.id);
    await drawingHistory(tx, drawing, input.userId, "balloons_found", {
      source: input.source,
      ...result,
    });
  }
  return result;
}

const fromSheet = (sheet: Sheet): Proposal[] =>
  sheet.callouts.map((callout) => ({
    text: callout.text,
    feature: callout.dimension ? undefined : ("note" as const),
    kind: callout.dimension ? undefined : ("pass_fail" as const),
    confidence: callout.confidence,
    place: { page: callout.page, box: callout.box },
  }));

/** Pages with callouts in their text: what is not there is gone. */
const readPages = (sheet: Sheet) => [
  ...new Set(sheet.callouts.map((callout) => callout.page)),
];

/** What a file says by itself: its text, or the sizes stored in a 3D model. */
async function readFindings(file: RecordFileRow, sheet: Sheet) {
  if (drawingFileKind(file) !== "model") {
    return {
      source: "text" as const,
      proposals: fromSheet(sheet),
      complete: readPages(sheet),
    };
  }
  const proposals = await modelProposals(file.id);
  return {
    source: "model" as const,
    proposals: proposals ?? [],
    // A model without any may only have lost them on export.
    complete: proposals?.length ? ("all" as const) : [],
  };
}

/** Finds the callouts in the file's own text or model. Works without AI. */
export async function proposeFromText(drawing: DrawingRow, userId: string) {
  const file = await drawingFile(drawing);
  const sheet = await readSheet(file, drawing);
  const findings = await readFindings(file, sheet);
  const result = await proposeCharacteristics({ drawing, userId, ...findings });
  return {
    ...result,
    hasText: sheet.hasText || findings.source === "model",
  };
}

/**
 * Shows a file of the drawing's own as its sheet. On a later revision the
 * balloons of the one before come along with their numbers and are compared
 * with the new sheet's text; where that has none they wait as "check".
 */
export async function setDrawingFile(
  drawing: DrawingRow,
  userId: string,
  fileId: string,
): Promise<ProposalResult | null> {
  const file = await drawingFile(drawing, fileId);
  const kind = drawingFileKind(file);
  if (
    kind === "image" &&
    !["image/png", "image/jpeg"].includes(file.mimeType.toLowerCase())
  ) {
    throw bad("fileId: a drawing is a PDF, PNG, JPEG or 3D model file");
  }
  // Outside the transaction: reading a big sheet takes seconds.
  const sheet = await readSheet(file, drawing);
  if (kind !== "model" && sheet.pages.length === 0) {
    throw bad("fileId: the file has no pages");
  }
  const findings = await readFindings(file, sheet);
  const result = await changeDrawing(drawing, async (tx, current) => {
    const rows = await balloonsOf(current.id, tx);
    if (current.fileId && current.fileId !== fileId && rows.length > 0) {
      throw conflict(
        "This drawing has balloons. Make a new revision for another file.",
      );
    }
    const [saved] = await tx
      .update(drawingTable)
      .set({
        fileId,
        pages: sheet.pages,
        toleranceClass: current.toleranceClass ?? sheet.toleranceClass,
        updatedAt: new Date(),
      })
      .where(eq(drawingTable.id, current.id))
      .returning();
    if (!saved) throw new Error("The drawing was not saved");
    await drawingHistory(tx, saved, userId, "file_set", {
      fileName: file.fileName,
    });
    if (rows.length > 0) return null;
    const before = await previousRevision(saved, tx);
    if (!before) return null;
    const carried = (await balloonsOf(before.id, tx)).filter(
      (row) => row.state === "kept",
    );
    if (carried.length === 0) return null;
    await assertRoom(tx, saved.id, carried.length);
    await tx.insert(drawingBalloonTable).values(
      carried.map(({ id: _id, createdAt: _at, updatedAt: _to, ...row }) => {
        const there = row.page !== null && row.page <= sheet.pages.length;
        return {
          ...row,
          ...(there ? {} : { page: null, x: null, y: null }),
          boxes: row.boxes.filter((box) => box.page <= sheet.pages.length),
          drawingId: saved.id,
          state: "proposed" as const,
          change: "check" as const,
          previous: null,
        };
      }),
    );
    return applyProposals(tx, saved, { userId, ...findings });
  });
  announceDrawing(drawing, userId, "file_set");
  return result;
}
