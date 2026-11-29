import { describe, expect, it } from "vitest";
import type { PageSummary } from "@/types/page";
import { pageCardMap } from "./page-cards";
import { filterPages } from "./page-picker-dialog";

const labels = { untitled: "Untitled", unavailable: "Page unavailable" };

describe("pageCardMap", () => {
  it("is empty until the cards load, so cards draw as loading", () => {
    expect(pageCardMap(["p1"], undefined, labels).size).toBe(0);
  });

  it("fills resolved pages and marks every other card unavailable", () => {
    const map = pageCardMap(
      ["p1", "p2"],
      [
        {
          pageId: "p1",
          projectId: "proj",
          title: "  ",
          icon: "📝",
          excerpt: "Notes",
        },
      ],
      labels,
    );
    expect(map.get("p1")).toMatchObject({
      title: "Untitled",
      icon: "📝",
      excerpt: "Notes",
      projectId: "proj",
    });
    expect(map.get("p1")?.unavailable).toBeUndefined();
    expect(map.get("p2")).toEqual({
      pageId: "p2",
      projectId: null,
      title: "Page unavailable",
      icon: null,
      excerpt: "",
      unavailable: true,
    });
  });
});

describe("filterPages", () => {
  const page = (id: string, title: string, archived = false) =>
    ({
      id,
      title,
      archivedAt: archived ? "2026-01-01T00:00:00.000Z" : null,
    }) as unknown as PageSummary;

  it("keeps live pages that match, A to Z", () => {
    const pages = [
      page("1", "Roadmap"),
      page("2", "Retro notes"),
      page("3", "Release plan", true),
      page("4", ""),
    ];
    expect(filterPages(pages, "", "Untitled").map((p) => p.id)).toEqual([
      "2",
      "1",
      "4",
    ]);
    expect(filterPages(pages, "RE", "Untitled").map((p) => p.id)).toEqual([
      "2",
    ]);
    expect(filterPages(pages, "untitled", "Untitled").map((p) => p.id)).toEqual(
      ["4"],
    );
  });
});
