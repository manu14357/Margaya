import { describe, expect, it } from "vitest";
import {
  getAllDocPages,
  getDocsRedirects,
  getDocsTabs,
  parseDocSource,
  resolveDocLink,
} from "./source";

describe("parseDocSource", () => {
  it("reads plain and quoted frontmatter values", () => {
    const { frontmatter, body } = parseDocSource(
      [
        "---",
        "title: emptyTaskTrash",
        "description: 'Empty a project''s trash'",
        'openapi: "POST /trash/project/{projectId}/empty"',
        "---",
        "Body",
      ].join("\n"),
    );

    expect(frontmatter).toEqual({
      title: "emptyTaskTrash",
      description: "Empty a project's trash",
      openapi: "POST /trash/project/{projectId}/empty",
    });
    expect(body).toBe("Body");
  });

  it("leaves doubled apostrophes alone outside single quotes", () => {
    const { frontmatter } = parseDocSource(
      "---\ntitle: \"Rock ''n roll\"\n---\n",
    );

    expect(frontmatter.title).toBe("Rock ''n roll");
  });
});

// vitest.config.ts publishes the site under /Margaya, as GitHub Pages would.
describe("resolveDocLink", () => {
  it("puts the base path in front of website and docs links", () => {
    expect(resolveDocLink("index", "site:/download")).toBe("/Margaya/download");
    expect(resolveDocLink("index", "/docs/core#intro")).toBe(
      "/Margaya/docs/core#intro",
    );
    // The first docs link reads every page once.
  }, 30_000);

  it("leaves outside links and fragments alone", () => {
    expect(resolveDocLink("index", "https://example.com/a")).toBe(
      "https://example.com/a",
    );
    expect(resolveDocLink("index", "#top")).toBe("#top");
  });
});

// The docs are split by what the reader came for, so project work and plant
// work never share a sidebar.
describe("docs tabs", () => {
  it("has the six tabs, in navbar order", () => {
    expect(getDocsTabs().map((tab) => tab.tab)).toEqual([
      "Get started",
      "Projects & work",
      "Manufacturing",
      "Administration",
      "Self-hosting",
      "API Reference",
    ]);
  }, 30_000);

  it("keeps every manufacturing guide in the Manufacturing tab", () => {
    const pages = getAllDocPages();
    const manufacturing = pages.filter((page) =>
      page.id.startsWith("core/manufacturing/"),
    );
    expect(manufacturing.length).toBeGreaterThan(25);
    for (const page of manufacturing) {
      expect(page.tab, page.id).toBe("Manufacturing");
    }
    for (const page of pages.filter((entry) => entry.tab === "Manufacturing")) {
      expect(page.id, page.tab).toMatch(/^core\/manufacturing\//);
    }
  });

  it("opens each tab on its first page", () => {
    const hrefs = Object.fromEntries(
      getDocsTabs().map((tab) => [tab.tab, tab.href]),
    );
    expect(hrefs["Get started"]).toBe("/docs");
    expect(hrefs.Manufacturing).toBe("/docs/core/manufacturing");
    expect(hrefs["Self-hosting"]).toBe("/docs/core/installation");
  });

  it("redirects every moved page to a page that exists", () => {
    const hrefs = new Set(getAllDocPages().map((page) => page.href));
    const redirects = getDocsRedirects();
    expect(
      redirects.some(
        (entry) => entry.slug.join("/") === "core/functional/items",
      ),
    ).toBe(true);
    for (const redirect of redirects) {
      expect(
        hrefs.has(redirect.href.replace(/^\/Margaya/, "")),
        redirect.href,
      ).toBe(true);
      // A redirect never hides a page that still exists.
      expect(hrefs.has(`/docs/${redirect.slug.join("/")}`)).toBe(false);
    }
  });

  it("follows redirects in links written with the old path", () => {
    expect(resolveDocLink("index", "/core/functional/lots#trace-a-lot")).toBe(
      "/Margaya/docs/core/manufacturing/lots#trace-a-lot",
    );
  });
});
