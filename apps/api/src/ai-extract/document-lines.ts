import type { Box, DocumentLine, DocumentWord } from "./document-types";

// Words of a page put into lines, and whether they amount to a text layer.

export const union = (boxes: readonly Box[]): Box => {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return {
    x,
    y,
    w: Math.max(...boxes.map((box) => box.x + box.w)) - x,
    h: Math.max(...boxes.map((box) => box.y + box.h)) - y,
  };
};

const clamp = (value: number) => Math.min(1, Math.max(0, value));
export const round = (value: number) => Math.round(value * 100_000) / 100_000;
export const rounded = (box: Box): Box => {
  const x = clamp(box.x);
  const y = clamp(box.y);
  return {
    x: round(x),
    y: round(y),
    w: round(clamp(box.x + box.w) - x),
    h: round(clamp(box.y + box.h) - y),
  };
};

/** Gap between two words that reads as a new column rather than a space. */
const COLUMN_GAP = 1.2;

type Size = { width: number; height: number };

/** The quarter turn most of a page's letters have: a scan put in sideways. */
function pageTurn(words: readonly DocumentWord[]): 0 | 90 | 180 | 270 {
  const letters = new Map<number, number>();
  let all = 0;
  for (const { angle, text } of words) {
    letters.set(angle, (letters.get(angle) ?? 0) + text.length);
    all += text.length;
  }
  const most = ([90, 180, 270] as const).find(
    (angle) => (letters.get(angle) ?? 0) > all / 2,
  );
  return most ?? 0;
}

/** A box as it stands once the page is turned back by `angle`. */
function turnedBack({ x, y, w, h }: Box, angle: number): Box {
  switch (angle) {
    case 90:
      return { x: y, y: 1 - x - w, w: h, h: w };
    case 180:
      return { x: 1 - x - w, y: 1 - y - h, w, h };
    case 270:
      return { x: 1 - y - h, y: x, w: h, h: w };
    default:
      return { x, y, w, h };
  }
}

/**
 * Words put into lines by where they stand, not by the order of the file:
 * a table's cells are often drawn column by column. Upright words with
 * overlapping heights share a line; turned words keep a line of their own.
 * A page that lies on its side is read as it would be held.
 */
export function wordsToLines(
  words: readonly DocumentWord[],
  page: number,
  size: Size,
): DocumentLine[] {
  const angle = pageTurn(words);
  if (angle === 0) return uprightLines(words, page, size);
  const shown = new Map<DocumentWord, DocumentWord>();
  const held = words.map((word) => {
    const turned = {
      ...word,
      box: turnedBack(word.box, angle),
      angle: (word.angle - angle + 360) % 360,
    };
    shown.set(turned, word);
    return turned;
  });
  const lines = groupLines(
    held,
    angle === 180 ? size : { width: size.height, height: size.width },
  );
  // The places stay those of the page as it is shown.
  return lines.map(({ text, words: own }, index) => {
    const originals = own.flatMap((word) => shown.get(word) ?? []);
    return shapeLine(`${page}:${index + 1}`, text, originals);
  });
}

function shapeLine(
  id: string,
  text: string,
  words: readonly DocumentWord[],
): DocumentLine {
  return {
    id,
    text,
    box: rounded(union(words.map((word) => word.box))),
    words: words.map((word) => ({ ...word, box: rounded(word.box) })),
  };
}

const uprightLines = (
  words: readonly DocumentWord[],
  page: number,
  size: Size,
) =>
  groupLines(words, size).map(({ text, words: own }, index) =>
    shapeLine(`${page}:${index + 1}`, text, own),
  );

function groupLines(
  words: readonly DocumentWord[],
  size: Size,
): { text: string; words: DocumentWord[] }[] {
  type Row = { words: DocumentWord[]; top: number; bottom: number };
  const rows: Row[] = [];
  const upright = words
    .filter((word) => word.angle === 0)
    .sort((a, b) => a.box.y + a.box.h / 2 - (b.box.y + b.box.h / 2));
  for (const word of upright) {
    const middle = word.box.y + word.box.h / 2;
    const row = rows
      .slice(-4)
      .find((entry) => middle > entry.top && middle < entry.bottom);
    if (row) {
      row.words.push(word);
      // The first word sets the height; a taller neighbour must not make
      // the row swallow the next one.
    } else {
      const inset = word.box.h * 0.2;
      rows.push({
        words: [word],
        top: word.box.y + inset,
        bottom: word.box.y + word.box.h - inset,
      });
    }
  }
  const lines: { words: DocumentWord[]; y: number; x: number }[] = rows.map(
    (row) => {
      const sorted = row.words.sort((a, b) => a.box.x - b.box.x);
      const box = union(sorted.map((word) => word.box));
      return { words: sorted, y: box.y, x: box.x };
    },
  );
  let turned: DocumentWord[] = [];
  const flush = () => {
    if (turned.length === 0) return;
    const box = union(turned.map((word) => word.box));
    lines.push({ words: turned, y: box.y, x: box.x });
    turned = [];
  };
  for (const word of words.filter((entry) => entry.angle !== 0)) {
    const last = turned.at(-1);
    if (last) {
      // Neighbours in the file that also stand next to each other.
      const reach = Math.max(
        Math.min(last.box.w * size.width, last.box.h * size.height),
        Math.min(word.box.w * size.width, word.box.h * size.height),
      );
      const gapX =
        Math.max(last.box.x, word.box.x) -
        Math.min(last.box.x + last.box.w, word.box.x + word.box.w);
      const gapY =
        Math.max(last.box.y, word.box.y) -
        Math.min(last.box.y + last.box.h, word.box.y + word.box.h);
      if (
        last.angle !== word.angle ||
        gapX * size.width > reach ||
        gapY * size.height > reach
      ) {
        flush();
      }
    }
    turned.push(word);
  }
  flush();
  return lines
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((line) => {
      let text = "";
      for (const [at, word] of line.words.entries()) {
        const before = line.words[at - 1];
        if (before) {
          const gap = (word.box.x - before.box.x - before.box.w) * size.width;
          const height = word.box.h * size.height;
          text += word.angle === 0 && gap > height * COLUMN_GAP ? "   " : " ";
        }
        text += word.text;
      }
      return { text, words: line.words };
    });
}

/** Fewer letters than this is a scanner's stamp or a page number. */
const USEFUL_CHARS = 25;

/** Whether the text layer holds more than a stray mark. */
export function hasUsefulText(lines: readonly DocumentLine[]): boolean {
  let letters = 0;
  for (const line of lines) {
    // Private-use and replacement characters: a font without a character map.
    letters += line.text.replace(/[\s\p{Co}\p{Cn}\uFFFD]/gu, "").length;
    if (letters >= USEFUL_CHARS) return true;
  }
  return false;
}
