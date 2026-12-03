import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  BASE_PATH,
  basePathOf,
  DEFAULT_SITE_URL,
  resolveSiteUrl,
  SITE_HOST,
  SITE_URL,
  sitePath,
  siteUrl,
} from "./site-url";

describe("site address", () => {
  it("reads MARGAYA_SITE_URL, as the build does", () => {
    expect(SITE_URL).toBe("https://example.github.io/Margaya");
    expect(BASE_PATH).toBe("/Margaya");
    expect(SITE_HOST).toBe("example.github.io/Margaya");
  });

  it("falls back to the GitHub Pages address without a usable value", () => {
    for (const value of [undefined, "", "  ", "not a url", "ftp://x.test"]) {
      expect(resolveSiteUrl(value)).toBe(DEFAULT_SITE_URL);
    }
    expect(resolveSiteUrl("https://user:pass@x.test")).toBe(DEFAULT_SITE_URL);
  });

  it("drops the query, fragment and trailing slashes", () => {
    expect(resolveSiteUrl("https://margaya.example/?a=1#b")).toBe(
      "https://margaya.example",
    );
    expect(resolveSiteUrl("https://x.github.io/Margaya/")).toBe(
      "https://x.github.io/Margaya",
    );
  });

  it("uses the URL's path as the base path", () => {
    expect(basePathOf("https://margaya.example")).toBe("");
    expect(basePathOf("https://x.github.io/Margaya")).toBe("/Margaya");
  });

  it("puts the base path in front of site paths only", () => {
    expect(sitePath("/")).toBe("/Margaya/");
    expect(sitePath("/docs/core#intro")).toBe("/Margaya/docs/core#intro");
    expect(sitePath("#downloads")).toBe("#downloads");
    expect(sitePath("https://github.com/x")).toBe("https://github.com/x");
    expect(sitePath("//cdn.example/x.js")).toBe("//cdn.example/x.js");
  });

  it("builds absolute URLs under the site address", () => {
    expect(siteUrl()).toBe("https://example.github.io/Margaya");
    expect(siteUrl("/sitemap.xml")).toBe(
      "https://example.github.io/Margaya/sitemap.xml",
    );
  });
});

describe("the default address", () => {
  // The app and the API cannot import from the site, so they keep their own
  // copies of the default. Read them as text and compare.
  const read = (file: string) =>
    readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8");

  it("matches the app's, the API's and the desktop app's defaults", () => {
    expect(read("../../web/src/lib/public-site-url.ts")).toContain(
      `DEFAULT_PUBLIC_SITE_URL = "${DEFAULT_SITE_URL}"`,
    );
    expect(read("../../api/src/utils/docs-url.ts")).toContain(
      `DEFAULT_DOCS_URL = "${DEFAULT_SITE_URL}/docs"`,
    );
    expect(read("../../desktop/src/lib/errors.ts")).toContain(
      `"${DEFAULT_SITE_URL}/docs/core/functional/desktop-app#`,
    );
    expect(read("../../desktop/src-tauri/src/updates.rs")).toContain(
      `DOWNLOAD_PAGE: &str = "${DEFAULT_SITE_URL}/download"`,
    );
    expect(read("../../desktop/src-tauri/tauri.conf.json")).toContain(
      `"homepage": "${DEFAULT_SITE_URL}"`,
    );
  });
});
