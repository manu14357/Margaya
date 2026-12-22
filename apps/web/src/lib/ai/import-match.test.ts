import { describe, expect, it } from "vitest";
import {
  mappingOf,
  readImportFile,
  rewriteCsv,
  setTarget,
  sourceColumns,
} from "./import-match";

const table = (csv: string) => {
  const read = readImportFile(csv);
  if (!read) throw new Error("unreadable");
  return read;
};

describe("what is sent of an import file", () => {
  it("is the header and a few cells, never every row", () => {
    const rows = Array.from({ length: 60 }, (_, at) => `P-${at},Buy`);
    const columns = sourceColumns(
      table(["Part no;Source", ...rows].join("\n").replaceAll(",", ";")),
    );
    expect(columns).toEqual([
      {
        header: "Part no",
        samples: ["P-0", "P-1", "P-2", "P-3", "P-4"],
        // Sixty different cells are no list of choices.
        values: [],
      },
      { header: "Source", samples: ["Buy"], values: ["Buy"] },
    ]);
  });

  it("leaves long texts out of the words to match", () => {
    const [column] = sourceColumns(table(`Note\n${"x".repeat(300)}`));
    expect(column?.samples?.[0]).toHaveLength(200);
    expect(column?.values).toEqual([]);
  });
});

describe("the file written again", () => {
  const mapping = mappingOf({
    columns: [
      { index: 0, header: "Part no", target: "number" },
      { index: 1, header: "Price", target: null },
      { index: 2, header: "Source", target: "supply" },
    ],
    values: [
      { target: "supply", from: "Bought in", to: "buy" },
      { target: "supply", from: "??", to: null },
    ],
  } as unknown as Parameters<typeof mappingOf>[0]);

  it("uses the import's own names and words and keeps every row's place", () => {
    const csv = 'Part no,Price,Source\n"A, 1",5,Bought in\n,,\nB,6,??\n';
    expect(rewriteCsv(table(csv), mapping)).toBe(
      'number,supply\n"A, 1",buy\n\nB,??\n',
    );
  });

  it("gives a column to one source only", () => {
    expect(setTarget(mapping, 1, "number").columns).toEqual([
      null,
      "number",
      "supply",
    ]);
    expect(setTarget(mapping, 0, null).columns).toEqual([null, null, "supply"]);
  });
});
