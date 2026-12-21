import { describe, expect, it } from "vitest";
import {
  acknowledgedWarnings,
  displayValue,
  fieldChanges,
  fieldUpdates,
  humanizeField,
  isIsoDate,
  namedFields,
} from "./history";

describe("record history text", () => {
  it("prefers keys, numbers and names over ids", () => {
    expect(displayValue({ id: "t1", key: "WEB-12", title: "Fix" })).toBe(
      "WEB-12 Fix",
    );
    expect(displayValue({ id: "u1", name: "Ada" })).toBe("Ada");
    expect(displayValue(["a", null, 3])).toBe("a, 3");
    expect(displayValue(null)).toBe("");
  });

  it("lists field changes", () => {
    expect(
      fieldChanges({
        status: { from: "open", to: "closed" },
        note: "not a change",
      }),
    ).toEqual([{ field: "status", from: "open", to: "closed" }]);
  });

  it("lists acknowledged warnings with what they named", () => {
    expect(
      acknowledgedWarnings({
        warnings: [
          { code: "LATE", values: { days: 2 } },
          { code: "SHORT" },
          { nope: 1 },
          null,
        ],
      }),
    ).toEqual([
      { code: "LATE", values: { days: 2 } },
      { code: "SHORT", values: {} },
    ]);
    expect(acknowledgedWarnings(null)).toEqual([]);
  });

  it("reads both change shapes and hides raw ids", () => {
    expect(
      fieldUpdates({
        severity: "critical",
        impact: { from: "planned", to: "down" },
        workCenterId: { from: "wc1", to: "wc2" },
        assetId: null,
        owner: { id: "u1", name: "Ada" },
      }),
    ).toEqual([
      { field: "severity", kind: "set", to: "critical" },
      { field: "impact", kind: "change", from: "planned", to: "down" },
      { field: "workCenterId", kind: "reference" },
      { field: "assetId", kind: "reference" },
      { field: "owner", kind: "set", to: "Ada" },
    ]);
    expect(fieldUpdates(null)).toEqual([]);
  });

  it("names fields an app does not name itself", () => {
    expect(humanizeField("workCenterId")).toBe("Work center");
    expect(humanizeField("extraWorkCenterIds")).toBe("Extra work centers");
    expect(humanizeField("calibrationIntervalDays")).toBe(
      "Calibration interval days",
    );
    expect(humanizeField("due_date")).toBe("Due date");
  });

  it("names the changed fields an entry lists", () => {
    const describeValue = namedFields({ note: "Notiz" });
    expect(describeValue("fields", "note, dueOn")).toBe("Notiz, Due on");
    expect(describeValue("status", "note")).toBeNull();
  });

  it("spots saved dates", () => {
    expect(isIsoDate("2026-12-09")).toBe(true);
    expect(isIsoDate("2026-12-09T09:43:06.746Z")).toBe(true);
    expect(isIsoDate("critical")).toBe(false);
  });
});
