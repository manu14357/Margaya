import { describe, expect, it } from "vitest";
import { withNote } from "../../../apps/api/src/pdf/service";
import type { PdfSpec } from "../../../apps/api/src/pdf/spec";

const spec = {
  fileName: "traveler",
  title: "WO-1",
  blocks: [{ type: "text", text: "Body" }],
} as unknown as PdfSpec;

describe("withNote", () => {
  it("prints the note first, under its own heading", () => {
    const out = withNote(spec, "  Rush order  ");
    expect(out.blocks.slice(0, 3)).toEqual([
      { type: "heading", text: { t: "pdf:note.title" } },
      { type: "text", text: "Rush order" },
      { type: "text", text: "Body" },
    ]);
  });

  it("leaves the document alone without a note", () => {
    expect(withNote(spec, undefined)).toBe(spec);
    expect(withNote(spec, "   ")).toBe(spec);
  });
});
