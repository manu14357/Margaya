import { type RefObject, useLayoutEffect, useState } from "react";

/**
 * How many rows of a list wrapped into a column out of sight: a row starts
 * further right than the first one. Counted again when the list resizes.
 */
export function useWrappedRows(
  list: RefObject<HTMLUListElement | null>,
  key: unknown,
) {
  const [wrapped, setWrapped] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the rows; a new set is measured again
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) {
      setWrapped(0);
      return;
    }
    const measure = () => {
      const rows = [...element.children] as HTMLElement[];
      const left = rows[0]?.offsetLeft ?? 0;
      setWrapped(rows.filter((row) => row.offsetLeft > left).length);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [list, key]);
  return wrapped;
}

/**
 * The text size of a card that is `lines` ems high, in a box that is a size
 * container: the screen's own size, or smaller when the card would be cut.
 */
export const fitText = (lines: number) =>
  `clamp(0.5em, ${Math.floor(1000 / lines) / 10}cqh, 1em)`;
