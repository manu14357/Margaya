import { HTTPException } from "hono/http-exception";
import { describe, expect, it } from "vitest";
import {
  allowedRevisionActions,
  assertTracking,
  cleanName,
  cleanNumber,
  cleanProperties,
  cleanRevision,
  cleanUrl,
  engineeringProblems,
} from "../../../apps/api/src/item/items";
import { nextRevisionLabel } from "../../../apps/api/src/item/revisions";
import {
  cellProblem,
  parseImportTable,
  type RecordImportDefinition,
  runRecordImport,
} from "../../../apps/api/src/record-import";

function refused(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(HTTPException);
    return (error as HTTPException).message;
  }
  throw new Error("expected a refusal");
}

describe("revision labels", () => {
  it("counts letters, then doubles them, and digits keep their width", () => {
    expect(nextRevisionLabel("")).toBe("A");
    expect(nextRevisionLabel("A")).toBe("B");
    expect(nextRevisionLabel("Z")).toBe("AA");
    expect(nextRevisionLabel("AZ")).toBe("BA");
    expect(nextRevisionLabel("ZZ")).toBe("AAA");
    expect(nextRevisionLabel("b")).toBe("c");
    expect(nextRevisionLabel("1")).toBe("2");
    expect(nextRevisionLabel("09")).toBe("10");
    expect(nextRevisionLabel("1.2")).toBe("1.2.1");
  });

  it("skips labels the family already has, whatever their case", () => {
    expect(nextRevisionLabel("A", new Set(["b", "C"]))).toBe("D");
  });
});

describe("cleaning input", () => {
  it("trims numbers and refuses empty or control characters", () => {
    expect(cleanNumber("  IT-00012 ")).toBe("IT-00012");
    expect(refused(() => cleanNumber("  "))).toContain("required");
    expect(refused(() => cleanNumber("A\u0007B"))).toContain("control");
    expect(refused(() => cleanNumber("x".repeat(65)))).toContain("at most");
  });

  it("stores the initial revision as an empty label", () => {
    expect(cleanRevision("0")).toBe("");
    expect(cleanRevision(null)).toBe("");
    expect(cleanRevision(" B ")).toBe("B");
    expect(refused(() => cleanRevision("B/2"))).toContain("letters");
  });

  it("collapses spaces in names", () => {
    expect(cleanName("  Steel   bracket ")).toBe("Steel bracket");
    expect(refused(() => cleanName(""))).toContain("required");
  });

  it("accepts only http and https links", () => {
    expect(cleanUrl("https://example.test/part")).toBe(
      "https://example.test/part",
    );
    expect(cleanUrl("")).toBeNull();
    expect(refused(() => cleanUrl("javascript:alert(1)"))).toContain(
      "only http",
    );
    expect(refused(() => cleanUrl("not a link"))).toContain("not a link");
  });

  it("keeps free-text properties bounded", () => {
    expect(cleanProperties({ " Finish ": " zinc " })).toEqual({
      Finish: "zinc",
    });
    expect(refused(() => cleanProperties({ " ": "x" }))).toContain("keys");
  });

  it("never tracks services", () => {
    expect(() => assertTracking("part", "quantity")).not.toThrow();
    expect(() => assertTracking("part", "serial")).not.toThrow();
    expect(refused(() => assertTracking("service", "quantity"))).toContain(
      "service",
    );
  });
});

describe("revision actions", () => {
  it("follows the revision's status", () => {
    expect(
      allowedRevisionActions({
        revisionStatus: "draft",
        createdByChangeId: null,
      }),
    ).toEqual(["new_revision", "release", "delete"]);
    expect(
      allowedRevisionActions({
        revisionStatus: "released",
        createdByChangeId: null,
      }),
    ).toEqual(["new_revision", "obsolete"]);
    // Obsolete can be released again.
    expect(
      allowedRevisionActions({
        revisionStatus: "obsolete",
        createdByChangeId: null,
      }),
    ).toEqual(["new_revision", "release", "delete"]);
  });

  it("leaves the release of a change's new part to the change", () => {
    expect(
      allowedRevisionActions({
        revisionStatus: "draft",
        createdByChangeId: "c1",
      }),
    ).not.toContain("release");
  });
});

describe("release control", () => {
  const released = {
    id: "i1",
    number: "IT-1",
    revision: "B",
    revisionStatus: "released" as const,
  };

  it("guards only engineering fields of released or obsolete revisions", () => {
    expect(engineeringProblems(released, ["name"], "enforce")).toEqual([]);
    expect(
      engineeringProblems(
        { ...released, revisionStatus: "draft" },
        ["unitId"],
        "enforce",
      ),
    ).toEqual([]);
    expect(engineeringProblems(released, ["supply"], "off")).toEqual([]);
  });

  it("warns or blocks by setting", () => {
    const [warn] = engineeringProblems(released, ["unitId"], "warn");
    expect(warn).toMatchObject({ code: "item_released", severity: "warn" });
    const [block] = engineeringProblems(released, ["tracking"], "enforce");
    expect(block).toMatchObject({ code: "item_released", severity: "block" });
    // Never a cost or a price in the problem.
    expect(JSON.stringify(block)).not.toMatch(/cost|price/i);
  });
});

describe("record import", () => {
  const columns = [
    { key: "number", required: true },
    { key: "name", aliases: ["Item name"] },
  ] as const;

  it("reads headers by key or alias and lists unknown columns", () => {
    const table = parseImportTable(
      "Number;Item name;Colour\nIT-1;Bracket;red\n;;\n'=SUM;Plate;\n",
      columns,
      10,
    );
    expect(table.problems).toEqual([]);
    expect(table.ignoredColumns).toEqual(["Colour"]);
    expect(table.rows).toEqual([
      { line: 2, cells: { number: "IT-1", name: "Bracket" } },
      { line: 4, cells: { number: "=SUM", name: "Plate" } },
    ]);
  });

  it("refuses a file without a needed column or over the row cap", () => {
    expect(
      parseImportTable("name\nA\n", columns, 10).problems[0]?.message,
    ).toContain('"number"');
    expect(
      parseImportTable("number\n1\n2\n3\n", columns, 2).problems[0]?.message,
    ).toContain("at most 2");
  });

  const definition = (
    commit: () => Promise<{ created: number; updated: number }>,
  ): RecordImportDefinition<"number" | "name", { number: string }, null> => ({
    columns,
    maxRows: 100,
    rowKey: (cells) => cells.number || null,
    prepare: async () => null,
    check: (cells) =>
      cells.name
        ? { ok: true, action: "create", value: { number: cells.number } }
        : {
            ok: false,
            problems: [cellProblem("name", "required")],
          },
    commit,
  });

  it("writes nothing on a dry run or while any row has a problem", async () => {
    let commits = 0;
    const commit = async () => {
      commits += 1;
      return { created: 1, updated: 0 };
    };
    const dry = await runRecordImport(definition(commit), {
      workspaceId: "w1",
      csv: "number,name\nA,One\n",
      dryRun: true,
    });
    expect(dry).toMatchObject({ dryRun: true, committed: false, create: 1 });

    const bad = await runRecordImport(definition(commit), {
      workspaceId: "w1",
      csv: "number,name\nA,One\nB,\nA,Again\n",
    });
    expect(bad.committed).toBe(false);
    expect(bad.problems).toEqual([
      { row: 3, ...cellProblem("name", "required") },
      {
        row: 4,
        column: null,
        code: "row_repeated",
        values: { other: 2 },
        message: "This row repeats row 2",
      },
    ]);
    expect(commits).toBe(0);

    const good = await runRecordImport(definition(commit), {
      workspaceId: "w1",
      csv: "number,name\nA,One\n",
    });
    expect(good).toMatchObject({ committed: true, created: 1 });
    expect(commits).toBe(1);
  });
});
