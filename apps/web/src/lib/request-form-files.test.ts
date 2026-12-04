import { describe, expect, it } from "vitest";
import { addPickedFiles, isAcceptedFormFile } from "./request-form-files";

const file = (name: string, type: string, size = 1000) => ({
  name,
  type,
  size,
});
const limits = { maxFiles: 2, maxBytes: 5000 };

describe("request form files", () => {
  it("takes photos and PDFs, by type or by extension when the type is blank", () => {
    expect(isAcceptedFormFile(file("a.jpg", "image/jpeg"))).toBe(true);
    expect(isAcceptedFormFile(file("scan.pdf", "application/pdf"))).toBe(true);
    expect(isAcceptedFormFile(file("IMG_1.HEIC", ""))).toBe(true);
    expect(isAcceptedFormFile(file("logo.svg", "image/svg+xml"))).toBe(false);
    expect(isAcceptedFormFile(file("notes.txt", ""))).toBe(false);
  });

  it("keeps good files and reports the first problem", () => {
    const result = addPickedFiles(
      [],
      [
        file("a.png", "image/png"),
        file("evil.html", "text/html"),
        file("huge.jpg", "image/jpeg", 9000),
      ],
      limits,
    );
    expect(result.files.map((item) => item.name)).toEqual(["a.png"]);
    expect(result.problem).toEqual({ kind: "type", name: "evil.html" });
  });

  it("stops at the file cap", () => {
    const current = [file("a.png", "image/png")];
    const result = addPickedFiles(
      current,
      [file("b.png", "image/png"), file("c.png", "image/png")],
      limits,
    );
    expect(result.files).toHaveLength(2);
    expect(result.problem).toEqual({ kind: "tooMany", count: 2 });
    expect(current).toHaveLength(1);
  });

  it("refuses a file over the size cap", () => {
    const result = addPickedFiles(
      [],
      [file("big.jpg", "image/jpeg", 6000)],
      limits,
    );
    expect(result.files).toEqual([]);
    expect(result.problem).toEqual({ kind: "tooLarge", name: "big.jpg" });
  });
});
