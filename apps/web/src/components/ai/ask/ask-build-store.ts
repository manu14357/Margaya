import type { AskBuildTurn } from "./ask-build";

// Build cards and agent runs of the open conversation, kept for this tab
// only, so a reload loses neither a plan waiting for Confirm nor its Undo
// buttons. They are never part of the saved conversation: closing the tab,
// signing out or opening another conversation forgets them.

const PREFIX = "margaya:ask-build:v1:";
const MAX_TURNS = 20;

/** A Build request or an agent run, placed after the n-th question. */
export type AskExtra =
  | { key: string; after: number; kind: "build"; index: number }
  | { key: string; after: number; kind: "agent"; runId: string };

export type SavedBuild = {
  conversationId: string | null;
  extras: AskExtra[];
  turns: AskBuildTurn[];
};

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** A turn as it can be shown after a reload cut off what was running. */
function settled(turn: AskBuildTurn): AskBuildTurn {
  // With Autopilot the changes may follow the plan without another step.
  if (turn.status === "planning" && !turn.autopilotAsked) {
    return { ...turn, status: "cancelled" };
  }
  if (turn.status === "planning" || turn.status === "applying") {
    // Some changes may be made already: never offer Confirm again.
    return {
      ...turn,
      status: "error",
      errorKey: "ai:build.chat.interrupted",
    };
  }
  const undo = Object.fromEntries(
    Object.entries(turn.undo).filter(([, state]) => state !== "pending"),
  );
  return { ...turn, undo };
}

/** Drops what a person who used this tab before left in it. */
export function forgetOtherBuilds(userId: string) {
  try {
    const store = storage();
    if (!store) return;
    for (const key of Object.keys(store)) {
      if (key.startsWith(PREFIX) && !key.startsWith(`${PREFIX}${userId}:`)) {
        store.removeItem(key);
      }
    }
  } catch {
    // Storage is unavailable: nothing was saved.
  }
}

export function readBuild(
  userId: string | undefined,
  workspaceId: string | undefined,
): SavedBuild | null {
  if (!userId || !workspaceId) return null;
  try {
    const raw = storage()?.getItem(`${PREFIX}${userId}:${workspaceId}`);
    if (!raw) return null;
    const saved = JSON.parse(raw) as SavedBuild;
    return Array.isArray(saved.extras) && Array.isArray(saved.turns)
      ? saved
      : null;
  } catch {
    return null;
  }
}

export function writeBuild(
  userId: string,
  workspaceId: string,
  value: SavedBuild,
) {
  const key = `${PREFIX}${userId}:${workspaceId}`;
  try {
    // A very long session is not worth keeping: indexes point into `turns`.
    if (value.extras.length === 0 || value.turns.length > MAX_TURNS) {
      storage()?.removeItem(key);
      return;
    }
    storage()?.setItem(
      key,
      JSON.stringify({ ...value, turns: value.turns.map(settled) }),
    );
  } catch {
    // Storage is full or unavailable: the chat works without it.
  }
}

export function clearAllBuilds() {
  try {
    const store = storage();
    if (!store) return;
    for (const key of Object.keys(store)) {
      if (key.startsWith(PREFIX)) store.removeItem(key);
    }
  } catch {
    // Storage is unavailable: nothing was saved.
  }
}
