import { existsSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { resetDocsIndex } from "../../../apps/api/src/ai-ask/docs";
import { guideOf, PAGE_GUIDES } from "../../../apps/api/src/ai-people/guides";
import { findSections } from "../../../apps/api/src/ai-people/page-help";

const DOCS = path.resolve(__dirname, "../../../apps/docs");

beforeAll(() => {
  process.env.MARGAYA_DOCS_DIR = path.join(DOCS, "core");
  resetDocsIndex();
});

describe("guides of pages", () => {
  it("names guides that exist", () => {
    const missing = Object.values(PAGE_GUIDES).filter(
      (guide) => !existsSync(path.join(DOCS, `${guide}.mdx`)),
    );
    expect(missing).toEqual([]);
  });

  it("falls back to the module's guide for a tab it doesn't know", () => {
    expect(guideOf("quality.spc")).toBe("core/manufacturing/quality");
    expect(guideOf("settings.something-new")).toBe(
      "core/functional/settings-overview",
    );
    expect(guideOf("nowhere")).toBeNull();
    expect(guideOf(undefined)).toBeNull();
  });
});

describe("findSections", () => {
  it("puts the open page's guide first and names no section twice", () => {
    const sections = findSections("how do I convert a quote", "sales.quotes");
    expect(sections[0]?.page).toBe("core/manufacturing/sales");
    expect(new Set(sections).size).toBe(sections.length);
    expect(sections.length).toBeLessThanOrEqual(4);
  });

  it("starts with the guide's introduction when no word fits", () => {
    const [first] = findSections("zzqx", "settings.webhooks");
    expect(first?.page).toBe("core/functional/webhooks");
  });

  it("finds nothing for nonsense without a page", () => {
    expect(findSections("zzqx qqzz", undefined)).toEqual([]);
  });
});
