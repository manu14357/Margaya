import { describe, expect, it } from "vitest";
import { createElement } from "../src/create.js";
import type { PageElement } from "../src/elements.js";
import { pageCardItems, pageCardSignature } from "../src/render/page-card.js";
import { buildElementDrawing, type TextItem } from "../src/render/shapes.js";
import { renderToSvg } from "../src/render/svg.js";
import { extractBoardText, pageIdsOf } from "../src/text.js";
import { parseElement, sanitizeElements } from "../src/validate.js";

const measure = (text: string) => text.length * 7;

function card(props: Partial<PageElement> = {}): PageElement {
  return createElement("page", { id: "card", pageId: "page_1", ...props });
}

function texts(items: ReturnType<typeof pageCardItems>): string[] {
  return items
    .filter((item): item is TextItem => item.kind === "text")
    .flatMap((item) => item.lines);
}

describe("page card element", () => {
  it("is created with a card size and no page yet", () => {
    const element = createElement("page");
    expect(element.type).toBe("page");
    expect(element.pageId).toBe("");
    expect(element.width).toBeGreaterThan(200);
    expect(element.height).toBeGreaterThan(80);
  });

  it("validates the page id like a task card's task id", () => {
    const valid = parseElement({ ...card(), extra: "dropped" });
    expect(valid).toMatchObject({ type: "page", pageId: "page_1" });
    expect(valid).not.toHaveProperty("extra");
    expect(parseElement({ ...card(), pageId: "" })).toBeNull();
    expect(parseElement({ ...card(), pageId: "../x y" })).toBeNull();
    expect(parseElement({ ...card(), pageId: 42 })).toBeNull();
    expect(
      sanitizeElements([card(), { ...card(), pageId: null }]),
    ).toHaveLength(1);
  });

  it("lists linked pages once and adds no board text", () => {
    const elements = [
      card({ id: "a", pageId: "p1" }),
      card({ id: "b", pageId: "p2" }),
      card({ id: "c", pageId: "p1" }),
      card({ id: "d", pageId: "p3", deleted: true }),
    ];
    expect(pageIdsOf(elements).sort()).toEqual(["p1", "p2"]);
    expect(extractBoardText(elements)).toBe("");
  });

  it("draws a loading card until the page is known", () => {
    const items = pageCardItems(card(), {
      theme: "light",
      measure,
      page: null,
    });
    expect(texts(items)).toEqual([]);
    expect(items.length).toBeGreaterThan(2);
  });

  it("draws the icon, title and excerpt of the page", () => {
    const items = pageCardItems(card({ width: 300, height: 140 }), {
      theme: "light",
      measure,
      page: {
        title: "Launch plan",
        icon: "🚀",
        excerpt: "Goals for the quarter and who owns them.",
      },
    });
    const lines = texts(items);
    expect(lines[0]).toBe("🚀");
    expect(lines).toContain("Launch plan");
    expect(lines.join(" ")).toContain("Goals for the quarter");
  });

  it("uses the page glyph without an icon and leaves out what doesn't fit", () => {
    const items = pageCardItems(card({ width: 300, height: 52 }), {
      theme: "dark",
      measure,
      page: { title: "Notes", icon: null, excerpt: "Hidden below the fold" },
    });
    expect(texts(items)).toEqual(["Notes"]);
  });

  it("follows the page in the drawing cache signature", () => {
    const page = { title: "A", icon: null, excerpt: "" };
    expect(pageCardSignature(page)).not.toBe(
      pageCardSignature({ ...page, title: "B" }),
    );
    expect(pageCardSignature(null)).not.toBe(pageCardSignature(page));
  });

  it("renders through the shared drawing and the SVG renderer", () => {
    const drawing = buildElementDrawing(card(), {
      theme: "light",
      measure,
      background: "#ffffff",
      page: { title: "Spec", icon: null, excerpt: "" },
    });
    expect(texts(drawing.items)).toContain("Spec");

    const svg = renderToSvg([card()], {
      resolvePage: (id) =>
        id === "page_1"
          ? { title: "Roadmap <draft>", icon: null, excerpt: "Q3" }
          : null,
    });
    expect(svg).toContain("Roadmap &lt;draft&gt;");
    expect(svg).toContain("Q3");
    expect(renderToSvg([card()])).not.toContain("Roadmap");
  });
});
