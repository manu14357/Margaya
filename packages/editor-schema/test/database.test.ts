import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  applyJsonToYDoc,
  coerceCell,
  createDatabase,
  DATABASES_FIELD,
  type DatabaseData,
  databaseFromTable,
  databaseMarkdown,
  databaseTable,
  formatDatabaseNumber,
  isWebUrl,
  jsonToMarkdown,
  jsonToPlainText,
  markdownToJson,
  newProperty,
  newRow,
  normalizeDatabase,
  normalizeDocument,
  type PageDocument,
  readDatabase,
  redactDatabaseForPublic,
  referencesFromJson,
  updateDatabase,
  writeDatabase,
  yDocToJson,
} from "../src/index";

const LABELS = {
  name: "Name",
  status: "Status",
  statusOptions: ["To do", "Doing", "Done"] as [string, string, string],
  date: "Date",
  view: "Table",
};

function sample(): DatabaseData {
  const data = createDatabase("table", LABELS, {
    now: new Date("2026-01-02T03:04:05Z"),
  });
  const [title, status] = data.properties;
  const done = status?.options[2]?.id ?? "";
  const tags = {
    ...newProperty("multiSelect", "Tags", 5, "tags"),
    options: [
      { id: "red", name: "Urgent", color: "red" as const, position: 1 },
      {
        id: "blue",
        name: "Later | maybe",
        color: "blue" as const,
        position: 2,
      },
    ],
  };
  const amount = {
    ...newProperty("number", "Amount", 6, "amount"),
    numberFormat: "currency" as const,
    currency: "EUR" as const,
  };
  return normalizeDatabase({
    ...data,
    title: "Launch plan",
    properties: [...data.properties, tags, amount],
    rows: [1, 2, 3].map((position, index) => ({
      ...newRow(position, { now: new Date("2026-01-02T03:04:05Z") }),
      cells:
        index === 0
          ? {
              [title?.id ?? ""]: "Write <copy>",
              [status?.id ?? ""]: done,
              tags: ["red", "blue"],
              amount: 1200.5,
            }
          : {},
    })),
  });
}

function pageWith(data: DatabaseData, id = "db1"): PageDocument {
  return {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Before" }] },
      { type: "pageDatabase", attrs: { id, data } },
      { type: "paragraph", content: [{ type: "text", text: "After" }] },
    ],
  };
}

describe("normalizeDatabase", () => {
  it("makes a valid database from anything", () => {
    const data = normalizeDatabase("nonsense");
    expect(data.properties).toHaveLength(1);
    expect(data.properties[0]?.type).toBe("title");
    expect(data.views).toHaveLength(1);
    expect(data.rows).toEqual([]);
    expect(normalizeDatabase("nonsense")).toEqual(data);
  });

  it("keeps exactly one title property, first", () => {
    const data = normalizeDatabase({
      properties: [
        { id: "a", name: "A", type: "text", position: 1 },
        { id: "b", name: "B", type: "title", position: 2 },
        { id: "c", name: "C", type: "title", position: 3 },
      ],
    });
    expect(data.properties.map((p) => [p.id, p.type])).toEqual([
      ["b", "title"],
      ["a", "text"],
      ["c", "text"],
    ]);
  });

  it("coerces cells to their property type and drops unknown options", () => {
    const data = normalizeDatabase({
      properties: [
        { id: "t", type: "title" },
        { id: "n", type: "number" },
        { id: "p", type: "progress" },
        {
          id: "s",
          type: "select",
          options: [{ id: "o1", name: "One", color: "blue" }],
        },
        { id: "d", type: "date" },
        { id: "c", type: "checkbox" },
      ],
      rows: [
        {
          id: "r1",
          cells: {
            t: 42,
            n: "7",
            p: 140,
            s: "missing",
            d: "2026-02-30",
            c: "yes",
          },
        },
        { id: "r2", cells: { n: 3, p: 40, s: "o1", d: "2026-02-28", c: true } },
      ],
    });
    expect(data.rows[0]?.cells).toEqual({ p: 100 });
    expect(data.rows[1]?.cells).toEqual({
      n: 3,
      p: 40,
      s: "o1",
      d: "2026-02-28",
      c: true,
    });
    expect(coerceCell("progress", 140)).toBe(100);
    expect(coerceCell("member", ["u1", "u1", "bad id"])).toEqual(["u1"]);
  });

  it("drops view settings that point at missing properties", () => {
    const data = normalizeDatabase({
      properties: [
        { id: "t", type: "title" },
        { id: "d", type: "date" },
      ],
      views: [
        {
          id: "v",
          type: "calendar",
          dateProperty: "gone",
          sorts: [
            { propertyId: "t", direction: "desc" },
            { propertyId: "gone" },
            { propertyId: "t" },
          ],
          groupBy: { propertyId: "gone" },
          columns: { t: { width: 5000, hidden: true }, gone: { width: 100 } },
          filter: {
            type: "group",
            mode: "or",
            children: [
              {
                type: "condition",
                propertyId: "t",
                operator: "contains",
                value: "x",
              },
              { type: "condition", propertyId: "gone", operator: "isEmpty" },
            ],
          },
        },
      ],
    });
    const view = data.views[0];
    expect(view?.dateProperty).toBeNull();
    expect(view?.sorts).toEqual([{ propertyId: "t", direction: "desc" }]);
    expect(view?.groupBy).toBeNull();
    expect(view?.columns).toEqual({
      t: { width: 800, hidden: true, position: null, stat: null },
    });
    expect(view?.filter.mode).toBe("or");
    expect(view?.filter.children).toHaveLength(1);
  });

  it("starts kanban and calendar databases ready to use, with no rows", () => {
    const kanban = createDatabase("kanban", LABELS);
    expect(kanban.views[0]?.groupBy?.propertyId).toBe(kanban.properties[1]?.id);
    const calendar = createDatabase("calendar", LABELS);
    expect(calendar.views[0]?.dateProperty).toBe(calendar.properties[2]?.id);
    expect(calendar.rows).toEqual([]);
    expect(kanban.rows).toEqual([]);
    expect(createDatabase("table", LABELS).rows).toEqual([]);
  });
});

describe("text", () => {
  it("formats numbers by their format", () => {
    const plain = newProperty("number", "N", 1);
    expect(formatDatabaseNumber(1234.5, plain)).toBe("1,234.5");
    expect(
      formatDatabaseNumber(12.5, { ...plain, numberFormat: "percent" }),
    ).toBe("12.5%");
    expect(
      formatDatabaseNumber(3, {
        ...plain,
        numberFormat: "currency",
        currency: "USD",
      }),
    ).toBe("$3.00");
  });

  it("writes a readable table, escaping pipes and tags", () => {
    const table = databaseTable(sample());
    const lines = table.split("\n");
    expect(lines[0]).toBe("| Name | Status | Tags | Amount |");
    expect(lines[1]).toBe("| --- | --- | --- | --- |");
    expect(lines[2]).toBe(
      "| Write \\<copy> | Done | Urgent, Later \\| maybe | €1,200.50 |",
    );
    expect(lines).toHaveLength(5);
  });

  it("feeds search with the title and row values", () => {
    const text = jsonToPlainText(pageWith(sample()));
    expect(text).toContain("Launch plan");
    expect(text).toContain("Write <copy> · Done · Urgent, Later | maybe");
    expect(text.split("\n")[0]).toBe("Before");
  });

  it("accepts only web and mail links", () => {
    expect(isWebUrl("https://x.test")).toBe(true);
    expect(isWebUrl("mailto:a@b.test")).toBe(true);
    expect(isWebUrl("javascript:alert(1)")).toBe(false);
    expect(isWebUrl("x.test")).toBe(false);
  });
});

describe("markdown", () => {
  it("round-trips a database through its tag", () => {
    const data = sample();
    const markdown = jsonToMarkdown(pageWith(data));
    expect(markdown).toContain('<margaya-database id="db1" data="{&quot;');
    expect(markdown).toContain("| Name | Status | Tags | Amount |");
    const back = markdownToJson(markdown);
    expect(back.content?.map((node) => node.type)).toEqual([
      "paragraph",
      "pageDatabase",
      "paragraph",
    ]);
    expect(back.content?.[1]?.attrs?.data).toEqual(data);
    expect(back.content?.[1]?.attrs?.id).toBe("db1");
    expect(jsonToMarkdown(back)).toBe(markdown);
  });

  it("reads the tag past the blank lines around its table", () => {
    const markdown = jsonToMarkdown(pageWith(sample()));
    // Every block after the database survives (the table is not read twice).
    const tables = markdownToJson(`${markdown}\n\n| a |\n| --- |\n| b |`);
    expect(tables.content?.map((node) => node.type)).toEqual([
      "paragraph",
      "pageDatabase",
      "paragraph",
      "table",
    ]);
  });

  it("reads a hand-written table when the data attribute is missing", () => {
    const markdown = [
      '<margaya-database id="hand">',
      "",
      "| Task | Points | Done | Due |",
      "| --- | ---: | --- | --- |",
      "| Draft | 3 | [x] | 2026-03-01 |",
      "| Pipe \\| here | 5 | [ ] | |",
      "",
      "</margaya-database>",
    ].join("\n");
    const node = markdownToJson(markdown).content?.[0];
    expect(node?.type).toBe("pageDatabase");
    const data = node?.attrs?.data as DatabaseData;
    expect(data.properties.map((p) => [p.name, p.type])).toEqual([
      ["Task", "title"],
      ["Points", "number"],
      ["Done", "checkbox"],
      ["Due", "date"],
    ]);
    expect(databaseTable(data).split("\n").slice(2)).toEqual([
      "| Draft | 3 | [x] | 2026-03-01 |",
      "| Pipe \\| here | 5 | [ ] |  |",
    ]);
  });

  it("keeps a database without data as its bare tag", () => {
    const markdown = '<margaya-database id="x1"></margaya-database>';
    const json = markdownToJson(markdown);
    expect(json.content?.[0]).toMatchObject({
      type: "pageDatabase",
      attrs: { id: "x1", data: null },
    });
    expect(jsonToMarkdown(json)).toBe(markdown);
    expect(databaseMarkdown({ id: "x1" })).toBe(markdown);
  });

  it("gives a database without an id one", () => {
    const json = markdownToJson(
      "<margaya-database>\n\n| A |\n| --- |\n| 1 |\n\n</margaya-database>",
    );
    expect(json.content?.[0]?.attrs?.id).toMatch(/^[a-z0-9]{9}$/);
  });

  it("reads table fallbacks with no table as an empty data attribute", () => {
    expect(databaseFromTable("no table here")).toBeNull();
  });
});

describe("Yjs", () => {
  it("stores the data beside the body and reads it back into the JSON", () => {
    const data = sample();
    const doc = new Y.Doc();
    applyJsonToYDoc(doc, pageWith(data));
    const element = doc.getXmlFragment("default").get(1) as Y.XmlElement;
    expect(element.getAttribute("id")).toBe("db1");
    expect(element.getAttribute("data")).toBeUndefined();
    expect(doc.getMap(DATABASES_FIELD).has("db1")).toBe(true);
    expect(readDatabase(doc, "db1")).toEqual(data);
    expect(yDocToJson(doc)).toEqual(normalizeDocument(pageWith(data)));
  });

  it("writes only what changed", () => {
    const data = sample();
    const doc = new Y.Doc();
    writeDatabase(doc, "db1", data);
    let updates = 0;
    doc.on("update", () => {
      updates += 1;
    });
    writeDatabase(doc, "db1", data);
    expect(updates).toBe(0);
    const before = Y.encodeStateVector(doc);
    updateDatabase(doc, "db1", (current) => ({
      ...current,
      title: "Renamed",
    }));
    expect(updates).toBe(1);
    const diff = Y.encodeStateAsUpdate(doc, before);
    expect(diff.byteLength).toBeLessThan(80);
  });

  it("merges two people's edits to different cells, rows and views", () => {
    const data = sample();
    const [title, status] = data.properties;
    const row = data.rows[1]?.id ?? "";
    const alice = new Y.Doc();
    writeDatabase(alice, "db1", data);
    const bob = new Y.Doc();
    Y.applyUpdate(bob, Y.encodeStateAsUpdate(alice));

    updateDatabase(alice, "db1", (current) => ({
      ...current,
      rows: current.rows.map((r) =>
        r.id === row
          ? { ...r, cells: { ...r.cells, [title?.id ?? ""]: "Alice" } }
          : r,
      ),
    }));
    updateDatabase(bob, "db1", (current) => ({
      ...current,
      rows: [
        ...current.rows.map((r) =>
          r.id === row
            ? {
                ...r,
                cells: {
                  ...r.cells,
                  [status?.id ?? ""]: status?.options[0]?.id ?? null,
                },
              }
            : r,
        ),
        newRow(10, { id: "bobrow" }),
      ],
      views: current.views.map((view) => ({
        ...view,
        columns: {
          [title?.id ?? ""]: {
            width: 300,
            hidden: false,
            position: null,
            stat: "count",
          },
        },
      })),
    }));

    Y.applyUpdate(alice, Y.encodeStateAsUpdate(bob));
    Y.applyUpdate(bob, Y.encodeStateAsUpdate(alice));
    const merged = readDatabase(alice, "db1");
    expect(merged).toEqual(readDatabase(bob, "db1"));
    const mergedRow = merged?.rows.find((r) => r.id === row);
    expect(mergedRow?.cells[title?.id ?? ""]).toBe("Alice");
    expect(mergedRow?.cells[status?.id ?? ""]).toBe(status?.options[0]?.id);
    expect(merged?.rows.map((r) => r.id)).toContain("bobrow");
    expect(merged?.views[0]?.columns[title?.id ?? ""]?.width).toBe(300);
  });

  it("leaves stored data alone for a node without data", () => {
    const data = sample();
    const doc = new Y.Doc();
    applyJsonToYDoc(doc, pageWith(data));
    applyJsonToYDoc(
      doc,
      markdownToJson('Hi\n\n<margaya-database id="db1"></margaya-database>'),
    );
    expect(readDatabase(doc, "db1")).toEqual(data);
    expect(jsonToMarkdown(yDocToJson(doc))).toContain("| Name | Status |");
  });
});

describe("references and public copies", () => {
  it("links the pages rows open as", () => {
    const data = sample();
    const rows = data.rows.map((row, index) => ({
      ...row,
      pageId: index === 0 ? "pg_row" : index === 1 ? "self" : null,
    }));
    const refs = referencesFromJson(pageWith({ ...data, rows }), {
      selfPageId: "self",
    });
    expect(refs.pageIds).toEqual(["pg_row"]);
  });

  it("hides people, row pages and unsafe links on public pages", () => {
    const base = sample();
    const member = newProperty("member", "Owner", 7, "owner");
    const link = newProperty("url", "Link", 8, "link");
    const data = normalizeDatabase({
      ...base,
      properties: [...base.properties, member, link],
      people: { u1: "Ann" },
      rows: base.rows.map((row, index) => ({
        ...row,
        createdBy: "u1",
        pageId: "pg1",
        cells: {
          ...row.cells,
          owner: ["u1"],
          link: index === 0 ? "javascript:alert(1)" : "https://x.test",
        },
      })),
    });
    const redacted = redactDatabaseForPublic(data);
    expect(redacted.people).toEqual({});
    for (const row of redacted.rows) {
      expect(row.cells.owner).toBeUndefined();
      expect(row.pageId).toBeNull();
      expect(row.createdBy).toBeNull();
    }
    expect(redacted.rows[0]?.cells.link).toBeUndefined();
    expect(redacted.rows[1]?.cells.link).toBe("https://x.test");
  });
});
