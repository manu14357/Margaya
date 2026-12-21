import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { atpHeights } from "./delivery-check";
import { shiftWeek } from "./forecast-tab";
import { cellTone } from "./grids-tab";
import { refusalsOf } from "./planning-ui";
import { usePlanningWords } from "./planning-words";
import { applySummary } from "./worklist-tab";

// Keys come back with their values, so the reason line can be read.
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}${JSON.stringify(options)}` : key,
    i18n: { language: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));

describe("applySummary", () => {
  it("counts applied and refused, keeping the first refusal's message", () => {
    expect(
      applySummary([
        { id: "a", outcome: "applied", message: null },
        { id: "b", outcome: "failed", message: "No supplier" },
        { id: "c", outcome: "skipped", message: "Changed" },
      ] as never),
    ).toEqual({ applied: 1, refused: 2, firstMessage: "No supplier" });
    expect(applySummary([])).toEqual({
      applied: 0,
      refused: 0,
      firstMessage: null,
    });
  });
});

describe("refusalsOf", () => {
  it("gives each refused row its own reason", () => {
    const refusals = refusalsOf([
      { id: "a", outcome: "applied", message: null },
      { id: "b", outcome: "converted", message: null },
      { id: "c", outcome: "skipped", message: "Choose a supplier first" },
      { id: "d", outcome: "failed", message: "Item not found" },
    ]);
    expect([...refusals]).toEqual([
      ["c", "Choose a supplier first"],
      ["d", "Item not found"],
    ]);
  });
});

describe("cellTone", () => {
  it("is short below zero, low below safety stock, else ok", () => {
    expect(cellTone("-1", "0")).toBe("short");
    expect(cellTone("4", "5")).toBe("low");
    expect(cellTone("5", "5")).toBe("ok");
    expect(cellTone("0", "0")).toBe("ok");
  });
});

describe("shiftWeek", () => {
  it("moves to the Monday of the week so many weeks away", () => {
    expect(shiftWeek("2026-12-16", 0)).toBe("2026-12-14");
    expect(shiftWeek("2026-12-16", 3)).toBe("2027-01-04");
    expect(shiftWeek("2026-12-20", -1)).toBe("2026-12-07");
  });
});

describe("atpHeights", () => {
  it("scales bars to the highest week, never below zero", () => {
    expect(
      atpHeights([
        { available: "5" },
        { available: "10" },
        { available: "-2" },
      ]),
    ).toEqual([0.5, 1, 0]);
    expect(atpHeights([{ available: "0" }])).toEqual([0]);
    expect(atpHeights([])).toEqual([]);
  });
});

describe("usePlanningWords", () => {
  const words = () => renderHook(() => usePlanningWords()).result.current;

  it("writes the short line with its source, lateness and fence", () => {
    const line = words().reason({
      code: "short",
      params: {
        quantity: "40",
        week: 51,
        sourceType: "sales_order",
        source: "SO-12",
        late: 2,
        fence: 1,
      },
    });
    expect(line).toBe(
      [
        'planning:reasons.short{"quantity":"40","week":"51","source":"planning:sources.salesOrder{\\"label\\":\\"SO-12\\"}"}',
        'planning:reasons.late{"count":2}',
        "planning:reasons.fence",
      ].join(" "),
    );
  });

  it("names a hidden source or order without its label", () => {
    const { reason, source } = words();
    expect(source("work_order", "")).toBe("planning:sources.hidden");
    expect(source("forecast", "")).toBe("planning:sources.forecast");
    expect(reason({ code: "not_needed", params: { order: null } })).toBe(
      'planning:reasons.notNeeded{"order":"planning:sources.hiddenOrder"}',
    );
  });

  it("gives no line for an unknown code or no reason", () => {
    const { reason } = words();
    expect(reason(null)).toBe("");
    expect(reason({ code: "other", params: {} } as never)).toBe("");
  });
});
