import { describe, expect, it } from "vitest";
import { runRecordImport } from "../../../apps/api/src/record-import";
import { decimalPoint } from "../../../apps/api/src/record-import/decimal-comma";

describe("decimalPoint", () => {
  it("refuses a comma with exactly three digits and reads other decimals", () => {
    for (const text of ["1,000", "12,500", "1,234,567", "0,125"]) {
      expect(decimalPoint(text)).toBeNull();
    }
    expect(decimalPoint("1000")).toBe("1000");
    expect(decimalPoint("1,5")).toBe("1.5");
    expect(decimalPoint("-0,75")).toBe("-0.75");
    expect(decimalPoint("2.125")).toBe("2.125");
  });

  it("reads three digits only in a file split by semicolons", () => {
    expect(decimalPoint("0,125", true)).toBe("0.125");
    // Two separators, or two commas, are never a plain decimal.
    for (const text of ["1.234,5", "1,234.5", "1,234,567", "2,5 kg"]) {
      expect(decimalPoint(text, true)).toBeNull();
    }
  });
});

describe("number columns of an import", () => {
  const read = async (csv: string) => {
    const seen: string[] = [];
    const report = await runRecordImport(
      {
        columns: [
          { key: "name", required: true },
          { key: "quantity", decimal: true },
        ],
        maxRows: 10,
        prepare: async () => null,
        check: (cells) => {
          seen.push(`${cells.name}=${cells.quantity}`);
          return { ok: true, action: "create", value: null };
        },
        commit: async (rows) => ({ created: rows.length, updated: 0 }),
      },
      { workspaceId: "w1", csv },
    );
    return { seen, report };
  };

  it("arrive with a point, and a name keeps its comma", async () => {
    const { seen, report } = await read(
      "name;quantity\nBolt 1,5;1,5\nNut;0,125\n",
    );
    expect(seen).toEqual(["Bolt 1,5=1.5", "Nut=0.125"]);
    expect(report.committed).toBe(true);
  });

  it("are refused with a word about the point when they could be thousands", async () => {
    const { report } = await read('name,quantity\nBolt,"1,5"\nNut,"1,234"\n');
    expect(report.committed).toBe(false);
    expect(report.problems).toEqual([
      expect.objectContaining({
        row: 3,
        column: "quantity",
        code: "not_number",
        message: "Write a number with a point for decimals, like 1250.5",
      }),
    ]);
  });
});
