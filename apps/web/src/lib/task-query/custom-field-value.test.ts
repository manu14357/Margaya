import { describe, expect, it } from "vitest";
import { formatDateShort, formatDateTime } from "@/lib/format";
import {
  customFieldOptions,
  customFieldValueLabel,
} from "./custom-field-value";

const t = (key: string) => key;

describe("customFieldValueLabel", () => {
  it("reads booleans through their copy", () => {
    expect(customFieldValueLabel("boolean", "true", t)).toBe(
      "tasks:customFieldValue.true",
    );
    expect(customFieldValueLabel("boolean", "false", t)).toBe(
      "tasks:customFieldValue.false",
    );
    expect(customFieldValueLabel("boolean", "other", t)).toBe("other");
  });

  it("reads a date as its own day in any zone", () => {
    expect(customFieldValueLabel("date", "2026-03-01", t)).toBe(
      formatDateShort(new Date(2026, 2, 1)),
    );
  });

  it("leaves other values and empty ones as they are", () => {
    expect(customFieldValueLabel("number", "12.5", t)).toBe("12.5");
    expect(customFieldValueLabel("dropdown", "Beta", t)).toBe("Beta");
    expect(customFieldValueLabel(undefined, "x", t)).toBe("x");
    expect(customFieldValueLabel("date", "", t)).toBe("");
    expect(customFieldValueLabel("date", "soon", t)).toBe("soon");
  });
});

describe("customFieldValueLabel for the newer types", () => {
  it("joins multi-select options, from a stored list or one group key", () => {
    expect(customFieldValueLabel("multi_select", '["A","B"]', t)).toBe("A, B");
    expect(customFieldValueLabel("multi_select", "A", t)).toBe("A");
    expect(customFieldValueLabel("multi_select", "[broken", t)).toBe("");
  });

  it("names people and marks someone who left", () => {
    const name = (id: string) => (id === "u1" ? "Ada" : undefined);
    expect(customFieldValueLabel("person", '["u1","u9"]', t, name)).toBe(
      "Ada, tasks:customFieldValue.formerMember",
    );
    expect(customFieldValueLabel("person", "u1", t, name)).toBe("Ada");
  });

  it("shows an instant in local time and a formula's day as a date", () => {
    const iso = new Date(2026, 4, 3, 14, 30).toISOString();
    expect(customFieldValueLabel("datetime", iso, t)).toBe(
      formatDateTime(new Date(iso)),
    );
    expect(customFieldValueLabel("datetime", "nope", t)).toBe("nope");
    expect(customFieldValueLabel("formula", "2026-03-01", t)).toBe(
      formatDateShort(new Date(2026, 2, 1)),
    );
    expect(customFieldValueLabel("formula", "12.5", t)).toBe("12.5");
    expect(customFieldValueLabel("url", "javascript:alert(1)", t)).toBe(
      "javascript:alert(1)",
    );
  });
});

describe("customFieldOptions", () => {
  it("keeps only text options", () => {
    expect(customFieldOptions(["a", 1, "b"])).toEqual(["a", "b"]);
    expect(customFieldOptions(null)).toEqual([]);
  });
});
