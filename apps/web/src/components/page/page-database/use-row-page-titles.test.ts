import {
  createDatabase,
  type DatabaseData,
  newRow,
  normalizeDatabase,
} from "@margaya/editor-schema";
import { describe, expect, it } from "vitest";
import { renamedRowPages, rowTitlesFromPages } from "./use-row-page-titles";

const LABELS = {
  name: "Name",
  status: "Status",
  statusOptions: ["To do", "Doing", "Done"] as [string, string, string],
  date: "Date",
  view: "Table",
};

const base = createDatabase("table", LABELS);

function withRows(titles: Record<string, string | null>): DatabaseData {
  const title = base.properties[0]?.id ?? "";
  return normalizeDatabase({
    ...base,
    rows: Object.entries(titles).map(([id, value], index) => ({
      ...newRow(index + 1),
      id,
      pageId: id === "plain" ? null : `page-${id}`,
      cells: value === null ? {} : { [title]: value },
    })),
  });
}

describe("renamedRowPages", () => {
  it("lists the pages of rows whose title changed", () => {
    const before = withRows({ a: "One", b: "Two", plain: "Three" });
    const after = withRows({ a: "One renamed", b: "Two", plain: "Other" });
    expect([...renamedRowPages(before, after)]).toEqual([
      ["page-a", "One renamed"],
    ]);
  });
});

describe("rowTitlesFromPages", () => {
  it("copies a page's title the first time it is seen and when it changes", () => {
    const seen = new Map<string, string>();
    const data = withRows({ a: "Row", b: "Same" });
    const pages = [
      { id: "page-a", title: "Page title" },
      { id: "page-b", title: "Same" },
    ];
    expect(rowTitlesFromPages(data, pages, seen)).toEqual([
      { rowId: "a", title: "Page title" },
    ]);
    // Unchanged pages are left alone, even if the row differs meanwhile
    // (renamed in the database, its page not refreshed yet).
    const renamedRow = withRows({ a: "Renamed in the table", b: "Same" });
    expect(rowTitlesFromPages(renamedRow, pages, seen)).toEqual([]);
    expect(
      rowTitlesFromPages(
        renamedRow,
        [
          { id: "page-a", title: "" },
          pages[1] as { id: string; title: string },
        ],
        seen,
      ),
    ).toEqual([{ rowId: "a", title: null }]);
  });

  it("skips pages being renamed from here", () => {
    const data = withRows({ a: "Row" });
    expect(
      rowTitlesFromPages(
        data,
        [{ id: "page-a", title: "Old" }],
        new Map(),
        new Set(["page-a"]),
      ),
    ).toEqual([]);
  });
});
