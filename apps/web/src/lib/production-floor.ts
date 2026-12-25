import { addDecimal, compareDecimal, multiplyDecimal } from "@margaya/apps";
import type {
  DispatchInput,
  FloorCard,
  FloorOperation,
  FloorTimer,
  TimerKind,
} from "@/fetchers/production/floor";

// What the floor screens share and the device remembers.

// --- the server's clock ----------------------------------------------------

/** How far this device's clock is behind the server's, in ms. */
let offset: number | null = null;
const CLOCK_JUMP_MS = 30_000;

/**
 * Learns the server's clock from an answer. Actions carry the time of the
 * tap, and a tablet's own clock may be wrong. An answer is always a little
 * old when it arrives, so the largest difference is the closest one.
 */
export function learnServerTime(serverTime: string, now = Date.now()): void {
  const seen = Date.parse(serverTime) - now;
  if (Number.isNaN(seen)) return;
  if (offset === null || seen > offset || offset - seen > CLOCK_JUMP_MS) {
    offset = seen;
  }
}

/** Now, by the server's clock. */
export const serverNow = (now = Date.now()) =>
  new Date(now + (offset ?? 0)).toISOString();

export function resetServerTimeForTests() {
  offset = null;
}

// --- the station of this device --------------------------------------------

const stationKey = (workspaceId: string) =>
  `margaya:floor-station:${workspaceId}`;

/** The work center this device stands at, or null. */
export function readStation(workspaceId: string): string | null {
  try {
    return window.localStorage.getItem(stationKey(workspaceId));
  } catch {
    return null;
  }
}

export function rememberStation(workspaceId: string, id: string | null): void {
  try {
    if (id) window.localStorage.setItem(stationKey(workspaceId), id);
    else window.localStorage.removeItem(stationKey(workspaceId));
  } catch {
    // Private mode: the choice lasts for this visit.
  }
}

// --- the floor view this tab was on ---------------------------------------

const viewKey = (workspaceId: string) => `margaya:floor-view:${workspaceId}`;

/** The view that was open last in this tab, so going back lands on it. */
export function readFloorView(workspaceId: string): string | null {
  try {
    return window.sessionStorage.getItem(viewKey(workspaceId));
  } catch {
    return null;
  }
}

export function rememberFloorView(workspaceId: string, view: string): void {
  try {
    window.sessionStorage.setItem(viewKey(workspaceId), view);
  } catch {
    // Private mode: the floor opens on its usual view.
  }
}

// --- one operation ---------------------------------------------------------

/** The operation can still be worked on. */
export const isOpen = (status: FloorCard["status"]) =>
  status !== "done" && status !== "cancelled";

/** My own timer here; a machine's timer is nobody's. */
export const myTimer = (card: Pick<FloorCard, "running">) =>
  card.running.find((timer) => timer.mine);

export const machineTimer = (card: Pick<FloorCard, "running">) =>
  card.running.find((timer) => timer.kind === "machine");

/**
 * Pieces nobody reported yet, never below zero. Scrapped ones and those sent
 * back for rework are not here any more.
 */
export function piecesLeft(
  operation: Pick<
    FloorOperation,
    "targetQuantity" | "goodQuantity" | "scrappedQuantity" | "reworkedQuantity"
  >,
): string {
  const reported = [
    operation.goodQuantity,
    operation.scrappedQuantity,
    operation.reworkedQuantity,
  ].reduce((sum, quantity) => addDecimal(sum, quantity), "0");
  const left = addDecimal(
    operation.targetQuantity,
    multiplyDecimal(reported, "-1"),
  );
  return compareDecimal(left, "0") > 0 ? left : "0";
}

// What a screen shows for an action still waiting on this device. The next
// answer of the server replaces it.

const QUEUED_TIMER = "queued";

export function withStart(
  operation: FloorOperation,
  kind: TimerKind,
  user: { id: string; name: string } | null,
  startedAt: string,
): FloorOperation {
  const machine = kind === "machine";
  const timer: FloorTimer = {
    id: `${QUEUED_TIMER}-${kind}`,
    kind,
    user: machine ? null : user,
    mine: !machine,
    startedAt,
  };
  return {
    ...operation,
    status: "in_progress",
    stop: null,
    running: [
      ...operation.running.filter((other) =>
        machine ? other.kind !== "machine" : !other.mine,
      ),
      timer,
    ],
  };
}

/** A stop the server doesn't know yet: the newest one is meant. */
export const QUEUED_STOP = "queued-stop";

export function withPause(
  operation: FloorOperation,
  kind?: "machine",
  by?: { user: { id: string; name: string } | null; at: string },
): FloorOperation {
  const running = operation.running.filter((timer) =>
    kind === "machine" ? timer.kind !== "machine" : !timer.mine,
  );
  if (running.length > 0) return { ...operation, running };
  return {
    ...operation,
    running,
    status: "paused",
    ...(by &&
      !operation.stop && {
        stop: {
          id: QUEUED_STOP,
          operation: { id: operation.id, name: operation.name },
          workCenter: operation.workCenter,
          stoppedBy: by.user,
          stoppedAt: by.at,
          resumedAt: null,
          reasonId: null,
          reason: null,
          note: null,
          canExplain: true,
        },
      }),
  };
}

/** The stop as it was just explained. */
export function withStopReason(
  operation: FloorOperation,
  reason: { id: string; name: string } | null,
  note: string | null,
): FloorOperation {
  if (!operation.stop) return operation;
  return {
    ...operation,
    stop: {
      ...operation.stop,
      reasonId: reason?.id ?? null,
      reason: reason?.name ?? null,
      note,
    },
  };
}

export function withReport(
  operation: FloorOperation,
  kind: "good" | "scrap" | "rework",
  quantity: string,
): FloorOperation {
  const field = (
    {
      good: "goodQuantity",
      scrap: "scrappedQuantity",
      rework: "reworkedQuantity",
    } as const
  )[kind];
  const next = {
    ...operation,
    [field]: addDecimal(operation[field], quantity),
  };
  if (kind !== "good") return next;
  // What is still missing follows the pieces; the server has the last word.
  const rest = addDecimal(
    operation.shortQuantity,
    multiplyDecimal(quantity, "-1"),
  );
  const short = compareDecimal(rest, "0") > 0 ? rest : "0";
  const settled = ["nothing_reported"];
  if (short === "0") settled.push("finish_short", "short_reason_required");
  return {
    ...next,
    shortQuantity: short,
    finishProblems: operation.finishProblems.filter(
      ({ code }) => !settled.includes(code),
    ),
  };
}

// --- the queue board -------------------------------------------------------

export type QueuePlace = NonNullable<DispatchInput["position"]>;

/**
 * The cards with one of them moved, as the server will answer: its new work
 * center (null for none; left out, it stays) and its place in that queue.
 */
export function movedCards(
  cards: readonly FloorCard[],
  id: string,
  workCenter: FloorCard["workCenter"] | undefined,
  place: QueuePlace | undefined,
): FloorCard[] {
  const card = cards.find((one) => one.id === id);
  if (!card) return [...cards];
  const moved: FloorCard = {
    ...card,
    ...(workCenter !== undefined && { workCenter }),
    ...(place && { ranked: place !== "auto" }),
  };
  // Where "automatic" puts it, only the server knows.
  if (!place || place === "auto") {
    return cards.map((one) => (one.id === id ? moved : one));
  }
  const others = cards.filter((one) => one.id !== id);
  let index = others.length;
  if (place === "first") index = 0;
  else if (place !== "last") {
    const next = "before" in place ? place.before : place.after;
    const at = others.findIndex((one) => one.id === next);
    if (at >= 0) index = "after" in place ? at + 1 : at;
  }
  return [...others.slice(0, index), moved, ...others.slice(index)];
}
