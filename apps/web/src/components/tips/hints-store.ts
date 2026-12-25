import { useLayoutEffect } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { useUserPreferencesStore } from "@/store/user-preferences";

// Which screens have their hints on. Off everywhere until the person lights
// the bulb in the top bar, and then on that screen only. Kept for this
// browser tab's session, per person (a key starts with the user's id), so a
// reload keeps the light on and a new day starts quiet.

type HintsStore = {
  /** Keys of the screens whose hints are on (see `hintKey`). */
  on: string[];
  /** The open tab of the page's tab row, published by `ViewTabs`. */
  tab: string | null;
  /** The screen on show, or null when it has nothing to explain. */
  current: string | null;
  /** Counts up when the first hint should open by itself. */
  opened: number;
};

export const useHintsStore = create<HintsStore>()(
  persist((): HintsStore => ({ on: [], tab: null, current: null, opened: 0 }), {
    name: "margaya:hints",
    storage: createJSONStorage(() => sessionStorage),
    partialize: (state) => ({ on: state.on }),
  }),
);

export function hintKey(userId: string | undefined, screenId: string) {
  return `${userId ?? ""}:${screenId}`;
}

/** The `seenTips` entry of someone who has used the bulb: no more cue on it. */
export const BULB_SEEN = "hints";

/**
 * Turns the hints of the screen on show on or off. `card: false` leaves the
 * first hint closed (only its markers show).
 */
export function setHints(on: boolean, { card = true } = {}) {
  const { current } = useHintsStore.getState();
  if (!current) return;
  useHintsStore.setState((state) => {
    const others = state.on.filter((key) => key !== current);
    return on
      ? {
          on: [...others, current],
          opened: card ? state.opened + 1 : state.opened,
        }
      : { on: others };
  });
  if (on) useUserPreferencesStore.getState().markTipsSeen(BULB_SEEN);
}

export function toggleHints() {
  const { current, on } = useHintsStore.getState();
  if (current) setHints(!on.includes(current));
}

/** Whether this screen has hints, and whether they are on. */
export function useHints() {
  const available = useHintsStore((state) => state.current !== null);
  const on = useHintsStore(
    (state) => state.current !== null && state.on.includes(state.current),
  );
  return { available, on };
}

/** Says which tab is open, so each module tab is a screen of its own. */
export function usePublishedTab(value: string | null) {
  useLayoutEffect(() => {
    useHintsStore.setState({ tab: value });
    return () => {
      useHintsStore.setState((state) =>
        state.tab === value ? { tab: null } : state,
      );
    };
  }, [value]);
}
