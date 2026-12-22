import { nameKey } from "../supplier/names";

// How alike two texts are, for listing the likeliest records first. It only
// orders candidates: a match on its own needs an equal number, tax ID, email
// address or name.

/** A number or code without case and punctuation: "AB-10.2" is "ab102". */
export const codeKey = (text: string | null | undefined) =>
  (text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");

export const words = (text: string): string[] => [
  ...new Set(
    text
      .normalize("NFKD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length > 1),
  ),
];

const alike = (a: string, b: string) =>
  a === b ||
  (a.length > 3 && b.length > 3 && (a.startsWith(b) || b.startsWith(a)));

/** 0 (nothing shared) to 1 (the same words). */
export function similarity(left: string, right: string): number {
  const [a, b] = [words(left), words(right)];
  if (a.length === 0 || b.length === 0) return 0;
  const shared = a.filter((word) => b.some((other) => alike(word, other)));
  return (2 * shared.length) / (a.length + b.length);
}

export const nameSimilarity = (left: string, right: string) =>
  similarity(nameKey(left), nameKey(right));

/** The best `limit` of `entries` that share anything with `text`. */
export function mostAlike<T>(
  entries: readonly T[],
  score: (entry: T) => number,
  limit: number,
): T[] {
  return entries
    .map((entry) => ({ entry, score: score(entry) }))
    .filter((scored) => scored.score > 0.2)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ entry }) => entry);
}
