import { describe, expect, it } from "vitest";
import { PAGE_LIMITS } from "../../../apps/api/src/page/types";
import {
  planPages,
  titleFromName,
} from "../../../apps/api/src/page-import/plan";
import type { ZipEntry } from "../../../apps/api/src/page-import/zip";

function entries(...paths: string[]): ZipEntry[] {
  return paths.map((path, index) => ({
    path,
    size: 10,
    compressedSize: 10,
    method: 0,
    crc: 0,
    offset: index * 100,
  }));
}

/** The tree as indented titles, in order. */
function outline(paths: string[]) {
  const plan = planPages(entries(...paths));
  return plan.pages.map(
    (page) => `${"  ".repeat(page.depth - 1)}${page.title}`,
  );
}

describe("titleFromName", () => {
  it("drops the id an export adds to names", () => {
    expect(titleFromName("Launch plan 0123456789abcdef0123456789abcdef")).toBe(
      "Launch plan",
    );
    expect(titleFromName("Notes-3f2504e0-4f89-11d3-9a0c-0305e82c3301")).toBe(
      "Notes",
    );
  });

  it("never returns an empty title", () => {
    expect(titleFromName("0123456789abcdef0123456789abcdef")).not.toBe("");
  });
});

describe("planPages", () => {
  it("builds the tree from folders", () => {
    expect(
      outline([
        "export/Home.md",
        "export/Home/Team.md",
        "export/Home/Team/Rules.html",
        "export/Home/assets/logo.png",
        "export/Guides/index.md",
        "export/Guides/Setup.md",
        "export/Loose/Only.md",
        "export/Zeta.md",
      ]),
    ).toEqual([
      "Guides",
      "  Setup",
      "Home",
      "  Team",
      "    Rules",
      "Loose",
      "  Only",
      "Zeta",
    ]);
  });

  it("keeps other files for links and ignores system files", () => {
    const plan = planPages(
      entries(
        "a.md",
        "img/a.png",
        "__MACOSX/a.md",
        ".git/config",
        "docs/.DS_Store",
        "Thumbs.db",
      ),
    );
    expect(plan.pages.map((page) => page.ref)).toEqual(["a.md"]);
    expect([...plan.files.keys()]).toEqual(["img/a.png"]);
  });

  it("moves pages deeper than the limit up to the last level", () => {
    const chain = Array.from(
      { length: PAGE_LIMITS.depth + 2 },
      (_, index) =>
        `${Array.from({ length: index }, (_, at) => `p${at}`).join("/")}${index ? "/" : ""}p${index}.md`,
    );
    const plan = planPages(entries(...chain));
    expect(Math.max(...plan.pages.map((page) => page.depth))).toBe(
      PAGE_LIMITS.depth,
    );
    expect(plan.flattened).toBe(2);
  });

  it("refuses an archive without pages", () => {
    expect(() => planPages(entries("a.png", "b.pdf"))).toThrow(
      /no Markdown or HTML files/,
    );
  });

  it("refuses more than 1,000 pages", () => {
    const many = Array.from({ length: 1001 }, (_, index) => `p${index}.md`);
    expect(() => planPages(entries(...many))).toThrow(/more than 1,000 pages/);
  });

  describe("links", () => {
    const plan = planPages(
      entries(
        "wiki/Home.md",
        "wiki/Home/Team Rules.md",
        "wiki/Home/pics/a b.png",
        "wiki/Other.html",
      ),
    );
    const home = plan.pages.find((page) => page.title === "Home");
    const rules = plan.pages.find((page) => page.title === "Team Rules");
    const other = plan.pages.find((page) => page.title === "Other");
    const fromHome = plan.resolver("wiki/Home.md");
    const fromRules = plan.resolver("wiki/Home/Team Rules.md");

    it("resolves relative links to pages", () => {
      expect(fromHome("Home/Team%20Rules.md")).toEqual({
        kind: "page",
        pageId: rules?.id,
        title: "Team Rules",
      });
      expect(fromHome("./Other.html#part")).toMatchObject({
        kind: "page",
        pageId: other?.id,
      });
      expect(fromRules("../Home.md?x=1")).toMatchObject({
        kind: "page",
        pageId: home?.id,
      });
      // Without the extension, and in another letter case.
      expect(fromRules("../other")).toMatchObject({
        kind: "page",
        pageId: other?.id,
      });
    });

    it("uses the title a page was given later", () => {
      if (!other) throw new Error("fixture");
      plan.setTitle(other, "Renamed");
      expect(fromHome("Other.html")).toMatchObject({ title: "Renamed" });
    });

    it("resolves files of the archive", () => {
      expect(fromRules("pics/a%20b.png")).toEqual({
        kind: "file",
        path: "wiki/Home/pics/a b.png",
      });
    });

    it("never resolves above the archive", () => {
      expect(fromHome("../../../etc/passwd")).toEqual({ kind: "missing" });
      expect(fromHome("nothing-here.md")).toEqual({ kind: "missing" });
      expect(fromHome("")).toEqual({ kind: "missing" });
    });

    it("tells web addresses from unsafe ones", () => {
      expect(fromHome("https://example.com/a")).toEqual({
        kind: "external",
        href: "https://example.com/a",
      });
      expect(fromHome("//example.com/a")).toEqual({
        kind: "external",
        href: "https://example.com/a",
      });
      expect(fromHome("mailto:someone@example.com").kind).toBe("external");
      expect(fromHome("#section")).toEqual({ kind: "anchor" });
      for (const href of [
        "javascript:alert(1)",
        " JaVaScRiPt:alert(1)",
        "data:text/html;base64,PHNjcmlwdD4=",
        "file:///etc/passwd",
        "vbscript:x",
      ]) {
        expect(fromHome(href)).toEqual({ kind: "unsafe" });
      }
    });
  });
});
