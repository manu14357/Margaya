import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const {
  encodeListValue,
  normalizeDateTime,
  normalizeUrl,
  orderByOptions,
  parseListValue,
  readListInput,
} = await import("../../../apps/api/src/custom-field/field-types");
const { normalizeCustomFieldValue, validateCustomFieldValue } = await import(
  "../../../apps/api/src/task/validate-task-fields"
);
const { renameValue } = await import(
  "../../../apps/api/src/custom-field/option-edits"
);

describe("normalizeUrl", () => {
  it("accepts http and https addresses and normalises them", () => {
    expect(normalizeUrl("https://Example.com/a b")).toBeNull();
    expect(normalizeUrl("https://Example.com/path?q=1")).toBe(
      "https://example.com/path?q=1",
    );
    expect(normalizeUrl("http://intranet.local:8080")).toBe(
      "http://intranet.local:8080/",
    );
  });

  it("never accepts script, data or other schemes", () => {
    for (const value of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      " javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "ftp://example.com",
      "//example.com",
      "/relative",
      "example.com",
      "java\tscript:alert(1)",
      "https://user:pass@example.com",
      `https://example.com/${"a".repeat(2100)}`,
    ]) {
      expect(normalizeUrl(value), value).toBeNull();
    }
  });
});

describe("normalizeDateTime", () => {
  it("stores an instant with an offset as UTC", () => {
    expect(normalizeDateTime("2026-12-04T09:30:00+05:30")).toBe(
      "2026-12-04T04:00:00.000Z",
    );
    expect(normalizeDateTime("2026-12-04T09:30Z")).toBe(
      "2026-12-04T09:30:00.000Z",
    );
  });

  it("refuses values without an offset, impossible dates and times", () => {
    for (const value of [
      "2026-12-04",
      "2026-12-04T09:30:00",
      "2026-02-30T09:30:00Z",
      "2026-12-04T24:00:00Z",
      "2026-12-04T09:60:00Z",
      "tomorrow",
      "",
    ]) {
      expect(normalizeDateTime(value), value).toBeNull();
    }
  });
});

describe("list values", () => {
  it("reads only JSON arrays of strings", () => {
    expect(readListInput('["a"," b ","a",""]')).toEqual(["a", "b"]);
    expect(readListInput("a,b")).toBeNull();
    expect(readListInput('[1,"a"]')).toBeNull();
    expect(readListInput('{"0":"a"}')).toBeNull();
    expect(readListInput("[")).toBeNull();
  });

  it("parses stored lists forgivingly and encodes empty lists as no value", () => {
    expect(parseListValue('["a","b"]')).toEqual(["a", "b"]);
    expect(parseListValue("not json")).toEqual([]);
    expect(parseListValue(null)).toEqual([]);
    expect(encodeListValue([])).toBe("");
  });

  it("orders multi-select values by option order, unknown last", () => {
    expect(orderByOptions(["c", "x", "a"], ["a", "b", "c"])).toEqual([
      "a",
      "c",
      "x",
    ]);
  });

  it("renames elements of a multi-select list and merges duplicates", () => {
    const renames = new Map([
      ["Red", "Crimson"],
      ["Blue", "Crimson"],
    ]);
    expect(renameValue('["Red","Blue","Green"]', renames)).toBe(
      '["Crimson","Green"]',
    );
    expect(renameValue("Red", renames)).toBe("Crimson");
    expect(renameValue('["Green"]', renames)).toBe('["Green"]');
  });
});

describe("validateCustomFieldValue for the new types", () => {
  const options = ["Red", "Blue"];

  it("checks multi-select values against the options", () => {
    expect(
      validateCustomFieldValue('["Red"]', "multi_select", "Colour", options),
    ).toBeNull();
    expect(
      validateCustomFieldValue('["Pink"]', "multi_select", "Colour", options),
    ).toMatch(/Pink/);
    expect(
      validateCustomFieldValue("Red", "multi_select", "Colour", options),
    ).toMatch(/JSON array/);
  });

  it("checks the shape and size of person lists", () => {
    expect(
      validateCustomFieldValue('["user-1"]', "person", "Approver"),
    ).toBeNull();
    const many = JSON.stringify(Array.from({ length: 21 }, (_, i) => `u${i}`));
    expect(validateCustomFieldValue(many, "person", "Approver")).toMatch(
      /at most 20/,
    );
    expect(validateCustomFieldValue("user-1", "person", "Approver")).toMatch(
      /JSON array/,
    );
  });

  it("checks links and date-times and refuses any formula value", () => {
    expect(
      validateCustomFieldValue("javascript:alert(1)", "url", "Evidence"),
    ).toMatch(/http/);
    expect(
      validateCustomFieldValue("https://example.com", "url", "Evidence"),
    ).toBeNull();
    expect(
      validateCustomFieldValue("2026-12-04T10:00", "datetime", "Stopped"),
    ).toMatch(/offset/);
    expect(validateCustomFieldValue("5", "formula", "Total")).toMatch(
      /calculated/,
    );
  });

  it("normalises values as they are stored", () => {
    expect(
      normalizeCustomFieldValue(
        '["Blue","Red","Blue"]',
        "multi_select",
        options,
      ),
    ).toBe('["Red","Blue"]');
    expect(normalizeCustomFieldValue("[]", "multi_select", options)).toBe("");
    expect(normalizeCustomFieldValue("[]", "person")).toBe("");
    expect(normalizeCustomFieldValue(" HTTPS://Example.com ", "url")).toBe(
      "https://example.com/",
    );
    expect(
      normalizeCustomFieldValue("2026-12-04T10:00:00-02:00", "datetime"),
    ).toBe("2026-12-04T12:00:00.000Z");
  });
});
