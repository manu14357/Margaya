// The pure geometry of hints: where the numbered markers sit and where the
// card goes, so neither covers the control nor leaves the screen.

export type Rect = { top: number; left: number; width: number; height: number };
export type Size = { width: number; height: number };
export type Point = { top: number; left: number };

/** Below this width the card is a sheet at the top or bottom edge. */
export const PHONE_WIDTH = 640;
/** A marker's side. */
export const MARKER = 24;
/** How far a marker laps over the edge of its control. */
const LAP = 5;
/** Taller than this, a control is an area: its marker sits on its corner. */
const AREA_HEIGHT = 64;
/** Wider than this, the marker hangs near the start, not in the middle. */
const WIDE = 260;
const EDGE = 4;
const GAP = 10;
const MARGIN = 8;
/** How far the card starts before its marker's middle. */
const LEAD = 28;

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(value, Math.max(min, max)));

/**
 * Each control's marker, in order: hanging from the lower edge of a button
 * or a row (from the upper edge at the foot of the screen), on the start
 * corner of a large area. Markers that would touch step aside.
 */
export function placeMarkers(
  controls: readonly (Rect | null)[],
  viewport: Size,
  rtl = false,
): (Point | null)[] {
  const placed: Point[] = [];
  return controls.map((control) => {
    if (!control) return null;
    const area = control.height > AREA_HEIGHT;
    const fromStart = area ? 0 : 12;
    const left =
      !area && control.width <= WIDE
        ? control.left + control.width / 2 - MARKER / 2
        : rtl
          ? control.left + control.width - MARKER - fromStart
          : control.left + fromStart;
    const bottom = control.top + control.height;
    let top = area ? control.top - MARKER / 2 : bottom - LAP;
    if (!area && top + MARKER > viewport.height - EDGE) {
      top = control.top - MARKER + LAP;
    }
    const spot = {
      top: clamp(top, EDGE, viewport.height - MARKER - EDGE),
      left: clamp(left, EDGE, viewport.width - MARKER - EDGE),
    };
    const touches = () =>
      placed.some(
        (other) =>
          Math.abs(other.left - spot.left) < MARKER + 2 &&
          Math.abs(other.top - spot.top) < MARKER + 2,
      );
    let step = rtl ? -(MARKER + 4) : MARKER + 4;
    for (let tries = 0; tries < 8 && touches(); tries++) {
      const next = spot.left + step;
      if (next < EDGE || next > viewport.width - MARKER - EDGE) step = -step;
      spot.left += step;
    }
    placed.push(spot);
    return spot;
  });
}

export type Placement =
  | ({ mode: "float"; side: "bottom" | "top" | "end" | "start" } & Point)
  /** Parked in the corner: the control fills the screen. */
  | ({ mode: "dock" } & Point)
  | { mode: "sheet"; edge: "top" | "bottom" };

/** The smallest box around a control and its marker. */
export function around(control: Rect, marker: Point | null): Rect {
  if (!marker) return control;
  const top = Math.min(control.top, marker.top);
  const left = Math.min(control.left, marker.left);
  return {
    top,
    left,
    width: Math.max(control.left + control.width, marker.left + MARKER) - left,
    height: Math.max(control.top + control.height, marker.top + MARKER) - top,
  };
}

/**
 * Where the card goes. On phones it is a sheet on the edge away from the
 * control. Elsewhere it takes the first side with room (under, over, after,
 * before), next to the marker; with room on none it parks in the corner.
 */
export function placeCard(input: {
  /** The control with its marker (see `around`). */
  target: Rect;
  marker: Point | null;
  viewport: Size;
  card: Size;
  /** A panel under the control that must stay readable (a module's intro). */
  keepClear?: Rect | null;
  rtl?: boolean;
}): Placement {
  const { target, marker, viewport, card, keepClear, rtl = false } = input;
  if (viewport.width < PHONE_WIDTH) {
    const middle = target.top + target.height / 2;
    return {
      mode: "sheet",
      edge: middle > viewport.height / 2 ? "top" : "bottom",
    };
  }
  const maxTop = viewport.height - card.height - MARGIN;
  const maxLeft = viewport.width - card.width - MARGIN;
  // The card starts just before the marker, so it opens over the page the
  // reader is looking at rather than over the panel beside it.
  const point = marker
    ? marker.left + MARKER / 2
    : target.left + target.width / 2;
  const start = clamp(
    rtl ? point + LEAD - card.width : point - LEAD,
    MARGIN,
    maxLeft,
  );
  const level = clamp(
    marker ? marker.top - MARGIN : target.top,
    MARGIN,
    maxTop,
  );
  let below = target.top + target.height + GAP;
  if (
    keepClear &&
    below < keepClear.top + keepClear.height &&
    below + card.height > keepClear.top &&
    start < keepClear.left + keepClear.width &&
    start + card.width > keepClear.left
  ) {
    const under = keepClear.top + keepClear.height + GAP;
    if (under <= maxTop) below = under;
  }
  const above = target.top - GAP - card.height;
  const right = target.left + target.width + GAP;
  const left = target.left - GAP - card.width;
  if (below <= maxTop) {
    return {
      mode: "float",
      side: "bottom",
      top: below,
      left: start,
    };
  }
  if (above >= MARGIN) {
    return {
      mode: "float",
      side: "top",
      top: above,
      left: start,
    };
  }
  const sides = [
    { side: rtl ? "start" : "end", left: right, fits: right <= maxLeft },
    { side: rtl ? "end" : "start", left, fits: left >= MARGIN },
  ] as const;
  const side = (rtl ? [...sides].reverse() : sides).find((one) => one.fits);
  if (side) {
    return { mode: "float", side: side.side, top: level, left: side.left };
  }
  return {
    mode: "dock",
    top: viewport.height - card.height - 2 * MARGIN,
    left: rtl ? 2 * MARGIN : viewport.width - card.width - 2 * MARGIN,
  };
}
