import { TIP_SETS, type TipStep } from "./tip-sets";

// The pure part of page tours: which tour a screen has, which of its steps
// can be shown, whether one may start by itself, and where the card goes.

export type Rect = { top: number; left: number; width: number; height: number };

/** Below this width the card is a sheet at the top or bottom edge. */
export const PHONE_WIDTH = 640;
const GAP = 10;
const MARGIN = 8;

/** The tour of a page: its open tab's first, then the page's own. */
export function tipSetId(
  page: { key: string; tabbed: boolean },
  tab: string | null,
): string | null {
  if (page.tabbed) {
    const id = tab ? `${page.key}.${tab}` : null;
    return id && TIP_SETS[id] ? id : null;
  }
  return TIP_SETS[page.key] ? page.key : null;
}

/** The steps whose control is on the screen now, in order. */
export function presentSteps(
  steps: readonly TipStep[],
  isShown: (anchor: string) => boolean,
): TipStep[] {
  return steps.filter((step) => isShown(step.anchor));
}

/**
 * Whether a tour may start without being asked: tours on, not seen yet,
 * not already shown in this tab, and no automated browser (end-to-end runs
 * and documentation screenshots must not get cards over the page; they can
 * opt in with the `margaya:tips-auto` storage flag).
 */
export function mayAutoStart(input: {
  id: string;
  tipsOff: boolean;
  seen: readonly string[];
  shownThisSession: ReadonlySet<string>;
  automated: boolean;
  optedIn: boolean;
}): boolean {
  if (input.tipsOff) return false;
  if (input.seen.includes(input.id)) return false;
  if (input.shownThisSession.has(input.id)) return false;
  if (input.automated && !input.optedIn) return false;
  return true;
}

export type Placement =
  | {
      mode: "float";
      top: number;
      left: number;
      side: "top" | "bottom" | "start" | "end";
    }
  | { mode: "sheet"; edge: "top" | "bottom" };

/**
 * Where the card goes. On phones it is a sheet on the edge away from the
 * control, so it never covers what it points at; elsewhere it floats under
 * the control (over it when there is no room below), kept on screen.
 */
export function placeCard(input: {
  anchor: Rect;
  viewport: { width: number; height: number };
  card: { width: number; height: number };
}): Placement {
  const { anchor, viewport, card } = input;
  const middle = anchor.top + anchor.height / 2;
  if (viewport.width < PHONE_WIDTH) {
    return {
      mode: "sheet",
      edge: middle > viewport.height / 2 ? "top" : "bottom",
    };
  }
  const below = anchor.top + anchor.height + GAP;
  const above = anchor.top - GAP - card.height;
  const roomBelow = below + card.height <= viewport.height - MARGIN;
  // A control as tall as the screen (the rail): beside it, not over it.
  if (!roomBelow && above < MARGIN) {
    const end = anchor.left + anchor.width + GAP;
    const start = anchor.left - GAP - card.width;
    const side =
      end + card.width <= viewport.width - MARGIN || start < MARGIN
        ? "end"
        : "start";
    const middleTop = anchor.top + anchor.height / 2 - card.height / 2;
    return {
      mode: "float",
      side,
      top: Math.max(
        MARGIN,
        Math.min(middleTop, viewport.height - card.height - MARGIN),
      ),
      left: Math.max(
        MARGIN,
        Math.min(
          side === "end" ? end : start,
          viewport.width - card.width - MARGIN,
        ),
      ),
    };
  }
  const side = roomBelow ? "bottom" : "top";
  const rawTop = side === "bottom" ? below : above;
  const top = Math.max(
    MARGIN,
    Math.min(rawTop, viewport.height - card.height - MARGIN),
  );
  const rawLeft = anchor.left + anchor.width / 2 - card.width / 2;
  const left = Math.max(
    MARGIN,
    Math.min(rawLeft, viewport.width - card.width - MARGIN),
  );
  return { mode: "float", top, left, side };
}
