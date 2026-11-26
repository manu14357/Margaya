import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  applyJsonToYDoc,
  createDatabase,
  DATABASE_ORPHAN_GRACE_MS,
  DATABASE_ORPHANED_AT,
  DATABASES_FIELD,
  databaseFromCells,
  databaseMarkdown,
  markdownToJson,
  normalizeDatabase,
  type PageDocument,
  readDatabase,
  readDatabaseRowLink,
  referencedDatabaseIds,
  sweepOrphanedDatabases,
  writeDatabase,
  writeDatabaseRowLink,
} from "../src/index";

const LABELS = {
  name: "Name",
  status: "Status",
  statusOptions: ["To do", "Doing", "Done"] as [string, string, string],
  date: "Date",
  view: "Calendar",
};

function pageWith(ids: string[]): PageDocument {
  return {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Hi" }] },
      ...ids.map((id) => ({ type: "pageDatabase", attrs: { id, data: null } })),
    ],
  };
}

describe("calendar end dates", () => {
  it("keeps an end date property that is a second date", () => {
    const data = createDatabase("calendar", LABELS);
    const start = data.properties.find((p) => p.type === "date");
    const end = { ...start, id: "enddate", name: "End", position: 9 };
    const view = { ...data.views[0], endDateProperty: "enddate" };
    const next = normalizeDatabase({
      ...data,
      properties: [...data.properties, end],
      views: [view],
    });
    expect(next.views[0]?.endDateProperty).toBe("enddate");
  });

  it("drops an end date that is the start, missing or not a date", () => {
    const data = createDatabase("calendar", LABELS);
    const view = data.views[0];
    const start = view?.dateProperty;
    for (const endDateProperty of [start, "missing", data.properties[1]?.id]) {
      const next = normalizeDatabase({
        ...data,
        views: [{ ...view, endDateProperty }],
      });
      expect(next.views[0]?.endDateProperty).toBeNull();
    }
    // Older data without the field reads as one-day entries.
    expect(createDatabase("table", LABELS).views[0]?.endDateProperty).toBe(
      null,
    );
  });

  it("round-trips through markdown and the Yjs doc", () => {
    const data = createDatabase("calendar", LABELS);
    const end = {
      ...data.properties.find((p) => p.type === "date"),
      id: "enddate",
      position: 9,
    };
    const withEnd = normalizeDatabase({
      ...data,
      properties: [...data.properties, end],
      views: [{ ...data.views[0], endDateProperty: "enddate" }],
    });
    const json = markdownToJson(databaseMarkdown({ id: "db1", data: withEnd }));
    const node = json.content?.[0];
    expect(node?.attrs?.data?.views[0]?.endDateProperty).toBe("enddate");
    const doc = new Y.Doc();
    writeDatabase(doc, "db1", withEnd);
    expect(readDatabase(doc, "db1")?.views[0]?.endDateProperty).toBe("enddate");
  });
});

describe("orphaned database data", () => {
  function docWith(blockIds: string[], dataIds: string[]) {
    const doc = new Y.Doc();
    applyJsonToYDoc(doc, pageWith(blockIds));
    for (const id of dataIds) {
      writeDatabase(doc, id, createDatabase("table", LABELS));
    }
    return doc;
  }

  it("finds the blocks of the body, nested ones too", () => {
    const doc = new Y.Doc();
    applyJsonToYDoc(doc, {
      type: "doc",
      content: [
        { type: "pageDatabase", attrs: { id: "top", data: null } },
        {
          type: "blockquote",
          content: [{ type: "pageDatabase", attrs: { id: "inner" } }],
        },
      ],
    });
    expect([...referencedDatabaseIds(doc)].sort()).toEqual(["inner", "top"]);
  });

  it("stamps, keeps and finally removes data no block points at", () => {
    const doc = docWith(["kept"], ["kept", "gone"]);
    const map = doc.getMap(DATABASES_FIELD);
    const start = 1_000_000;

    const first = sweepOrphanedDatabases(doc, { now: start });
    expect(first).toEqual({ marked: ["gone"], restored: [], removed: [] });
    expect((map.get("gone") as Y.Map<unknown>).get(DATABASE_ORPHANED_AT)).toBe(
      start,
    );
    // Inside the window nothing more happens.
    expect(
      sweepOrphanedDatabases(doc, {
        now: start + DATABASE_ORPHAN_GRACE_MS - 1,
      }).removed,
    ).toEqual([]);
    const last = sweepOrphanedDatabases(doc, {
      now: start + DATABASE_ORPHAN_GRACE_MS,
    });
    expect(last.removed).toEqual(["gone"]);
    expect(map.has("gone")).toBe(false);
    expect(readDatabase(doc, "kept")).not.toBeNull();
  });

  it("clears the stamp when the block comes back (undo)", () => {
    const doc = docWith([], ["db1"]);
    sweepOrphanedDatabases(doc, { now: 10 });
    applyJsonToYDoc(doc, pageWith(["db1"]));
    const sweep = sweepOrphanedDatabases(doc, { now: 20 });
    expect(sweep.restored).toEqual(["db1"]);
    const map = doc.getMap(DATABASES_FIELD).get("db1") as Y.Map<unknown>;
    expect(map.has(DATABASE_ORPHANED_AT)).toBe(false);
    // The stamp never shows in the data.
    expect(readDatabase(doc, "db1")).toEqual(
      normalizeDatabase(readDatabase(doc, "db1")),
    );
  });

  it("changes nothing (no update) when every database is in use", () => {
    const doc = docWith(["db1"], ["db1"]);
    let updates = 0;
    doc.on("update", () => {
      updates += 1;
    });
    sweepOrphanedDatabases(doc, { now: 5 });
    expect(updates).toBe(0);
  });

  it("runs in one transaction with the given origin", () => {
    const doc = docWith([], ["a", "b"]);
    const origins: unknown[] = [];
    doc.on("update", (_update: Uint8Array, origin: unknown) => {
      origins.push(origin);
    });
    sweepOrphanedDatabases(doc, { now: 1, origin: "server" });
    expect(origins).toEqual(["server"]);
  });
});

describe("row page links", () => {
  it("writes and reads the row a page is", () => {
    const doc = new Y.Doc();
    expect(readDatabaseRowLink(doc)).toBeNull();
    const link = { sourcePageId: "page1", databaseId: "db1", rowId: "row1" };
    writeDatabaseRowLink(doc, link);
    expect(readDatabaseRowLink(doc)).toEqual(link);
    let updates = 0;
    doc.on("update", () => {
      updates += 1;
    });
    writeDatabaseRowLink(doc, link);
    expect(updates).toBe(0);
  });

  it("ignores a malformed link", () => {
    const doc = new Y.Doc();
    const map = doc.getMap("margaya-database-row");
    map.set("sourcePageId", "page1");
    map.set("databaseId", "not an id!");
    map.set("rowId", "row1");
    expect(readDatabaseRowLink(doc)).toBeNull();
  });
});

describe("databaseFromCells", () => {
  it("builds properties and typed rows from a grid", () => {
    const data = databaseFromCells(
      ["Task", "Done", "Due", "Points"],
      [
        ["Write", "[x]", "2026-01-02", "3"],
        ["Ship", "[ ]", "", ""],
      ],
    );
    expect(data.properties.map((p) => p.type)).toEqual([
      "title",
      "checkbox",
      "date",
      "number",
    ]);
    const [title, done, due, points] = data.properties;
    expect(data.rows[0]?.cells).toEqual({
      [title?.id ?? ""]: "Write",
      [done?.id ?? ""]: true,
      [due?.id ?? ""]: "2026-01-02",
      [points?.id ?? ""]: 3,
    });
    expect(data.rows[1]?.cells[title?.id ?? ""]).toBe("Ship");
  });
});
