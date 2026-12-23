// The Home widget catalog. The web keeps the same keys with their components;
// later slices append keys here, and stored rows pick them up on read.
export const HOME_WIDGET_KEYS = [
  "quick-links",
  "recents",
  "stickies",
  "risks",
  "my-brief",
  "pinned-reports",
  "project-updates",
  // The plant dashboard's tiles; empty (and left out) without plant apps.
  "plant",
] as const;

export type HomeWidgetKey = (typeof HOME_WIDGET_KEYS)[number];
export type HomeWidget = {
  key: HomeWidgetKey;
  enabled: boolean;
  /** pinned-reports only: the saved reports it shows, in order. */
  reportIds?: string[];
};

/** How many saved reports one person can pin to Home. */
export const MAX_PINNED_REPORTS = 6;

/** Opt-in widgets: hidden until the person turns them on (My brief, #18). */
export const OPT_IN_HOME_WIDGETS: ReadonlySet<HomeWidgetKey> = new Set([
  "my-brief",
  "pinned-reports",
  "project-updates",
]);

export const DEFAULT_HOME_WIDGETS: readonly HomeWidget[] = HOME_WIDGET_KEYS.map(
  (key) => ({ key, enabled: !OPT_IN_HOME_WIDGETS.has(key) }),
);

function isHomeWidgetKey(value: unknown): value is HomeWidgetKey {
  return (HOME_WIDGET_KEYS as readonly unknown[]).includes(value);
}

function pinnedReportIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids = value.filter(
    (id): id is string => typeof id === "string" && id.length > 0,
  );
  return [...new Set(ids)].slice(0, MAX_PINNED_REPORTS);
}

/**
 * A stored list made current: unknown keys dropped, the first of duplicate
 * keys kept, and missing known keys appended in default order, enabled
 * unless they are opt-in.
 */
export function normalizeHomeWidgets(stored: unknown): HomeWidget[] {
  const widgets: HomeWidget[] = [];
  const seen = new Set<HomeWidgetKey>();
  for (const entry of Array.isArray(stored) ? stored : []) {
    if (typeof entry !== "object" || entry === null) continue;
    const { key, enabled, reportIds } = entry as {
      key?: unknown;
      enabled?: unknown;
      reportIds?: unknown;
    };
    if (!isHomeWidgetKey(key) || seen.has(key)) continue;
    seen.add(key);
    const pinned = key === "pinned-reports" ? pinnedReportIds(reportIds) : [];
    widgets.push({
      key,
      enabled: enabled !== false,
      ...(pinned.length > 0 ? { reportIds: pinned } : {}),
    });
  }
  for (const key of HOME_WIDGET_KEYS) {
    if (!seen.has(key)) {
      widgets.push({ key, enabled: !OPT_IN_HOME_WIDGETS.has(key) });
    }
  }
  return widgets;
}

/**
 * The sent list completed: each key it leaves out keeps its saved (or
 * default) entry, after the sent ones in saved order, so a client that
 * predates a widget can still save. Null when a key is sent twice.
 */
export function completeWidgetList(
  sent: readonly HomeWidget[],
  saved: readonly HomeWidget[],
): HomeWidget[] | null {
  const keys = new Set(sent.map((widget) => widget.key));
  if (keys.size !== sent.length) return null;
  return [...sent, ...saved.filter((widget) => !keys.has(widget.key))];
}

export function sameWidgetList(
  a: readonly HomeWidget[],
  b: readonly HomeWidget[],
): boolean {
  return (
    a.length === b.length &&
    a.every(
      (widget, index) =>
        widget.key === b[index]?.key &&
        widget.enabled === b[index]?.enabled &&
        (widget.reportIds ?? []).join() === (b[index]?.reportIds ?? []).join(),
    )
  );
}
