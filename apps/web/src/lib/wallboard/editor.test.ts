import { describe, expect, it } from "vitest";
import {
  BOARD_TARGET,
  draftFromWallboard,
  draftProblem,
  draftToInput,
  emptyTile,
  moveItem,
  newDraft,
  parseNumber,
  screenUrl,
  type WallboardDraft,
} from "./editor";

const existing = {
  name: "Line 2",
  theme: "light" as const,
  showClock: false,
  slides: [
    { source: "board" as const, viewId: null, dwellSeconds: 30 },
    { source: "view" as const, viewId: "view-1", dwellSeconds: 45 },
  ],
  tiles: [
    {
      id: "tile-1",
      label: "Units today",
      kind: "manual" as const,
      columnId: null,
      labelName: null,
      value: 120,
      unit: "pcs",
      target: 150,
      goodWhen: "above" as const,
      warnAt: 130,
      alertAt: 100,
    },
    {
      id: "tile-2",
      label: "Blocked",
      kind: "column" as const,
      columnId: "col-1",
      labelName: null,
      value: null,
      unit: "",
      target: null,
      goodWhen: "below" as const,
      warnAt: 2,
      alertAt: 5,
    },
  ],
};

function valid(): WallboardDraft {
  return { ...newDraft(), name: "Line 2" };
}

describe("draftFromWallboard", () => {
  it("turns slides and tiles into editable text", () => {
    const draft = draftFromWallboard(existing);
    expect(draft.slides).toEqual([
      { target: BOARD_TARGET, dwellSeconds: "30" },
      { target: "view-1", dwellSeconds: "45" },
    ]);
    expect(draft.tiles[0]).toMatchObject({
      id: "tile-1",
      value: "120",
      target: "150",
      columnId: "",
    });
    expect(draft.tiles[1]).toMatchObject({ value: "", columnId: "col-1" });
  });
});

describe("a work center slide", () => {
  it("survives loading and saving", () => {
    const slides = [
      {
        source: "work_center" as const,
        viewId: null,
        workCenterId: "saw",
        dwellSeconds: 20,
      },
    ];
    const draft = draftFromWallboard({ ...existing, slides });
    expect(draft.slides).toEqual([
      { target: "center:saw", dwellSeconds: "20" },
    ]);
    expect(draftToInput(draft).slides).toEqual([
      { source: "work_center", workCenterId: "saw", dwellSeconds: 20 },
    ]);
  });

  it("keeps the production schedule's slide", () => {
    const slides = [
      { source: "schedule" as const, viewId: null, dwellSeconds: 45 },
    ];
    const draft = draftFromWallboard({ ...existing, slides });
    expect(draft.slides).toEqual([{ target: "schedule", dwellSeconds: "45" }]);
    expect(draftToInput(draft).slides).toEqual([
      { source: "schedule", dwellSeconds: 45 },
    ]);
  });

  it("keeps the maintenance scoreboard's slide", () => {
    const slides = [
      { source: "maintenance" as const, viewId: null, dwellSeconds: 30 },
    ];
    const draft = draftFromWallboard({ ...existing, slides });
    expect(draft.slides).toEqual([
      { target: "maintenance", dwellSeconds: "30" },
    ]);
    expect(draftToInput(draft).slides).toEqual([
      { source: "maintenance", dwellSeconds: 30 },
    ]);
  });
});

describe("parseNumber", () => {
  it("reads empty as null and accepts a decimal comma", () => {
    expect(parseNumber("  ")).toBeNull();
    expect(parseNumber("3,5")).toBe(3.5);
    expect(parseNumber("42")).toBe(42);
  });

  it("rejects text", () => {
    expect(parseNumber("lots")).toBeUndefined();
  });
});

describe("moveItem", () => {
  it("moves within bounds and ignores moves past the ends", () => {
    expect(moveItem(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
    expect(moveItem(["a", "b"], 0, -1)).toEqual(["a", "b"]);
    expect(moveItem(["a", "b"], 1, 2)).toEqual(["a", "b"]);
  });
});

describe("draftProblem", () => {
  it("accepts a named draft with the default board slide", () => {
    expect(draftProblem(valid())).toBeNull();
  });

  it("names the first problem", () => {
    expect(draftProblem(newDraft())).toBe("name");
    expect(draftProblem({ ...valid(), slides: [], tiles: [] })).toBe(
      "nothingToShow",
    );
    expect(
      draftProblem({
        ...valid(),
        slides: [{ target: BOARD_TARGET, dwellSeconds: "5" }],
      }),
    ).toBe("dwell");
    expect(draftProblem({ ...valid(), tiles: [emptyTile()] })).toBe(
      "tileLabel",
    );
    expect(
      draftProblem({
        ...valid(),
        tiles: [{ ...emptyTile(), label: "Blocked", kind: "column" }],
      }),
    ).toBe("tileColumn");
    expect(
      draftProblem({
        ...valid(),
        tiles: [{ ...emptyTile(), label: "Safety", kind: "label" }],
      }),
    ).toBe("tileLabelName");
    expect(
      draftProblem({
        ...valid(),
        tiles: [{ ...emptyTile(), label: "Units", target: "many" }],
      }),
    ).toBe("tileNumber");
  });

  it("allows tiles without slides", () => {
    expect(
      draftProblem({
        ...valid(),
        slides: [],
        tiles: [{ ...emptyTile(), label: "Units" }],
      }),
    ).toBeNull();
  });
});

describe("draftToInput", () => {
  it("sends board and view slides", () => {
    const input = draftToInput(draftFromWallboard(existing));
    expect(input.slides).toEqual([
      { source: "board", dwellSeconds: 30 },
      { source: "view", viewId: "view-1", dwellSeconds: 45 },
    ]);
  });

  it("leaves an untouched manual value out so a pushed value is kept", () => {
    const input = draftToInput(draftFromWallboard(existing));
    expect(input.tiles[0]).not.toHaveProperty("value");
    expect(input.tiles[0]).toMatchObject({ id: "tile-1", target: 150 });
  });

  it("sends an edited manual value and a new tile's value", () => {
    const draft = draftFromWallboard(existing);
    const [first, second] = draft.tiles;
    if (!first || !second) throw new Error("fixture");
    draft.tiles = [
      { ...first, value: "", valueTouched: true },
      second,
      { ...emptyTile(), label: "Scrap", value: "4" },
    ];
    const input = draftToInput(draft);
    expect(input.tiles[0]).toMatchObject({ value: null });
    expect(input.tiles[2]).toMatchObject({ value: 4, kind: "manual" });
    expect(input.tiles[2]).not.toHaveProperty("id");
  });

  it("clears fields that don't belong to the tile's kind", () => {
    const input = draftToInput({
      ...valid(),
      tiles: [
        {
          ...emptyTile(),
          label: "Overdue",
          kind: "overdue",
          columnId: "col-1",
          labelName: "safety",
          value: "9",
        },
      ],
    });
    expect(input.tiles[0]).toMatchObject({ columnId: null, labelName: null });
    expect(input.tiles[0]).not.toHaveProperty("value");
  });
});

describe("screenUrl", () => {
  it("joins the origin and the path", () => {
    expect(screenUrl("/wallboard/mgwb_x", "https://pm.example.com/")).toBe(
      "https://pm.example.com/wallboard/mgwb_x",
    );
  });
});
