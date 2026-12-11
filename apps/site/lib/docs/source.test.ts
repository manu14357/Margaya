import { describe, expect, it } from "vitest";
import { parseDocSource, resolveDocLink } from "./source";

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
