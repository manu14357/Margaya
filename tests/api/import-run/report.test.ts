import { describe, expect, it } from "vitest";
import { ImportReportBuilder } from "../../../apps/api/src/import-run/report";

describe("ImportReportBuilder", () => {
  it("counts every outcome and lists problems first", () => {
    const report = new ImportReportBuilder();
    report.add("created", "a.md", "A");
    report.add("failed", "b.md", "B", "The file is damaged");
    report.add("updated", "c.md", "C");
    report.add("skipped", "d.md", "D", "Imported before");
    report.detail("images", 2);
    report.detail("images");
    report.detail("nothing", 0);
    report.warnings.add("A picture is missing");
    report.warnings.add("A picture is missing");
    report.unmatchedPerson("  Zed  ");
    report.unmatchedPerson("Amy");
    report.unmatchedPerson("Amy");

    expect(report.build()).toEqual({
      total: 4,
      created: 1,
      updated: 1,
      skipped: 1,
      failed: 1,
      details: { images: 3 },
      warnings: [{ message: "A picture is missing", count: 2 }],
      unmatchedPeople: ["Amy", "Zed"],
      items: [
        {
          ref: "b.md",
          name: "B",
          outcome: "failed",
          reason: "The file is damaged",
        },
        {
          ref: "d.md",
          name: "D",
          outcome: "skipped",
          reason: "Imported before",
        },
        { ref: "a.md", name: "A", outcome: "created" },
        { ref: "c.md", name: "C", outcome: "updated" },
      ],
      itemsTruncated: false,
      mapping: null,
    });
  });

  it("stays small however large the import is", () => {
    const report = new ImportReportBuilder();
    for (let index = 0; index < 5000; index += 1) {
      report.add("created", `p${index}.md`, "x".repeat(2000));
      report.add("failed", `f${index}.md`, "F", "y".repeat(2000));
      report.unmatchedPerson(`person ${index}`);
      report.warnings.add(`warning ${index}`);
    }
    const built = report.build();
    expect(built.total).toBe(10_000);
    expect(built.created).toBe(5000);
    expect(built.failed).toBe(5000);
    expect(built.items).toHaveLength(2000);
    expect(built.itemsTruncated).toBe(true);
    expect(built.unmatchedPeople).toHaveLength(500);
    expect(built.warnings).toHaveLength(50);
    expect(built.items[0]?.reason?.length).toBeLessThanOrEqual(300);
    expect(JSON.stringify(built).length).toBeLessThan(2 * 1024 * 1024);
  });
});
