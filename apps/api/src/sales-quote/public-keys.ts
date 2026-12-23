import { HTTPException } from "hono/http-exception";
import type { QuoteSnapshot } from "./snapshot";

// Public pages never show our row ids. Each line of a sent quote is named by
// its place in the snapshot ("L1", "L2" ...) and each of its quantities by
// the line and its place ("L1-1", "L1-2" ...). The snapshot never changes
// after sending, so a key always means the same line; answers send keys and
// they are turned back into ids here, against the snapshot.

export const lineKey = (lineIndex: number) => `L${lineIndex + 1}`;
export const breakKey = (lineIndex: number, breakIndex: number) =>
  `L${lineIndex + 1}-${breakIndex + 1}`;

/** Turns `{ lineKey, breakKey }` pairs into ids; a key not offered is a 400. */
export function idsFromKeys(
  offer: Pick<QuoteSnapshot, "lines">,
  chosen: readonly { lineKey: string; breakKey: string }[],
): { lineId: string; breakId: string }[] {
  return chosen.map(({ lineKey: wantedLine, breakKey: wantedBreak }) => {
    const index = offer.lines.findIndex((_, at) => lineKey(at) === wantedLine);
    const line = offer.lines[index];
    const entry = line?.breaks.find(
      (_, at) => breakKey(index, at) === wantedBreak,
    );
    if (!line || !entry) {
      throw new HTTPException(400, {
        message: `lines: ${wantedLine} ${wantedBreak} was not offered`,
      });
    }
    return { lineId: line.id, breakId: entry.id };
  });
}

/** The key of the quantity taken on a line, from its break id. */
export function takenKey(
  offer: Pick<QuoteSnapshot, "lines">,
  lineIndex: number,
  breakId: string | null | undefined,
): string | null {
  if (!breakId) return null;
  const at = offer.lines[lineIndex]?.breaks.findIndex(
    (entry) => entry.id === breakId,
  );
  return at === undefined || at < 0 ? null : breakKey(lineIndex, at);
}
