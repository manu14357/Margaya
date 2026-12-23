import {
  type ParsedDimension,
  type ParseOptions,
  parseDimension,
} from "./parse-dimension";
import { type ToleranceClass, toleranceClassIn } from "./tolerances";

// Finds the callouts among the positioned pieces of text of one page.
// Drawing programs write a callout in several pieces ("25.4", "+0.1" above
// "-0"), so pieces are first put together the way a person reads them.

/** A piece of text and its box, in one unit, measured from the top left. */
export type TextPiece = {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Reading direction in degrees, clockwise; 0 is left to right. */
  angle?: number;
};

/** A box as shares (0 to 1) of the page's width and height. */
export type PageBox = { x: number; y: number; width: number; height: number };

export type FoundCallout = {
  box: PageBox;
  text: string;
  /** Null for a note: a sentence of the drawing's list of notes. */
  dimension: ParsedDimension | null;
  confidence: number;
};

export type PageReading = {
  callouts: FoundCallout[];
  /** The general tolerance class the page names. */
  toleranceClass: ToleranceClass | null;
};

/** A piece in its own reading direction: along the line, and across it. */
type Run = {
  text: string;
  along: number;
  across: number;
  length: number;
  size: number;
  /** Its box on the page. */
  left: number;
  top: number;
  right: number;
  bottom: number;
};

const TOLERANCE_PART = /^[+\-−–]\s*(?:\d+(?:[.,]\d+)?|[.,]\d+)°?$/;
const ZERO_PART = /^0(?:[.,]0+)?°?$/;
const isTolerance = (text: string) =>
  TOLERANCE_PART.test(text) || ZERO_PART.test(text);

const TITLE_WORDS =
  /^(?:scale|drawn|checked|approved|sheet|title|dwg|drawing|date|size|weight|rev|material|ma(?:ß|ss)stab|gezeichnet|datum|blatt|échelle|feuille|escala|fecha)\b/i;
const NOTES_HEADING =
  /^(?:general\s+)?(?:notes?|hinweise?|notas?|remarques?|note\s+generali)\s*:?$/i;
const NOTE_LINE = /^(\d{1,2})\s*[.):-]\s*(\S.{3,})$/;

function rightAngle(angle: number | undefined): 0 | 90 | 180 | 270 | null {
  const turned = (((angle ?? 0) % 360) + 360) % 360;
  for (const value of [0, 90, 180, 270] as const) {
    if (Math.abs(turned - value) <= 3) return value;
  }
  return Math.abs(turned - 360) <= 3 ? 0 : null;
}

function toRun(piece: TextPiece, angle: 0 | 90 | 180 | 270): Run {
  const { x, y, width, height } = piece;
  const box = { left: x, top: y, right: x + width, bottom: y + height };
  const text = piece.text.trim();
  switch (angle) {
    case 0:
      return {
        text,
        along: x,
        across: y + height / 2,
        length: width,
        size: height,
        ...box,
      };
    case 180:
      return {
        text,
        along: -(x + width),
        across: -(y + height / 2),
        length: width,
        size: height,
        ...box,
      };
    case 90:
      return {
        text,
        along: y,
        across: -(x + width / 2),
        length: height,
        size: width,
        ...box,
      };
    default:
      return {
        text,
        along: -(y + height),
        across: x + width / 2,
        length: height,
        size: width,
        ...box,
      };
  }
}

function join(a: Run, b: Run, text: string): Run {
  const along = Math.min(a.along, b.along);
  return {
    text,
    along,
    across: a.size >= b.size ? a.across : b.across,
    length: Math.max(a.along + a.length, b.along + b.length) - along,
    size: Math.max(a.size, b.size),
    left: Math.min(a.left, b.left),
    top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right),
    bottom: Math.max(a.bottom, b.bottom),
  };
}

/** "+0.1" above "-0" become one piece, centred between the two. */
function stackTolerances(runs: Run[]): Run[] {
  const parts = runs
    .filter((run) => isTolerance(run.text))
    .sort((a, b) => a.across - b.across);
  const used = new Set<Run>();
  const stacked: Run[] = [];
  for (const upper of parts) {
    if (used.has(upper)) continue;
    const lower = parts.find(
      (run) =>
        run !== upper &&
        !used.has(run) &&
        run.across - upper.across > upper.size * 0.4 &&
        run.across - upper.across < upper.size * 1.9 &&
        Math.abs(run.along - upper.along) < upper.size * 1.6 &&
        // Two bare zeros above each other are no tolerance.
        (/[+\-−–]/.test(run.text) || /[+\-−–]/.test(upper.text)),
    );
    if (!lower) continue;
    used.add(upper);
    used.add(lower);
    const sign = (text: string) => (/^[+\-−–]/.test(text) ? text : `+${text}`);
    stacked.push({
      ...join(upper, lower, `${sign(upper.text)}/${sign(lower.text)}`),
      across: (upper.across + lower.across) / 2,
    });
  }
  return [...runs.filter((run) => !used.has(run)), ...stacked];
}

/** Pieces that follow each other on one line, as whole lines. */
function toLines(runs: Run[]): Run[] {
  const rest = [...runs].sort((a, b) => a.along - b.along);
  const lines: Run[] = [];
  for (const run of rest) {
    const line = lines.find((candidate) => {
      const size = Math.max(candidate.size, run.size);
      const gap = run.along - (candidate.along + candidate.length);
      const tolerance = /^[+±\-−–]/.test(run.text);
      return (
        Math.abs(candidate.across - run.across) <
          size * (tolerance ? 0.6 : 0.35) &&
        gap > -size * 0.5 &&
        gap < size * (tolerance ? 1.6 : 0.95) &&
        Math.min(candidate.size, run.size) > size * 0.4
      );
    });
    if (!line) {
      lines.push({ ...run });
      continue;
    }
    const gap = run.along - (line.along + line.length);
    const space = gap > run.size * 0.12 || /^[+±]/.test(run.text) ? " " : "";
    Object.assign(line, join(line, run, `${line.text}${space}${run.text}`));
  }
  return lines;
}

function inTitleBlock(
  line: Run,
  titles: Run[],
  page: { width: number; height: number },
) {
  return titles.some(
    (title) =>
      Math.abs(line.left - title.left) < page.width * 0.12 &&
      Math.abs(line.top - title.top) < page.height * 0.05,
  );
}

/**
 * The callouts of a page in reading order. A size without a tolerance counts
 * only where a drawing has sizes: not in the border's zone letters and not
 * in the title block.
 */
export function findCallouts(
  pieces: readonly TextPiece[],
  page: { width: number; height: number },
  options: ParseOptions = {},
): PageReading {
  const byAngle = new Map<0 | 90 | 180 | 270, Run[]>();
  for (const piece of pieces) {
    if (!piece.text.trim() || !(piece.width > 0) || !(piece.height > 0))
      continue;
    const angle = rightAngle(piece.angle);
    // Slanted text keeps its own box and is read as it is.
    const list = byAngle.get(angle ?? 0) ?? [];
    list.push(toRun(piece, angle ?? 0));
    byAngle.set(angle ?? 0, list);
  }
  const lines = [...byAngle.values()].flatMap((runs) =>
    toLines(stackTolerances(runs)),
  );
  const toleranceClass =
    lines.map((line) => toleranceClassIn(line.text)).find(Boolean) ?? null;
  const parseOptions = {
    ...options,
    toleranceClass: options.toleranceClass ?? toleranceClass,
  };
  const titles = lines.filter((line) => TITLE_WORDS.test(line.text));
  const headings = lines.filter((line) => NOTES_HEADING.test(line.text));
  const boxOf = (line: Run): PageBox => ({
    x: line.left / page.width,
    y: line.top / page.height,
    width: (line.right - line.left) / page.width,
    height: (line.bottom - line.top) / page.height,
  });
  const callouts: FoundCallout[] = [];
  for (const line of lines) {
    const note = NOTE_LINE.exec(line.text);
    const listed =
      note &&
      headings.some(
        (heading) =>
          line.top > heading.top &&
          line.top - heading.top < page.height * 0.35 &&
          Math.abs(line.left - heading.left) < page.width * 0.08,
      );
    if (listed && !toleranceClassIn(line.text)) {
      callouts.push({
        box: boxOf(line),
        text: (note[2] as string).trim().slice(0, 500),
        dimension: null,
        confidence: 0.7,
      });
      continue;
    }
    const dimension = parseDimension(line.text, parseOptions);
    if (!dimension || dimension.reference) continue;
    if (dimension.confidence < 0.7) {
      const box = boxOf(line);
      const onBorder =
        box.x < 0.035 ||
        box.y < 0.035 ||
        box.x + box.width > 0.965 ||
        box.y + box.height > 0.965;
      if (onBorder || inTitleBlock(line, titles, page)) continue;
    }
    callouts.push({
      box: boxOf(line),
      text: dimension.text,
      dimension,
      confidence: dimension.confidence,
    });
  }
  return { callouts: inReadingOrder(callouts), toleranceClass };
}

/** Rows from top to bottom, each from left to right. */
export function inReadingOrder<T extends { box: PageBox }>(found: T[]): T[] {
  const rows: { y: number; entries: T[] }[] = [];
  const middle = (entry: T) => entry.box.y + entry.box.height / 2;
  for (const entry of [...found].sort((a, b) => middle(a) - middle(b))) {
    const row = rows.at(-1);
    if (row && middle(entry) - row.y < 0.035) row.entries.push(entry);
    else rows.push({ y: middle(entry), entries: [entry] });
  }
  return rows.flatMap((row) => row.entries.sort((a, b) => a.box.x - b.box.x));
}

type Point = { x: number; y: number };

/**
 * Where a balloon goes: beside its callout, on the first side that covers
 * neither text nor another balloon. `aspect` is the page's width by height.
 */
export function placeBalloon(
  box: PageBox,
  aspect: number,
  texts: readonly PageBox[],
  taken: readonly Point[],
): Point {
  const radius = 0.012;
  const across = radius;
  const down = radius * aspect;
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const spots: Point[] = [];
  for (const step of [1.6, 3.2, 5]) {
    spots.push(
      { x: box.x - across * step, y: centre.y },
      { x: box.x + box.width + across * step, y: centre.y },
      { x: centre.x, y: box.y - down * step },
      { x: centre.x, y: box.y + box.height + down * step },
      { x: box.x - across * step, y: box.y - down * step },
      {
        x: box.x + box.width + across * step,
        y: box.y + box.height + down * step,
      },
    );
  }
  const inside = (spot: Point) =>
    spot.x > across &&
    spot.x < 1 - across &&
    spot.y > down &&
    spot.y < 1 - down;
  const free = (spot: Point) =>
    texts.every(
      (text) =>
        spot.x + across < text.x ||
        spot.x - across > text.x + text.width ||
        spot.y + down < text.y ||
        spot.y - down > text.y + text.height,
    ) &&
    taken.every(
      (other) =>
        Math.abs(other.x - spot.x) > across * 2 ||
        Math.abs(other.y - spot.y) > down * 2,
    );
  const spot =
    spots.find((candidate) => inside(candidate) && free(candidate)) ??
    spots.find(inside) ??
    centre;
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  return { x: clamp(spot.x), y: clamp(spot.y) };
}
