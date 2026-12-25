import { type DatabaseData, normalizeDatabase } from "@margaya/editor-schema";
import { describe, expect, it } from "vitest";
import { deleteOption, deleteProperty, deleteRows, setCell } from "./ops";
import { revertChange } from "./revert";

const base = () =>
  normalizeDatabase({
    properties: [
      { id: "name", name: "Name", type: "title", position: 1 },
      { id: "price", name: "Price", type: "number", position: 2 },
      {
        id: "status",
        name: "Status",
        type: "select",
        position: 3,
        options: [{ id: "todo", name: "Todo", color: "gray", position: 1 }],
      },
    ],
    rows: [1, 2].map((n) => ({
      id: `r${n}`,
      position: n,
      createdAt: "2026-12-01T00:00:00.000Z",
      cells: { name: `Row ${n}`, price: n, status: "todo" },
    })),
    views: [
      {
        id: "v",
        name: "All",
        type: "table",
        position: 1,
        filter: {
          type: "group",
          id: "root",
          mode: "and",
          children: [
            {
              type: "condition",
              id: "c",
              propertyId: "price",
              operator: "gt",
              value: 0,
            },
          ],
        },
        sorts: [{ propertyId: "price", direction: "desc" }],
      },
    ],
  });

const apply = (
  change: (data: DatabaseData) => DatabaseData,
  since: (data: DatabaseData) => DatabaseData = (data) => data,
) => {
  const before = base();
  const after = normalizeDatabase(change(before));
  return normalizeDatabase(revertChange(since(after), before, after));
};

describe("revertChange", () => {
  it("brings back a deleted property with its values, filter and sort", () => {
    expect(apply((data) => deleteProperty(data, "price"))).toEqual(base());
  });

  it("brings back a deleted row and option", () => {
    expect(apply((data) => deleteRows(data, ["r1"]))).toEqual(base());
    expect(apply((data) => deleteOption(data, "status", "todo"))).toEqual(
      base(),
    );
  });

  it("keeps what was edited in the meantime", () => {
    const back = apply(
      (data) => deleteProperty(data, "price"),
      (data) => ({
        ...setCell(deleteRows(data, ["r2"]), "r1", "name", "Renamed"),
        views: data.views.map((view) => ({
          ...view,
          sorts: [{ propertyId: "name", direction: "asc" as const }],
        })),
      }),
    );
    expect(back.rows).toHaveLength(1);
    expect(back.rows[0]?.cells).toMatchObject({ name: "Renamed", price: 1 });
    expect(back.views[0]?.sorts).toEqual([
      { propertyId: "name", direction: "asc" },
    ]);
    expect(back.views[0]?.filter.children).toHaveLength(1);
  });
});
