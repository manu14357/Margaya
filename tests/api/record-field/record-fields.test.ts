import { describe, expect, it } from "vitest";
import {
  cleanOptions,
  cleanTags,
  fieldKeyOf,
  MAX_RECORD_TAGS,
  MAX_TAG_LENGTH,
  normalizeFieldValue,
} from "../../../apps/api/src/record-field/values";

const field = (
  type: Parameters<typeof normalizeFieldValue>[0]["type"],
  options: string[] = [],
) => ({ type, options });

describe("record field values", () => {
  it("clears with an empty value whatever the type", () => {
    expect(normalizeFieldValue(field("number"), "  ")).toEqual({
      ok: true,
      value: "",
    });
  });

  it("checks numbers, dates and web addresses", () => {
    expect(normalizeFieldValue(field("number"), "12.50")).toEqual({
      ok: true,
      value: "12.5",
    });
    expect(normalizeFieldValue(field("number"), "12abc").ok).toBe(false);
    expect(normalizeFieldValue(field("date"), "2026-12-09")).toEqual({
      ok: true,
      value: "2026-12-09",
    });
    expect(normalizeFieldValue(field("date"), "2026-02-30").ok).toBe(false);
    expect(normalizeFieldValue(field("url"), "javascript:alert(1)").ok).toBe(
      false,
    );
    const url = normalizeFieldValue(field("url"), "https://example.test/a");
    expect(url.ok).toBe(true);
  });

  it("stores yes as true and no as nothing", () => {
    expect(normalizeFieldValue(field("boolean"), "true")).toEqual({
      ok: true,
      value: "true",
    });
    expect(normalizeFieldValue(field("boolean"), "false")).toEqual({
      ok: true,
      value: "",
    });
    expect(normalizeFieldValue(field("boolean"), "yes").ok).toBe(false);
  });

  it("takes only the field's own choices, multi-select in their order", () => {
    const sizes = ["S", "M", "L"];
    expect(normalizeFieldValue(field("dropdown", sizes), "M")).toEqual({
      ok: true,
      value: "M",
    });
    expect(normalizeFieldValue(field("dropdown", sizes), "XL").ok).toBe(false);
    const multi = normalizeFieldValue(
      field("multi_select", sizes),
      JSON.stringify(["L", "S"]),
    );
    expect(multi.ok).toBe(true);
    if (multi.ok) expect(JSON.parse(multi.value)).toEqual(["S", "L"]);
    expect(
      normalizeFieldValue(field("multi_select", sizes), JSON.stringify(["XL"]))
        .ok,
    ).toBe(false);
    expect(normalizeFieldValue(field("multi_select", sizes), "{").ok).toBe(
      false,
    );
  });

  it("caps text", () => {
    expect(normalizeFieldValue(field("text"), "x".repeat(2001)).ok).toBe(false);
  });
});

describe("record field definitions", () => {
  it("makes keys from names", () => {
    expect(fieldKeyOf("Surface finish (Ra)")).toBe("surface_finish_ra");
    expect(fieldKeyOf("Größe")).toBe("gro_e");
    expect(fieldKeyOf("!!!")).toBe("field");
  });

  it("cleans choices", () => {
    expect(cleanOptions([" A ", "B", "A", "", "  "])).toEqual(["A", "B"]);
  });
});

describe("record tags", () => {
  it("trims, single-spaces and drops repeats ignoring case", () => {
    expect(cleanTags(["  long   lead ", "Long lead", "", "RoHS"])).toEqual([
      "long lead",
      "RoHS",
    ]);
  });

  it("caps each tag's length", () => {
    expect(cleanTags(["x".repeat(MAX_TAG_LENGTH + 10)])[0]).toHaveLength(
      MAX_TAG_LENGTH,
    );
  });

  it("knows its cap", () => {
    expect(MAX_RECORD_TAGS).toBe(30);
  });
});
