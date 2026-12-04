import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const { checkTree, parseImport } = await import(
  "../../../apps/api/src/asset-register/csv"
);

describe("parseImport", () => {
  it("reads the columns, aliases and defaults", () => {
    const parsed = parseImport(
      "Code;Name;Kind;Parent code;Status;External ref\nP1;Plant 1;Location;;;\nPR-04;Press 4;;P1;out of service;EQ-4",
    );
    expect(parsed.problems).toEqual([]);
    expect(parsed.rows).toMatchObject([
      { line: 2, code: "P1", kind: "location", status: "in_service" },
      {
        line: 3,
        code: "PR-04",
        kind: "asset",
        parentCode: "P1",
        status: "out_of_service",
        externalRef: "EQ-4",
      },
    ]);
    expect(parsed.present.has("notes")).toBe(false);
  });

  it("undoes the export's formula guard", () => {
    const parsed = parseImport("code,name\nX1,'=SUM(A1)");
    expect(parsed.rows[0]?.name).toBe("=SUM(A1)");
  });

  it("reports every bad row with its line", () => {
    const parsed = parseImport(
      "code,name,kind,status\nA,One,,\na,Again,,\nB,Two,machine,\nC,Three,,broken\nbad code,Four,,",
    );
    expect(parsed.rows.map((row) => row.code)).toEqual(["A"]);
    expect(parsed.problems.map((problem) => problem.row)).toEqual([3, 4, 5, 6]);
    expect(parsed.problems[0]?.message).toContain("row 2");
  });

  it("needs code and name columns and some rows", () => {
    expect(parseImport("code\nA").problems[0]?.message).toContain('"name"');
    expect(parseImport("code,name\n,\n").problems[0]?.message).toBe(
      "The file has no rows",
    );
  });
});

describe("checkTree", () => {
  const rows = (csv: string) => parseImport(csv).rows;

  it("accepts parents in the file or the register", () => {
    expect(
      checkTree(
        rows(
          "code,name,kind,parent_code\nL2,Line 2,location,P1\nPR,Press,asset,L2",
        ),
        [{ id: "p1", code: "P1", kind: "location", parentId: null }],
      ),
    ).toEqual([]);
  });

  it("refuses unknown parents, asset parents and loops", () => {
    const problems = checkTree(
      rows(
        "code,name,kind,parent_code\nA,A,asset,NOPE\nB,B,asset,PR\nX,X,location,Y\nY,Y,location,X",
      ),
      [{ id: "pr", code: "PR", kind: "asset", parentId: null }],
    );
    expect(problems.map((problem) => problem.row)).toEqual([2, 3, 4, 5]);
    expect(problems[2]?.message).toBe("Parents form a loop");
  });

  it("limits nesting depth", () => {
    const csv = [
      "code,name,kind,parent_code",
      "L1,1,location,",
      "L2,2,location,L1",
      "L3,3,location,L2",
      "L4,4,location,L3",
      "L5,5,location,L4",
      "L6,6,location,L5",
    ].join("\n");
    const problems = checkTree(rows(csv), []);
    expect(problems.map((problem) => problem.row)).toEqual([7]);
  });
});
