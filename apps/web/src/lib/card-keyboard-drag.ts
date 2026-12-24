import {
  type CollisionDetection,
  closestCenter,
  closestCorners,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";

type Box = { left: number; top: number; width: number; height: number };

const middle = (box: Box) => ({
  x: box.left + box.width / 2,
  y: box.top + box.height / 2,
});
const holds = (outer: Box, inner: Box) => {
  const { x, y } = middle(inner);
  return (
    outer !== inner &&
    outer.height >= inner.height &&
    x > outer.left &&
    x < outer.left + outer.width &&
    y > outer.top &&
    y < outer.top + outer.height
  );
};

/** How far a neighbour's edge must be to count as the next place. */
const STEP = 4;

/**
 * Where an arrow key takes a dragged card: up and down to the next card (or
 * empty group) in its column, sideways to the card at the same height in the
 * next column, or into that column when it is empty. Undefined at the edge.
 */
export function nextCardPlace(
  key: string,
  card: Box,
  droppables: readonly Box[],
): { x: number; y: number } | undefined {
  // Cards, and columns without any: a filled column is reached by its cards.
  const places = droppables.filter(
    (box) => !droppables.some((other) => holds(box, other)),
  );
  const at = middle(card);
  let best: Box | undefined;
  if (key === "ArrowDown" || key === "ArrowUp") {
    const sign = key === "ArrowDown" ? 1 : -1;
    for (const box of places) {
      const away = (box.top - card.top) * sign;
      if (away <= STEP || at.x < box.left || at.x > box.left + box.width) {
        continue;
      }
      if (!best || away < (best.top - card.top) * sign) best = box;
    }
  } else if (key === "ArrowRight" || key === "ArrowLeft") {
    const sign = key === "ArrowRight" ? 1 : -1;
    const beside = places.filter(
      (box) => (middle(box).x - at.x) * sign > card.width / 2,
    );
    const nearest = Math.min(
      ...beside.map((box) => Math.abs(middle(box).x - at.x)),
    );
    for (const box of beside) {
      if (Math.abs(middle(box).x - at.x) > nearest + card.width / 2) continue;
      const off = Math.abs(middle(box).y - at.y);
      if (!best || off < Math.abs(middle(best).y - at.y)) best = box;
    }
  }
  // Centred on the place, which is how `cardCollision` tells where it is.
  return best
    ? {
        x: middle(best).x - card.width / 2,
        y: middle(best).y - card.height / 2,
      }
    : undefined;
}

/** One place per arrow key, where dnd-kit's default moves 25 pixels. */
export const cardKeyboardCoordinates: KeyboardCoordinateGetter = (
  event,
  { context: { collisionRect, droppableContainers, droppableRects } },
) => {
  if (!event.code.startsWith("Arrow") || !collisionRect) return undefined;
  event.preventDefault();
  return nextCardPlace(
    event.code,
    collisionRect,
    droppableContainers.getEnabled().flatMap(({ id }) => {
      const rect = droppableRects.get(id);
      return rect ? [rect] : [];
    }),
  );
};

/** The nearest corners under a pointer; the place itself with the keyboard. */
export const cardCollision: CollisionDetection = (args) =>
  args.pointerCoordinates ? closestCorners(args) : closestCenter(args);
