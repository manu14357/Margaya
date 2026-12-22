// The wallboard editor's draft and its conversion to the API body. Pure, so
// the rules are unit-tested without rendering the dialog.

export type TileKind = "manual" | "column" | "overdue" | "label";
export type GoodWhen = "above" | "below";

export type SlideDraft = {
  /**
   * "board" for the project board, "schedule" for the production schedule,
   * "center:<id>" for a work center, else a view id.
   */
  target: string;
  dwellSeconds: string;
};

export type TileDraft = {
  id?: string;
  label: string;
  kind: TileKind;
  columnId: string;
  labelName: string;
  /** Manual tiles only; empty keeps (or clears on create) the value. */
  value: string;
  unit: string;
  target: string;
  goodWhen: GoodWhen;
  warnAt: string;
  alertAt: string;
  /** Whether the value field was edited (an edit sends it). */
  valueTouched?: boolean;
};

export type WallboardDraft = {
  name: string;
  theme: "dark" | "light";
  showClock: boolean;
  slides: SlideDraft[];
  tiles: TileDraft[];
};

export const BOARD_TARGET = "board";
/** The target of a work center's queue. */
export const CENTER_TARGET = "center:";
/** The target of the production schedule. */
export const SCHEDULE_TARGET = "schedule";
/** The target of the maintenance scoreboard. */
export const MAINTENANCE_TARGET = "maintenance";
export const MAX_SLIDES = 12;
export const MAX_TILES = 8;
export const MIN_DWELL = 10;
export const MAX_DWELL = 600;

type ExistingWallboard = {
  name: string;
  theme: "dark" | "light";
  showClock: boolean;
  slides: {
    source: "board" | "view" | "work_center" | "schedule" | "maintenance";
    viewId: string | null;
    workCenterId?: string;
    dwellSeconds: number;
  }[];
  tiles: {
    id: string;
    label: string;
    kind: TileKind;
    columnId: string | null;
    labelName: string | null;
    value: number | null;
    unit: string;
    target: number | null;
    goodWhen: GoodWhen;
    warnAt: number | null;
    alertAt: number | null;
  }[];
};

const text = (value: number | null) => (value === null ? "" : String(value));

export function emptyTile(): TileDraft {
  return {
    label: "",
    kind: "manual",
    columnId: "",
    labelName: "",
    value: "",
    unit: "",
    target: "",
    goodWhen: "above",
    warnAt: "",
    alertAt: "",
  };
}

export function newDraft(): WallboardDraft {
  return {
    name: "",
    theme: "dark",
    showClock: true,
    slides: [{ target: BOARD_TARGET, dwellSeconds: "30" }],
    tiles: [],
  };
}

export function draftFromWallboard(
  wallboard: ExistingWallboard,
): WallboardDraft {
  return {
    name: wallboard.name,
    theme: wallboard.theme,
    showClock: wallboard.showClock,
    slides: wallboard.slides.map((slide) => ({
      target:
        slide.source === "work_center" && slide.workCenterId
          ? `${CENTER_TARGET}${slide.workCenterId}`
          : slide.source === "view" && slide.viewId
            ? slide.viewId
            : slide.source === "schedule"
              ? SCHEDULE_TARGET
              : slide.source === "maintenance"
                ? MAINTENANCE_TARGET
                : BOARD_TARGET,
      dwellSeconds: String(slide.dwellSeconds),
    })),
    tiles: wallboard.tiles.map((tile) => ({
      id: tile.id,
      label: tile.label,
      kind: tile.kind,
      columnId: tile.columnId ?? "",
      labelName: tile.labelName ?? "",
      value: text(tile.value),
      unit: tile.unit,
      target: text(tile.target),
      goodWhen: tile.goodWhen,
      warnAt: text(tile.warnAt),
      alertAt: text(tile.alertAt),
    })),
  };
}

/** A number field: empty is null, anything unreadable is undefined. */
export function parseNumber(value: string): number | null | undefined {
  const trimmed = value.trim().replace(",", ".");
  if (trimmed === "") return null;
  const number = Number(trimmed);
  return Number.isFinite(number) ? number : undefined;
}

export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
}

export type DraftProblem =
  | "name"
  | "nothingToShow"
  | "dwell"
  | "tileLabel"
  | "tileColumn"
  | "tileLabelName"
  | "tileNumber";

/** The first thing that keeps the draft from saving, or null. */
export function draftProblem(draft: WallboardDraft): DraftProblem | null {
  if (!draft.name.trim()) return "name";
  if (draft.slides.length === 0 && draft.tiles.length === 0) {
    return "nothingToShow";
  }
  for (const slide of draft.slides) {
    const seconds = Number(slide.dwellSeconds);
    if (
      !Number.isInteger(seconds) ||
      seconds < MIN_DWELL ||
      seconds > MAX_DWELL
    ) {
      return "dwell";
    }
  }
  for (const tile of draft.tiles) {
    if (!tile.label.trim()) return "tileLabel";
    if (tile.kind === "column" && !tile.columnId) return "tileColumn";
    if (tile.kind === "label" && !tile.labelName.trim()) return "tileLabelName";
    for (const field of [tile.value, tile.target, tile.warnAt, tile.alertAt]) {
      if (parseNumber(field) === undefined) return "tileNumber";
    }
  }
  return null;
}

/**
 * The API body. An existing manual tile sends its value only when it was
 * edited, so a value a script pushed meanwhile isn't overwritten.
 */
export function draftToInput(draft: WallboardDraft) {
  return {
    name: draft.name.trim(),
    theme: draft.theme,
    showClock: draft.showClock,
    slides: draft.slides.map(({ target, dwellSeconds }) => {
      const seconds = { dwellSeconds: Number(dwellSeconds) };
      if (target === BOARD_TARGET) {
        return { source: "board" as const, ...seconds };
      }
      if (target === SCHEDULE_TARGET) {
        return { source: "schedule" as const, ...seconds };
      }
      if (target === MAINTENANCE_TARGET) {
        return { source: "maintenance" as const, ...seconds };
      }
      return target.startsWith(CENTER_TARGET)
        ? {
            source: "work_center" as const,
            workCenterId: target.slice(CENTER_TARGET.length),
            ...seconds,
          }
        : { source: "view" as const, viewId: target, ...seconds };
    }),
    tiles: draft.tiles.map((tile) => {
      const sendValue =
        tile.kind === "manual" && (!tile.id || tile.valueTouched);
      return {
        ...(tile.id ? { id: tile.id } : {}),
        label: tile.label.trim(),
        kind: tile.kind,
        columnId: tile.kind === "column" ? tile.columnId : null,
        labelName: tile.kind === "label" ? tile.labelName.trim() : null,
        ...(sendValue ? { value: parseNumber(tile.value) ?? null } : {}),
        unit: tile.unit.trim(),
        target: parseNumber(tile.target) ?? null,
        goodWhen: tile.goodWhen,
        warnAt: parseNumber(tile.warnAt) ?? null,
        alertAt: parseNumber(tile.alertAt) ?? null,
      };
    }),
  };
}

/** The screen's full address, for the link dialog. */
export function screenUrl(path: string, origin = window.location.origin) {
  return `${origin.replace(/\/$/, "")}${path}`;
}
