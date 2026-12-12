import {
  type CollisionDetection,
  closestCenter,
  type KeyboardCoordinateGetter,
  KeyboardSensor,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";

// The parts every board of columns shares, whatever its columns are: work
// centers, statuses or days.

type Rect = { left: number; top: number; width: number; height: number };

const ARROWS: Record<string, readonly [x: number, y: number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** The place an arrow key goes to: the nearest one straight that way. */
export function placeTowards<T extends Rect>(
  key: string,
  from: Rect,
  places: readonly T[],
): T | null {
  const way = ARROWS[key];
  if (!way) return null;
  const center = (rect: Rect) =>
    [rect.left + rect.width / 2, rect.top + rect.height / 2] as const;
  const [x, y] = center(from);
  let best: { place: T; apart: number } | null = null;
  for (const place of places) {
    const [px, py] = center(place);
    const along = (px - x) * way[0] + (py - y) * way[1];
    const aside = Math.abs((px - x) * way[1]) + Math.abs((py - y) * way[0]);
    if (along < 1) continue;
    // Straight on beats nearer but off to the side.
    const apart = along + aside * 4;
    if (!best || apart < best.apart) best = { place, apart };
  }
  return best?.place ?? null;
}

/**
 * Arrow keys between drop places, for cards whose order in a place is fixed:
 * a key goes to the next column, or cell, that way.
 */
export const placeCoordinates: KeyboardCoordinateGetter = (
  event,
  { context: { droppableContainers, droppableRects, over, collisionRect } },
) => {
  if (!(event.code in ARROWS)) return undefined;
  event.preventDefault();
  const here = (over && droppableRects.get(over.id)) ?? collisionRect;
  if (!here) return undefined;
  const to = placeTowards(
    event.code,
    here,
    droppableContainers.getEnabled().flatMap(({ id }) => {
      const rect = droppableRects.get(id);
      return rect && id !== over?.id ? [rect] : [];
    }),
  );
  return to ? { x: to.left + 4, y: to.top + 4 } : undefined;
};

/** The place under the pointer; the nearest one for keys. */
export const placeUnder: CollisionDetection = (args) => {
  const under = pointerWithin(args);
  return under.length > 0 || args.pointerCoordinates
    ? under
    : closestCenter(args);
};

/** Drags by mouse, by a long press, and by keys. */
export function useBoardSensors(
  coordinateGetter: KeyboardCoordinateGetter = sortableKeyboardCoordinates,
  /** Space alone, where Enter opens what is dragged. */
  pickUp: readonly string[] = ["Space", "Enter"],
) {
  return useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 250, tolerance: 10 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter,
      keyboardCodes: {
        start: [...pickUp],
        cancel: ["Escape"],
        end: ["Space", "Enter", "Tab"],
      },
    }),
  );
}

/** The row of columns: it scrolls sideways and snaps on phones. */
export function BoardColumns({
  label,
  children,
  ...props
}: ComponentProps<"section"> & { label: string }) {
  return (
    <section
      aria-label={label}
      className="min-h-80 flex-1 snap-x snap-mandatory overflow-x-auto overscroll-x-contain md:snap-none"
      {...props}
    >
      <div className="flex h-full min-w-max gap-2 p-2 md:gap-3 md:p-3">
        {children}
      </div>
    </section>
  );
}

/** One column: its name, how many cards it has, and the cards. */
export function BoardColumn({
  name,
  count,
  badge,
  aside,
  className,
  children,
  ...props
}: Omit<ComponentProps<"section">, "name"> & {
  name: string;
  count: number;
  badge?: ReactNode;
  /** At the end of the header. */
  aside?: ReactNode;
}) {
  return (
    <section
      aria-label={name}
      className={cn(
        "flex h-full min-h-0 w-[calc(100vw-2.5rem)] max-w-[296px] shrink-0 snap-start scroll-ms-2 flex-col rounded-xl bg-muted/50 md:w-[280px] lg:w-[296px] dark:bg-card/60",
        className,
      )}
      {...props}
    >
      <header className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-sm">
        <h2 className="min-w-0 break-words font-medium">{name}</h2>
        <span className="text-muted-foreground tabular-nums">{count}</span>
        {badge}
        {aside && <span className="ms-auto flex items-center">{aside}</span>}
      </header>
      {children}
    </section>
  );
}

/** The list inside a column, lit while a card is over it. */
export const BOARD_LIST =
  "flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-y-contain rounded-b-xl px-1.5 pb-2";
