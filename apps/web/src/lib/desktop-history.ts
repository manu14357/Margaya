import { create } from "zustand";
import { getDesktopBridge } from "./desktop";

/**
 * Back and forward for the desktop app, which has no browser toolbar. The
 * page keeps the list of places this window has been to (the browser's own
 * history tells neither its titles nor whether there is a way forward), so
 * the title bar can offer Back, Forward and the last few places by name.
 *
 * Only places inside the signed-in app count: Back never leaves it for a
 * sign-in page, an offline page or a blank one.
 */
export type HistoryPlace = { path: string; title: string };

type HistoryState = {
  index: number;
  /** By history index; holes are places this list never saw. */
  places: Record<number, HistoryPlace>;
};

type RouterHistory = {
  location: { href: string; state: { __TSR_index?: number } };
  subscribe(
    listener: (change: {
      location: { href: string; state: { __TSR_index?: number } };
      action: { type: string };
    }) => void,
  ): () => void;
  go(delta: number): void;
};

const STORAGE_KEY = "desktop-history";
/** Places the Back and Forward menus list. */
export const HISTORY_MENU_LIMIT = 10;
/** Places kept per window; the oldest go first. */
const KEEP = 100;
const TITLE_SETTLE_MS = 1500;

export const useDesktopHistoryStore = create<HistoryState>(() => ({
  index: 0,
  places: {},
}));

let activeHistory: RouterHistory | null = null;

const isAppPath = (path: string) => /^\/dashboard(?:[/?#]|$)/.test(path);

/** "PO-1001 · Margaya" reads "PO-1001" in the list; "Margaya" is no name. */
function shortTitle(title: string) {
  const short = title.replace(/\s·\sMargaya$/, "").trim();
  return short === "Margaya" ? "" : short;
}

/** Steps from here to each place on one side, nearest first. */
export function historySteps(
  { index, places }: HistoryState,
  direction: "back" | "forward",
): (HistoryPlace & { delta: number })[] {
  const step = direction === "back" ? -1 : 1;
  const found: (HistoryPlace & { delta: number })[] = [];
  for (let at = index + step; ; at += step) {
    const place = places[at];
    if (!place || !isAppPath(place.path)) return found;
    found.push({ ...place, delta: at - index });
  }
}

/** Goes `delta` places back or forward; false when there is none. */
export function goInHistory(delta: number): boolean {
  if (!activeHistory || delta === 0) return false;
  const steps = historySteps(
    useDesktopHistoryStore.getState(),
    delta < 0 ? "back" : "forward",
  );
  if (!steps.some((step) => step.delta === delta)) return false;
  activeHistory.go(delta);
  return true;
}

function restore(win: Window): Record<number, HistoryPlace> {
  try {
    const saved = JSON.parse(win.sessionStorage.getItem(STORAGE_KEY) ?? "{}");
    return typeof saved === "object" && saved !== null ? saved : {};
  } catch {
    return {};
  }
}

/** Follows the router's history. A no-op in a browser. */
export function installDesktopHistory(
  history: RouterHistory,
  win: Window = window,
) {
  if (!getDesktopBridge(win)) return () => {};
  activeHistory = history;

  const save = (state: HistoryState) => {
    useDesktopHistoryStore.setState(state, true);
    try {
      win.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state.places));
    } catch {
      // Full or blocked storage: the list just starts again after a reload.
    }
  };

  const start = history.location.state.__TSR_index ?? 0;
  const kept = restore(win);
  // The list belongs to this place only if it still says so (a reload); a
  // new window or a new visit starts its own.
  const places = kept[start]?.path === history.location.href ? kept : {};
  save({
    index: start,
    places: {
      ...places,
      [start]: {
        path: history.location.href,
        title: places[start]?.title ?? "",
      },
    },
  });

  // Titles follow the page once its record has loaded.
  const nameCurrent = () => {
    const { index, places } = useDesktopHistoryStore.getState();
    const current = places[index];
    const title = shortTitle(win.document.title);
    if (!current || !title || current.title === title) return;
    save({ index, places: { ...places, [index]: { ...current, title } } });
  };
  const titleObserver = new MutationObserver(nameCurrent);
  const titleElement = win.document.querySelector("title");
  // `document.title = …` rewrites the title's text in place in some engines
  // and replaces it in others.
  if (titleElement) {
    titleObserver.observe(titleElement, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  }

  // A page whose title equals the last one changes nothing to observe.
  let settle: ReturnType<typeof setTimeout> | undefined;
  const unsubscribe = history.subscribe(({ location, action }) => {
    const { index: from, places } = useDesktopHistoryStore.getState();
    const index = location.state.__TSR_index ?? 0;
    const next: Record<number, HistoryPlace> = {};
    for (const [key, place] of Object.entries(places)) {
      const at = Number(key);
      // A new place drops everything that was ahead, as history does.
      if (action.type === "PUSH" && at >= index) continue;
      if (at < index - KEEP) continue;
      next[at] = place;
    }
    // The same page with another tab or filter keeps its name meanwhile.
    const known = next[index] ?? places[from];
    next[index] = {
      path: location.href,
      title: known && samePage(known.path, location.href) ? known.title : "",
    };
    save({ index, places: next });
    clearTimeout(settle);
    settle = setTimeout(nameCurrent, TITLE_SETTLE_MS);
  });

  return () => {
    clearTimeout(settle);
    unsubscribe();
    titleObserver.disconnect();
    if (activeHistory === history) activeHistory = null;
  };
}

function samePage(a: string, b: string) {
  return a.split(/[?#]/)[0] === b.split(/[?#]/)[0];
}
