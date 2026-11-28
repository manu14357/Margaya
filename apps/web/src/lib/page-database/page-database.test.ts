import {
  type DatabaseCellValue,
  type DatabaseData,
  type DatabaseFilterGroup,
  type DatabaseFilterOperator,
  newProperty,
  normalizeDatabase,
} from "@margaya/editor-schema";
import { describe, expect, it } from "vitest";
import { monthGrid, rowsByDay, shiftMonth } from "./calendar";
import {
  addOption,
  addProperty,
  addRow,
  addView,
  changePropertyType,
  deleteOption,
  deleteProperty,
  deleteRows,
  deleteView,
  duplicateRow,
  duplicateView,
  moveColumn,
  moveColumnBy,
  moveRow,
  moveRowBy,
  orderedColumns,
  setCell,
  setColumn,
  updateOption,
} from "./ops";
import {
  countConditions,
  EMPTY_GROUP,
  groupRows,
  matchesFilter,
  operatorsFor,
  sortRows,
  updateFilterNode,
  valueForGroupMove,
  viewRows,
} from "./query";
import { computeStat, statsFor } from "./stats";

function base(): DatabaseData {
  return normalizeDatabase({
    title: "Plan",
    properties: [
      { id: "name", name: "Name", type: "title", position: 1 },
      {
        id: "status",
        name: "Status",
        type: "select",
        position: 2,
        options: [
          { id: "todo", name: "To do", color: "gray", position: 1 },
          { id: "doing", name: "Doing", color: "orange", position: 2 },
          { id: "done", name: "Done", color: "green", position: 3 },
        ],
      },
      {
        id: "tags",
        name: "Tags",
        type: "multiSelect",
        position: 3,
        options: [
          { id: "a", name: "Alpha", color: "blue", position: 1 },
          { id: "b", name: "Beta", color: "red", position: 2 },
        ],
      },
      { id: "points", name: "Points", type: "number", position: 4 },
      { id: "ok", name: "OK", type: "checkbox", position: 5 },
      { id: "due", name: "Due", type: "date", position: 6 },
      { id: "who", name: "Who", type: "member", position: 7 },
    ],
    rows: [
      {
        id: "r1",
        position: 1,
        createdAt: "2026-01-01T10:00:00Z",
        cells: {
          name: "Alpha task",
          status: "done",
          tags: ["a", "b"],
          points: 5,
          ok: true,
          due: "2026-03-02",
          who: ["u1"],
        },
      },
      {
        id: "r2",
        position: 2,
        createdAt: "2026-01-02T10:00:00Z",
        cells: {
          name: "beta",
          status: "todo",
          tags: ["b"],
          points: 1,
          due: "2026-03-15",
        },
      },
      {
        id: "r3",
        position: 3,
        createdAt: "2026-01-03T10:00:00Z",
        cells: { name: "Gamma", points: 3, who: ["u1", "u2"] },
      },
      { id: "r4", position: 4, createdAt: "2026-01-04T10:00:00Z", cells: {} },
    ],
    views: [{ id: "v1", name: "Table", type: "table", position: 1 }],
    people: { u1: "Ann", u2: "Bo" },
  });
}

function filterOf(
  mode: "and" | "or",
  children: DatabaseFilterGroup["children"],
): DatabaseFilterGroup {
  return { type: "group", id: "root", mode, children };
}

function ids(rows: { id: string }[]) {
  return rows.map((row) => row.id);
}

describe("filters", () => {
  const data = base();
  const pass = (filter: DatabaseFilterGroup) =>
    data.rows
      .filter((row) => matchesFilter(data, row, filter))
      .map((r) => r.id);
  const condition = (
    propertyId: string,
    operator: DatabaseFilterOperator,
    value: DatabaseCellValue = null,
  ) => ({
    type: "condition" as const,
    id: `${propertyId}-${operator}`,
    propertyId,
    operator,
    value,
  });

  it("matches text operators case-insensitively", () => {
    expect(
      pass(filterOf("and", [condition("name", "contains", "TA")])),
    ).toEqual(["r1", "r2"]);
    expect(
      pass(filterOf("and", [condition("name", "startsWith", "gam")])),
    ).toEqual(["r3"]);
    expect(
      pass(filterOf("and", [condition("name", "endsWith", "task")])),
    ).toEqual(["r1"]);
    expect(pass(filterOf("and", [condition("name", "is", "BETA")]))).toEqual([
      "r2",
    ]);
    expect(pass(filterOf("and", [condition("name", "isNot", "beta")]))).toEqual(
      ["r1", "r3", "r4"],
    );
    expect(
      pass(filterOf("and", [condition("name", "notContains", "a")])),
    ).toEqual(["r4"]);
  });

  it("matches numbers, dates, checkboxes and empties", () => {
    expect(pass(filterOf("and", [condition("points", "gte", 3)]))).toEqual([
      "r1",
      "r3",
    ]);
    expect(pass(filterOf("and", [condition("points", "lt", 3)]))).toEqual([
      "r2",
    ]);
    expect(pass(filterOf("and", [condition("points", "neq", 5)]))).toEqual([
      "r2",
      "r3",
      "r4",
    ]);
    expect(
      pass(filterOf("and", [condition("due", "before", "2026-03-10")])),
    ).toEqual(["r1"]);
    expect(
      pass(filterOf("and", [condition("due", "on", "2026-03-15")])),
    ).toEqual(["r2"]);
    expect(pass(filterOf("and", [condition("ok", "checked")]))).toEqual(["r1"]);
    expect(pass(filterOf("and", [condition("ok", "unchecked")]))).toEqual([
      "r2",
      "r3",
      "r4",
    ]);
    expect(pass(filterOf("and", [condition("due", "isEmpty")]))).toEqual([
      "r3",
      "r4",
    ]);
    expect(pass(filterOf("and", [condition("tags", "isNotEmpty")]))).toEqual([
      "r1",
      "r2",
    ]);
  });

  it("matches selects and lists", () => {
    expect(
      pass(filterOf("and", [condition("status", "isAnyOf", ["done", "todo"])])),
    ).toEqual(["r1", "r2"]);
    expect(
      pass(filterOf("and", [condition("status", "isNoneOf", ["done"])])),
    ).toEqual(["r2", "r3", "r4"]);
    expect(
      pass(filterOf("and", [condition("tags", "containsAll", ["a", "b"])])),
    ).toEqual(["r1"]);
    expect(
      pass(filterOf("and", [condition("tags", "containsAny", ["b"])])),
    ).toEqual(["r1", "r2"]);
    expect(
      pass(filterOf("and", [condition("tags", "containsNone", ["a"])])),
    ).toEqual(["r2", "r3", "r4"]);
    expect(
      pass(filterOf("and", [condition("tags", "notContainsAll", ["a", "b"])])),
    ).toEqual(["r2", "r3", "r4"]);
    expect(
      pass(filterOf("and", [condition("who", "containsAny", ["u2"])])),
    ).toEqual(["r3"]);
  });

  it("combines conditions with nested AND/OR groups", () => {
    const tree = filterOf("or", [
      condition("status", "isAnyOf", ["done"]),
      {
        type: "group",
        id: "g",
        mode: "and",
        children: [condition("points", "gt", 2), condition("due", "isEmpty")],
      },
    ]);
    expect(pass(tree)).toEqual(["r1", "r3"]);
    expect(countConditions(tree)).toBe(3);
    const withoutDone = updateFilterNode(tree, "status-isAnyOf", () => null);
    expect(pass(withoutDone)).toEqual(["r3"]);
    // An unfinished condition keeps every row.
    expect(
      pass(filterOf("and", [condition("name", "contains", "")])),
    ).toHaveLength(4);
    // An empty group passes everything.
    expect(pass(filterOf("or", []))).toHaveLength(4);
  });

  it("offers operators by type", () => {
    expect(operatorsFor("checkbox")).toEqual(["checked", "unchecked"]);
    expect(operatorsFor("select")[0]).toBe("isAnyOf");
    expect(operatorsFor("member")).toContain("containsAll");
  });
});

describe("sorting", () => {
  const data = base();
  it("sorts by several keys with empty values last", () => {
    expect(
      ids(
        sortRows(data, data.rows, [
          { propertyId: "points", direction: "desc" },
        ]),
      ),
    ).toEqual(["r1", "r3", "r2", "r4"]);
    expect(
      ids(
        sortRows(data, data.rows, [{ propertyId: "name", direction: "asc" }]),
      ),
    ).toEqual(["r1", "r2", "r3", "r4"]);
    // Selects sort by option order: todo before done.
    expect(
      ids(
        sortRows(data, data.rows, [{ propertyId: "status", direction: "asc" }]),
      ),
    ).toEqual(["r2", "r1", "r3", "r4"]);
    expect(
      ids(
        sortRows(data, data.rows, [
          { propertyId: "ok", direction: "desc" },
          { propertyId: "points", direction: "asc" },
        ]),
      ),
    ).toEqual(["r1", "r2", "r3", "r4"]);
  });

  it("keeps the manual order without sorts, and searches every value", () => {
    const moved = moveRow(data, "r4", { beforeId: "r1" });
    expect(ids(viewRows(moved, moved.views[0] as never))).toEqual([
      "r4",
      "r1",
      "r2",
      "r3",
    ]);
    expect(ids(viewRows(data, data.views[0] as never, "beta"))).toEqual([
      "r1",
      "r2",
    ]);
    expect(ids(viewRows(data, data.views[0] as never, "ann"))).toEqual([
      "r1",
      "r3",
    ]);
  });
});

describe("grouping", () => {
  const data = base();
  it("groups by select in option order with an empty group last", () => {
    const groups = groupRows(
      data,
      {
        groupBy: {
          propertyId: "status",
          hideEmpty: false,
          dateBucket: "month",
        },
      },
      data.rows,
    );
    expect(groups?.map((g) => [g.key, ids(g.rows)])).toEqual([
      ["todo", ["r2"]],
      ["doing", []],
      ["done", ["r1"]],
      [EMPTY_GROUP, ["r3", "r4"]],
    ]);
    const hidden = groupRows(
      data,
      {
        groupBy: { propertyId: "status", hideEmpty: true, dateBucket: "month" },
      },
      data.rows,
    );
    expect(hidden?.map((g) => g.key)).toEqual(["todo", "done", EMPTY_GROUP]);
  });

  it("puts list rows in every group they have", () => {
    const groups = groupRows(
      data,
      {
        groupBy: { propertyId: "tags", hideEmpty: false, dateBucket: "month" },
      },
      data.rows,
    );
    expect(groups?.map((g) => [g.key, ids(g.rows)])).toEqual([
      ["a", ["r1"]],
      ["b", ["r1", "r2"]],
      [EMPTY_GROUP, ["r3", "r4"]],
    ]);
    const members = groupRows(
      data,
      { groupBy: { propertyId: "who", hideEmpty: false, dateBucket: "month" } },
      data.rows,
    );
    expect(members?.map((g) => [g.key, g.label, ids(g.rows)])).toEqual([
      ["u1", "Ann", ["r1", "r3"]],
      ["u2", "Bo", ["r3"]],
      [EMPTY_GROUP, "", ["r2", "r4"]],
    ]);
  });

  it("groups checkboxes, numbers and date buckets", () => {
    const checks = groupRows(
      data,
      { groupBy: { propertyId: "ok", hideEmpty: false, dateBucket: "month" } },
      data.rows,
    );
    expect(checks?.map((g) => [g.key, ids(g.rows)])).toEqual([
      ["true", ["r1"]],
      ["false", ["r2", "r3", "r4"]],
    ]);
    const dates = groupRows(
      data,
      { groupBy: { propertyId: "due", hideEmpty: false, dateBucket: "month" } },
      data.rows,
    );
    expect(dates?.map((g) => [g.key, ids(g.rows)])).toEqual([
      ["2026-03-01", ["r1", "r2"]],
      [EMPTY_GROUP, ["r3", "r4"]],
    ]);
    const weeks = groupRows(
      data,
      { groupBy: { propertyId: "due", hideEmpty: true, dateBucket: "week" } },
      data.rows,
    );
    // 2026-03-02 is a Monday; the 15th is a Sunday.
    expect(weeks?.map((g) => g.key)).toEqual([
      "2026-03-02",
      "2026-03-09",
      EMPTY_GROUP,
    ]);
    const numbers = groupRows(
      data,
      {
        groupBy: {
          propertyId: "points",
          hideEmpty: false,
          dateBucket: "month",
        },
      },
      data.rows,
    );
    expect(numbers?.map((g) => g.label)).toEqual(["5", "1", "3", ""]);
  });

  it("works out the value of a card moved between groups", () => {
    const groups =
      groupRows(
        data,
        {
          groupBy: {
            propertyId: "tags",
            hideEmpty: false,
            dateBucket: "month",
          },
        },
        data.rows,
      ) ?? [];
    const [alpha, beta, empty] = groups;
    const tags = data.properties.find((p) => p.id === "tags");
    if (!tags || !alpha || !beta || !empty) throw new Error("groups");
    expect(valueForGroupMove(tags, ["b"], beta, alpha)).toEqual(["a"]);
    expect(valueForGroupMove(tags, ["a", "b"], alpha, beta)).toEqual(["b"]);
    expect(valueForGroupMove(tags, ["b"], beta, empty)).toEqual([]);
    expect(valueForGroupMove(tags, null, empty, alpha)).toEqual(["a"]);
    const status = data.properties.find((p) => p.id === "status");
    const statusGroups =
      groupRows(
        data,
        {
          groupBy: {
            propertyId: "status",
            hideEmpty: false,
            dateBucket: "month",
          },
        },
        data.rows,
      ) ?? [];
    if (!status || !statusGroups[2] || !statusGroups[3])
      throw new Error("status");
    expect(
      valueForGroupMove(
        status,
        "todo",
        statusGroups[0] ?? null,
        statusGroups[2],
      ),
    ).toBe("done");
    expect(
      valueForGroupMove(
        status,
        "todo",
        statusGroups[0] ?? null,
        statusGroups[3],
      ),
    ).toBeNull();
  });
});

describe("statistics", () => {
  const data = base();
  const stat = (id: string, kind: Parameters<typeof computeStat>[2]) =>
    computeStat(
      data.properties.find((p) => p.id === id) as never,
      data.rows,
      kind,
    );

  it("counts values of any type", () => {
    expect(stat("name", "count")).toBe(4);
    expect(stat("name", "countEmpty")).toBe(1);
    expect(stat("name", "countNotEmpty")).toBe(3);
    expect(stat("name", "percentEmpty")).toBe(25);
    expect(stat("tags", "countValues")).toBe(3);
    expect(stat("tags", "countUnique")).toBe(2);
    expect(stat("ok", "countChecked")).toBe(1);
    expect(stat("ok", "percentChecked")).toBe(25);
  });

  it("computes number statistics", () => {
    expect(stat("points", "sum")).toBe(9);
    expect(stat("points", "average")).toBe(3);
    expect(stat("points", "median")).toBe(3);
    expect(stat("points", "min")).toBe(1);
    expect(stat("points", "max")).toBe(5);
    expect(stat("points", "range")).toBe(4);
    expect(computeStat(data.properties[3] as never, [], "average")).toBeNull();
    expect(statsFor("number")).toContain("median");
    expect(statsFor("text")).not.toContain("sum");
  });
});

describe("changes", () => {
  it("adds, duplicates, moves and deletes rows", () => {
    let data = addRow(base(), {
      id: "new",
      afterId: "r1",
      cells: { name: "New" },
    });
    expect(ids(viewRows(data, data.views[0] as never))).toEqual([
      "r1",
      "new",
      "r2",
      "r3",
      "r4",
    ]);
    data = duplicateRow(data, "r2", { id: "copy" });
    expect(data.rows.find((r) => r.id === "copy")?.cells.name).toBe("beta");
    data = moveRow(data, "r1", { afterId: "r4" });
    expect(ids(viewRows(data, data.views[0] as never)).at(-1)).toBe("r1");
    data = deleteRows(data, ["new", "copy"]);
    expect(data.rows).toHaveLength(4);
  });

  it("stores no value for cleared cells and unchecked boxes", () => {
    let data = setCell(base(), "r1", "ok", false);
    expect("ok" in (data.rows[0]?.cells ?? {})).toBe(false);
    data = setCell(data, "r1", "tags", []);
    expect("tags" in (data.rows[0]?.cells ?? {})).toBe(false);
    data = setCell(data, "r4", "points", 7);
    expect(data.rows[3]?.cells.points).toBe(7);
  });

  it("converts values when a property changes type", () => {
    let data = changePropertyType(base(), "status", "multiSelect");
    expect(data.rows[0]?.cells.status).toEqual(["done"]);
    data = changePropertyType(data, "status", "text");
    expect(data.rows[0]?.cells.status).toBe("Done");
    data = changePropertyType(data, "status", "select");
    const status = data.properties.find((p) => p.id === "status");
    const done = status?.options.find((o) => o.name === "Done");
    expect(data.rows[0]?.cells.status).toBe(done?.id);
    // Text to multi-select splits on commas and makes new options.
    data = setCell(data, "r3", "name", "x, y");
    data = changePropertyType(data, "name", "multiSelect");
    expect(data.properties[0]?.type).toBe("title");

    let numbers = changePropertyType(base(), "points", "progress");
    expect(numbers.rows[0]?.cells.points).toBe(5);
    numbers = changePropertyType(numbers, "points", "text");
    expect(numbers.rows[0]?.cells.points).toBe("5");
    numbers = changePropertyType(numbers, "points", "number");
    expect(numbers.rows[0]?.cells.points).toBe(5);

    let checks = changePropertyType(base(), "ok", "text");
    expect(checks.rows[0]?.cells.ok).toBe("[x]");
    checks = changePropertyType(checks, "ok", "checkbox");
    expect(checks.rows[0]?.cells.ok).toBe(true);

    const members = changePropertyType(base(), "who", "text");
    expect(members.rows[2]?.cells.who).toBe("Ann, Bo");
  });

  it("drops a kanban grouping the new type can't hold", () => {
    let data = addView(base(), "kanban", "Board", "kb");
    expect(data.views[1]?.groupBy?.propertyId).toBe("status");
    data = changePropertyType(data, "status", "text");
    expect(data.views[1]?.groupBy).toBeNull();
    const calendar = addView(base(), "calendar", "Cal", "cal");
    expect(calendar.views[1]?.dateProperty).toBe("due");
  });

  it("manages select options", () => {
    let data = addOption(base(), "status", "Blocked", { id: "blocked" });
    let status = data.properties.find((p) => p.id === "status");
    expect(status?.options.at(-1)).toMatchObject({
      id: "blocked",
      name: "Blocked",
    });
    data = updateOption(data, "status", "blocked", {
      name: "Stuck",
      color: "red",
    });
    status = data.properties.find((p) => p.id === "status");
    expect(status?.options.at(-1)).toMatchObject({
      name: "Stuck",
      color: "red",
    });
    data = deleteOption(data, "tags", "b");
    expect(data.rows[0]?.cells.tags).toEqual(["a"]);
    expect("tags" in (data.rows[1]?.cells ?? {})).toBe(false);
    data = deleteOption(data, "status", "done");
    expect("status" in (data.rows[0]?.cells ?? {})).toBe(false);
  });

  it("adds and deletes properties but never the title", () => {
    let data = addProperty(base(), "url", "Link", {
      id: "link",
      afterId: "name",
    });
    expect(data.properties.find((p) => p.id === "link")?.position).toBeLessThan(
      2,
    );
    data = deleteProperty(data, "points");
    expect(data.properties.some((p) => p.id === "points")).toBe(false);
    expect("points" in (data.rows[0]?.cells ?? {})).toBe(false);
    expect(deleteProperty(data, "name")).toBe(data);
  });

  it("orders, resizes and hides columns per view", () => {
    let data = moveColumn(base(), "v1", "who", { afterId: "name" });
    const view = () => data.views[0] as never;
    expect(
      orderedColumns(data, view())
        .map((p) => p.id)
        .slice(0, 3),
    ).toEqual(["name", "who", "status"]);
    data = setColumn(data, "v1", "status", {
      width: 240,
      hidden: true,
      stat: "countEmpty",
    });
    expect(data.views[0]?.columns.status).toMatchObject({
      width: 240,
      hidden: true,
      stat: "countEmpty",
    });
    // The title column never moves.
    expect(moveColumn(data, "v1", "name", { afterId: "who" })).toBe(data);
  });

  it("adds, duplicates and deletes views, keeping one", () => {
    let data = duplicateView(base(), "v1", "Copy", "v2");
    expect(data.views.map((v) => v.id)).toEqual(["v1", "v2"]);
    data = deleteView(data, "v1");
    expect(data.views.map((v) => v.id)).toEqual(["v2"]);
    expect(deleteView(data, "v2")).toBe(data);
  });
});

describe("calendar", () => {
  it("lays out whole weeks covering the month", () => {
    const data = base();
    const byDay = rowsByDay(data, data.rows, "due");
    const weeks = monthGrid("2026-03", byDay);
    // March 2026 starts on a Sunday: the grid starts Monday 23 February.
    expect(weeks[0]?.[0]?.day).toBe("2026-02-23");
    expect(weeks.at(-1)?.at(-1)?.day).toBe("2026-04-05");
    expect(weeks).toHaveLength(6);
    const second = weeks.flat().find((d) => d.day === "2026-03-02");
    expect(second?.rows.map((r) => r.id)).toEqual(["r1"]);
    expect(weeks.flat().filter((d) => d.inMonth)).toHaveLength(31);
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    const sunday = monthGrid("2026-03", byDay, 0);
    expect(sunday[0]?.[0]?.day).toBe("2026-03-01");
  });

  it("places created time by its local day", () => {
    const data = normalizeDatabase({
      properties: [
        newProperty("title", "", 1, "t"),
        newProperty("createdTime", "", 2, "c"),
      ],
      rows: [{ id: "r", createdAt: new Date(2026, 4, 7, 12).toISOString() }],
    });
    expect([...rowsByDay(data, data.rows, "c").keys()]).toEqual(["2026-05-07"]);
  });
});

describe("moving rows and columns one place", () => {
  const view = (data: DatabaseData) => data.views[0] as never;

  it("moves a row up and down among the shown rows", () => {
    const data = base();
    const shown = viewRows(data, view(data));
    let moved = moveRowBy(data, shown, "r3", -1);
    expect(ids(viewRows(moved, view(moved)))).toEqual(["r1", "r3", "r2", "r4"]);
    moved = moveRowBy(moved, viewRows(moved, view(moved)), "r1", 1);
    expect(ids(viewRows(moved, view(moved)))).toEqual(["r3", "r1", "r2", "r4"]);
  });

  it("leaves the order alone at either end or for a row not shown", () => {
    const data = base();
    const shown = viewRows(data, view(data));
    expect(moveRowBy(data, shown, "r1", -1)).toBe(data);
    expect(moveRowBy(data, shown, "r4", 1)).toBe(data);
    expect(moveRowBy(data, shown, "nope", 1)).toBe(data);
  });

  it("steps over rows a filter hides", () => {
    const data = base();
    // Only r1 and r3 shown (r2 and r4 hidden): r3 goes before r1.
    const shown = data.rows.filter((row) => row.id === "r1" || row.id === "r3");
    const moved = moveRowBy(data, shown, "r3", -1);
    expect(ids(viewRows(moved, view(moved)))).toEqual(["r3", "r1", "r2", "r4"]);
  });

  it("moves a column left and right, never before the title", () => {
    const data = base();
    const order = (d: DatabaseData) =>
      orderedColumns(d, view(d)).map((p) => p.id);
    let moved = moveColumnBy(data, "v1", "tags", -1);
    expect(order(moved).slice(0, 4)).toEqual([
      "name",
      "tags",
      "status",
      "points",
    ]);
    // Right after the title: it can't go further left.
    expect(moveColumnBy(moved, "v1", "tags", -1)).toBe(moved);
    expect(order(moveColumnBy(moved, "v1", "name", 1))).toEqual(order(moved));
    moved = moveColumnBy(moved, "v1", "tags", 1);
    expect(order(moved).slice(0, 3)).toEqual(["name", "status", "tags"]);
    const last = order(moved).at(-1) as string;
    expect(moveColumnBy(moved, "v1", last, 1)).toBe(moved);
  });

  it("skips hidden columns", () => {
    const data = setColumn(base(), "v1", "tags", { hidden: true });
    const moved = moveColumnBy(data, "v1", "points", -1);
    const shown = orderedColumns(moved, view(moved))
      .filter((p) => !moved.views[0]?.columns[p.id]?.hidden)
      .map((p) => p.id);
    expect(shown.slice(0, 3)).toEqual(["name", "points", "status"]);
  });
});
