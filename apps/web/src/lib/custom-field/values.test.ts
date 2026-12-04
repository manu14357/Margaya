import { describe, expect, it } from "vitest";
import {
  allowsDefault,
  datetimeFromLocalInput,
  datetimeFromParts,
  datetimeParts,
  datetimeToLocalInput,
  encodeMultiValue,
  INTAKE_FIELD_TYPES,
  isGroupableType,
  parseMultiValue,
  safeLinkHref,
  toggleMultiValue,
} from "./values";

describe("multi values", () => {
  it("reads JSON arrays of text and nothing else", () => {
    expect(parseMultiValue('["a","b"]')).toEqual(["a", "b"]);
    expect(parseMultiValue('["a",1,null,"b"]')).toEqual(["a", "b"]);
    expect(parseMultiValue("")).toEqual([]);
    expect(parseMultiValue("plain")).toEqual([]);
    expect(parseMultiValue('{"a":1}')).toEqual([]);
    expect(parseMultiValue("[")).toEqual([]);
  });

  it("encodes deduped entries in option order, unknown ones last", () => {
    expect(encodeMultiValue(["c", "a", "a", "x"], ["a", "b", "c"])).toBe(
      '["a","c","x"]',
    );
    expect(encodeMultiValue([])).toBe("");
    expect(encodeMultiValue(["", ""])).toBe("");
  });

  it("toggles an entry on and off", () => {
    const order = ["Red", "Green", "Blue"];
    const one = toggleMultiValue("", "Blue", order);
    expect(one).toBe('["Blue"]');
    const two = toggleMultiValue(one, "Red", order);
    expect(two).toBe('["Red","Blue"]');
    expect(toggleMultiValue(two, "Red", order)).toBe('["Blue"]');
    expect(toggleMultiValue('["Blue"]', "Blue", order)).toBe("");
  });

  it("caps a huge stored list", () => {
    const huge = JSON.stringify(
      Array.from({ length: 5000 }, (_, i) => String(i)),
    );
    expect(parseMultiValue(huge)).toHaveLength(200);
  });
});

describe("safeLinkHref", () => {
  it("accepts http and https links", () => {
    expect(safeLinkHref("https://example.com/a?b=1")).toBe(
      "https://example.com/a?b=1",
    );
    expect(safeLinkHref("  http://example.com ")).toBe("http://example.com/");
  });

  it("never returns script, data or other schemes", () => {
    for (const value of [
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      " javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "ftp://example.com",
      "//example.com",
      "/relative",
      "example.com",
      "",
    ]) {
      expect(safeLinkHref(value)).toBeNull();
    }
  });

  it("refuses links carrying credentials", () => {
    expect(safeLinkHref("https://user:pass@example.com")).toBeNull();
  });
});

describe("date and time", () => {
  it("builds a UTC instant from a local day and time and reads it back", () => {
    const iso = datetimeFromParts(new Date(2026, 4, 3), "14:30");
    expect(iso).toBe(new Date(2026, 4, 3, 14, 30).toISOString());
    const parts = datetimeParts(iso);
    expect(parts.time).toBe("14:30");
    expect(parts.day?.getDate()).toBe(3);
  });

  it("falls back to 09:00 for an unreadable time", () => {
    expect(datetimeFromParts(new Date(2026, 0, 1), "25:99")).toBe(
      new Date(2026, 0, 1, 9, 0).toISOString(),
    );
  });

  it("round-trips a datetime-local input", () => {
    const iso = datetimeFromLocalInput("2026-12-04T08:15");
    expect(iso).toBe(new Date(2026, 11, 4, 8, 15).toISOString());
    expect(datetimeToLocalInput(iso)).toBe("2026-12-04T08:15");
    expect(datetimeFromLocalInput("")).toBe("");
    expect(datetimeToLocalInput("nonsense")).toBe("");
    expect(datetimeParts("nonsense")).toEqual({ day: null, time: "" });
  });
});

describe("type rules", () => {
  it("keeps people and formulas off the public form", () => {
    expect(INTAKE_FIELD_TYPES).toEqual(
      expect.arrayContaining(["multi_select", "url", "datetime"]),
    );
    expect(INTAKE_FIELD_TYPES).not.toContain("person");
    expect(INTAKE_FIELD_TYPES).not.toContain("formula");
  });

  it("groups by everything but links and instants", () => {
    expect(isGroupableType("multi_select")).toBe(true);
    expect(isGroupableType("person")).toBe(true);
    expect(isGroupableType("formula")).toBe(true);
    expect(isGroupableType("url")).toBe(false);
    expect(isGroupableType("datetime")).toBe(false);
  });

  it("gives people and formulas no default", () => {
    expect(allowsDefault("person")).toBe(false);
    expect(allowsDefault("formula")).toBe(false);
    expect(allowsDefault("multi_select")).toBe(true);
  });
});
