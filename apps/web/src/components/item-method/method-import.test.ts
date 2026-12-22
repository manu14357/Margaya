import { describe, expect, it } from "vitest";
import { methodImportTemplate } from "./method-import";

describe("make-method import templates", () => {
  it("start with the header the import reads, and rows as wide as it", () => {
    const lines = methodImportTemplate("lines").csv.trim().split("\n");
    expect(lines[0]).toBe(
      "component,revision,quantity,unit,conversion_factor,scrap_percent,operation,note",
    );
    const operations = methodImportTemplate("operations")
      .csv.trim()
      .split("\n");
    expect(operations[0]).toBe(
      "name,type,work_center,setup_minutes,run_minutes,instruction",
    );
    for (const rows of [lines, operations]) {
      const width = rows[0]?.split(",").length;
      for (const row of rows) expect(row.split(",")).toHaveLength(width ?? 0);
    }
    expect(methodImportTemplate("operations").fileName).toBe(
      "routing-operations.csv",
    );
  });
});
