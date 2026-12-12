import { addDays } from "./zoned";

// The board whose columns are days: every open order in the column of its
// due date. Dropping a card on a day gives the order that date.

export type DatedOrder = {
  id: string;
  number: string;
  dueDate: string | null;
};

export const EARLIER = "earlier";
export const LATER = "later";
export const NO_DATE = "none";

export type DateColumn<T> = {
  /** A day, or one of the names above. */
  id: string;
  orders: T[];
  /** The due date a drop here sets; undefined where none can be read off it. */
  sets?: string | null;
};

const byDate = (a: DatedOrder, b: DatedOrder) =>
  (a.dueDate ?? "").localeCompare(b.dueDate ?? "") ||
  a.number.localeCompare(b.number, undefined, { numeric: true });

/**
 * Seven days from `first`, what is due before and after them, and what has
 * no date. A closed day is left out unless something is due on it, and so
 * are "earlier" and "later" while they are empty.
 */
export function dateColumns<T extends DatedOrder>(
  orders: readonly T[],
  first: string,
  isOpen: (day: string) => boolean,
): DateColumn<T>[] {
  const sorted = [...orders].sort(byDate);
  const days = Array.from({ length: 7 }, (_, index) => addDays(first, index));
  const end = addDays(first, 7);
  const before = sorted.filter(({ dueDate }) => dueDate && dueDate < first);
  const after = sorted.filter(({ dueDate }) => dueDate && dueDate >= end);
  return [
    ...(before.length > 0 ? [{ id: EARLIER, orders: before }] : []),
    ...days.flatMap((day) => {
      const due = sorted.filter(({ dueDate }) => dueDate === day);
      return due.length > 0 || isOpen(day)
        ? [{ id: day, orders: due, sets: day }]
        : [];
    }),
    ...(after.length > 0 ? [{ id: LATER, orders: after }] : []),
    {
      id: NO_DATE,
      orders: sorted.filter(({ dueDate }) => !dueDate),
      sets: null,
    },
  ];
}

/** The date a drop gives; undefined when it changes nothing. */
export function droppedDate<T extends DatedOrder>(
  columns: readonly DateColumn<T>[],
  orderId: string,
  columnId: string,
): string | null | undefined {
  const to = columns.find(({ id }) => id === columnId);
  const order = columns
    .flatMap(({ orders }) => orders)
    .find(({ id }) => id === orderId);
  if (!order || to?.sets === undefined || to.sets === order.dueDate) {
    return undefined;
  }
  return to.sets;
}
