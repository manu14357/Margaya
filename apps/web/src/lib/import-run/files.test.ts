import { describe, expect, it } from "vitest";
import {
  MAX_PAGE_IMPORT_BYTES,
  MAX_PAGE_IMPORT_FILES,
  preparePageImport,
} from "./files";

function file(name: string, content = "x", relativePath = "") {
  const made = new File([content], name);
  if (relativePath) {
    Object.defineProperty(made, "webkitRelativePath", { value: relativePath });
  }
  return made;
}

function sized(name: string, size: number) {
  const made = file(name);
  Object.defineProperty(made, "size", { value: size });
  return made;
}

describe("preparePageImport", () => {
  it("sends a single zip as it is", async () => {
    const zip = file("export.zip", "zip bytes");
    expect(await preparePageImport([zip])).toEqual({
      ok: true,
      file: zip,
      fileName: "export.zip",
    });
  });

  it("refuses a zip over the size limit", async () => {
    expect(
      await preparePageImport([sized("big.zip", MAX_PAGE_IMPORT_BYTES + 1)]),
    ).toEqual({ ok: false, problem: "tooLarge" });
  });

  it("packs loose files into one zip", async () => {
    const result = await preparePageImport([
      file("Home.md", "# Home"),
      file("logo.png", "png"),
    ]);
    expect(result).toMatchObject({ ok: true, fileName: "Home.md" });
    if (!result.ok) throw new Error("expected a zip");
    expect(result.file.type).toBe("application/zip");
    const bytes = new Uint8Array(await result.file.arrayBuffer());
    const end = new DataView(bytes.buffer, bytes.length - 22);
    expect(end.getUint16(10, true)).toBe(2);
  });

  it("keeps the folder paths of a picked folder and names it", async () => {
    const result = await preparePageImport([
      file("a.md", "a", "handbook/a.md"),
      file("b.html", "b", "handbook/team/b.html"),
    ]);
    expect(result).toMatchObject({ ok: true, fileName: "handbook" });
    if (!result.ok) throw new Error("expected a zip");
    const text = new TextDecoder().decode(await result.file.arrayBuffer());
    expect(text).toContain("handbook/team/b.html");
  });

  it("needs at least one Markdown or HTML file", async () => {
    expect(await preparePageImport([file("a.png"), file("b.pdf")])).toEqual({
      ok: false,
      problem: "noPages",
    });
    expect(await preparePageImport([file("a.zip"), file("b.zip")])).toEqual({
      ok: false,
      problem: "noPages",
    });
  });

  it("refuses too many or too large files before reading them", async () => {
    const many = Array.from({ length: MAX_PAGE_IMPORT_FILES + 1 }, (_, index) =>
      file(`p${index}.md`),
    );
    expect(await preparePageImport(many)).toEqual({
      ok: false,
      problem: "tooMany",
    });
    expect(
      await preparePageImport([
        file("a.md"),
        sized("video.mp4", MAX_PAGE_IMPORT_BYTES),
      ]),
    ).toEqual({ ok: false, problem: "tooLarge" });
  });
});
