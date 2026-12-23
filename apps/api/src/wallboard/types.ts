// Wallboards: a read-only, rotating display of one project for a wall
// screen, opened with a screen link (token) that reaches nothing else.

export const WALLBOARD_THEMES = ["dark", "light"] as const;
export type WallboardTheme = (typeof WALLBOARD_THEMES)[number];

/**
 * What a slide shows: a saved view of the project, its whole board, a work
 * center: what runs there and what comes next (Production app), the
 * schedule: the same for every work center, with planned times (Scheduling
 * app), or the maintenance scoreboard of every work center (Maintenance app).
 */
export const WALLBOARD_SLIDE_SOURCES = [
  "board",
  "view",
  "work_center",
  "schedule",
  "maintenance",
] as const;
export type WallboardSlideSource = (typeof WALLBOARD_SLIDE_SOURCES)[number];

export const WALLBOARD_LAYOUTS = [
  "board",
  "list",
  "table",
  "calendar",
  "queue",
  "schedule",
  "scoreboard",
] as const;

export type WallboardSlide = {
  source: WallboardSlideSource;
  /** Set for source "view": a shared view of the wallboard's project. */
  viewId: string | null;
  /** Set for source "work_center". */
  workCenterId?: string;
  /** How long the slide stays on screen before the next one. */
  dwellSeconds: number;
};

export const MIN_DWELL_SECONDS = 10;
export const MAX_DWELL_SECONDS = 600;
export const DEFAULT_DWELL_SECONDS = 30;
export const MAX_SLIDES = 12;
export const MAX_TILES = 8;
export const MAX_WALLBOARDS_PER_PROJECT = 20;

/**
 * manual: a number someone (or a script) sets; column: tasks in one column;
 * overdue: open tasks past their due date; label: open tasks with a label.
 */
export const WALLBOARD_TILE_KINDS = [
  "manual",
  "column",
  "overdue",
  "label",
] as const;
export type WallboardTileKind = (typeof WALLBOARD_TILE_KINDS)[number];

/** Which side of the thresholds is good: higher (safety days) or lower. */
export const WALLBOARD_GOOD_WHEN = ["above", "below"] as const;
export type WallboardGoodWhen = (typeof WALLBOARD_GOOD_WHEN)[number];

export type WallboardTileStatus = "good" | "warn" | "alert" | "neutral";

/** Largest absolute value a tile holds; keeps the display readable. */
export const MAX_TILE_VALUE = 1e12;
