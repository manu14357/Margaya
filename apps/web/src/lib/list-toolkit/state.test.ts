import { describe, expect, it } from "vitest";
import {
  applyViewPatch,
  hiddenColumnsKey,
  isViewShown,
  readHiddenColumns,
  toggleColumn,
  viewFiltersOf,
  writeHiddenColumns,
} from "./state";

const KEYS = ["q", "status", "supplierId", "sort", "page"];

function memory() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

describe("hidden columns", () => {
  it("are kept per workspace, list and person", () => {
    expect(hiddenColumnsKey("w1", "purchase-orders", "u1")).not.toBe(
      hiddenColumnsKey("w1", "purchase-orders", "u2"),
    );
    expect(hiddenColumnsKey("w1", "items", "u1")).not.toBe(
      hiddenColumnsKey("w1", "purchase-orders", "u1"),
    );
  });

  it("round-trip and drop columns the list no longer has", () => {
    const store = memory();
    writeHiddenColumns(store, "k", ["total", "gone"]);
    expect(readHiddenColumns(store, "k", ["total", "due"])).toEqual(["total"]);
    writeHiddenColumns(store, "k", null);
    expect(readHiddenColumns(store, "k", ["total"])).toBeNull();
  });

  it("read nothing from a broken or missing store", () => {
    const store = memory();
    store.setItem("k", "{oops");
    expect(readHiddenColumns(store, "k", ["a"])).toBeNull();
    expect(readHiddenColumns(null, "k", ["a"])).toBeNull();
    store.setItem("k", '{"a":1}');
    expect(readHiddenColumns(store, "k", ["a"])).toBeNull();
  });

  it("toggle one column", () => {
    expect(toggleColumn(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleColumn(["a", "b"], "a")).toEqual(["b"]);
  });
});

describe("views and the address", () => {
  it("save the list's filters and sort, never the page", () => {
    expect(
      viewFiltersOf(
        { q: "bolt", status: "", sort: "due", page: "3", other: "x" },
        KEYS,
      ),
    ).toEqual({ q: "bolt", sort: "due" });
  });

  it("apply by writing every key, clearing the rest", () => {
    expect(applyViewPatch({ status: "late", sort: "due" }, KEYS)).toEqual({
      q: "",
      status: "late",
      supplierId: "",
      sort: "due",
      page: "",
    });
  });

  it("tell whether the list shows a view", () => {
    const view = { status: "late" };
    expect(isViewShown(view, { status: "late", page: "2" }, KEYS)).toBe(true);
    expect(isViewShown(view, { status: "late", q: "x" }, KEYS)).toBe(false);
    expect(isViewShown(view, {}, KEYS)).toBe(false);
  });
});
