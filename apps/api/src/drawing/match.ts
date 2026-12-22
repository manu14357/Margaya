import type { PageBox } from "./callouts";
import { normalizeCallout } from "./parse-dimension";

// Compares the balloons of a drawing's last revision with the callouts read
// from the new sheet, by text and by place. A number stays with its callout
// as long as either still tells which one it is; a person confirms the rest.

export type OldCallout = {
  id: string;
  text: string;
  page: number | null;
  /** The callout's box; null when only the balloon was placed. */
  box: PageBox | null;
};

/** What was read; the callouts of a 3D model have no place on a sheet. */
export type NewCallout = {
  text: string;
  page: number | null;
  box: PageBox | null;
};

export type RevisionMatch<T extends NewCallout> = {
  /** Same text: it only moved, if at all. */
  same: { id: string; found: T }[];
  /** Same place, other text. */
  changed: { id: string; found: T }[];
  /** Not among what was read. */
  removed: string[];
  added: T[];
};

/** Farther than this share of the page, a different text is another callout. */
const SAME_PLACE = 0.04;

const textKey = (text: string) =>
  normalizeCallout(text).replace(/\s+/g, "").toLowerCase();

const middle = (box: PageBox) => ({
  x: box.x + box.width / 2,
  y: box.y + box.height / 2,
});

const move = (from: PageBox, to: PageBox) => {
  const a = middle(from);
  const b = middle(to);
  return { x: b.x - a.x, y: b.y - a.y };
};

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

export function matchRevision<T extends NewCallout>(
  old: readonly OldCallout[],
  found: readonly T[],
): RevisionMatch<T> {
  const freeOld = new Set(old);
  const freeNew = new Set(found);
  const same: RevisionMatch<T>["same"] = [];
  const changed: RevisionMatch<T>["changed"] = [];

  type Pair = { from: OldCallout; to: T; distance: number };
  const take = (pairs: Pair[], into: RevisionMatch<T>["same"]) => {
    const taken: Pair[] = [];
    for (const pair of pairs.sort((a, b) => a.distance - b.distance)) {
      if (!freeOld.has(pair.from) || !freeNew.has(pair.to)) continue;
      freeOld.delete(pair.from);
      freeNew.delete(pair.to);
      into.push({ id: pair.from.id, found: pair.to });
      taken.push(pair);
    }
    return taken;
  };
  const distance = (from: OldCallout, to: T, shift = { x: 0, y: 0 }) => {
    const otherPage = from.page === to.page ? 0 : 2;
    if (!from.box || !to.box) return 1 + otherPage;
    const { x, y } = move(from.box, to.box);
    return Math.hypot(x - shift.x, y - shift.y) + otherPage;
  };

  const byText = new Map<string, T[]>();
  for (const entry of found) {
    const key = textKey(entry.text);
    byText.set(key, [...(byText.get(key) ?? []), entry]);
  }
  const samePairs = take(
    old.flatMap((from) =>
      from.text
        ? (byText.get(textKey(from.text)) ?? []).map((to) => ({
            from,
            to,
            distance: distance(from, to),
          }))
        : [],
    ),
    same,
  );

  // The whole view may have moved on the sheet: what stayed the same says by
  // how much, so a changed size beside it is still found.
  const moves = samePairs.flatMap(({ from, to }) =>
    from.box && to.box && from.page === to.page ? [move(from.box, to.box)] : [],
  );
  const shift = {
    x: median(moves.map(({ x }) => x)),
    y: median(moves.map(({ y }) => y)),
  };
  take(
    [...freeOld].flatMap((from) =>
      [...freeNew].flatMap((to) => {
        if (!from.box || !to.box || from.page !== to.page) return [];
        const near = Math.min(distance(from, to), distance(from, to, shift));
        return near <= SAME_PLACE ? [{ from, to, distance: near }] : [];
      }),
    ),
    changed,
  );
  return {
    same,
    changed,
    removed: [...freeOld].map((entry) => entry.id),
    added: [...freeNew],
  };
}
