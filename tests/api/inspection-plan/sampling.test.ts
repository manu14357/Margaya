import { describe, expect, it } from "vitest";
import {
  AQL_VALUES,
  aqlPlan,
  codeLetter,
  samplePlan,
  switchingSeverity,
} from "../../../apps/api/src/inspection-plan/sampling";

const plan = (
  lotSize: number,
  aql: number,
  severity: "normal" | "tightened" | "reduced" = "normal",
  level: "I" | "II" | "III" | "S1" | "S2" | "S3" | "S4" = "II",
) => {
  const { sampleSize, accept, reject } = aqlPlan({
    lotSize,
    level,
    aql,
    severity,
  });
  return [sampleSize, accept, reject];
};

describe("codeLetter", () => {
  it.each([
    [2, "A"],
    [8, "A"],
    [9, "B"],
    [15, "B"],
    [16, "C"],
    [50, "D"],
    [51, "E"],
    [150, "F"],
    [280, "G"],
    [500, "H"],
    [501, "J"],
    [1200, "J"],
    [1201, "K"],
    [3200, "K"],
    [10_000, "L"],
    [35_000, "M"],
    [150_000, "N"],
    [500_000, "P"],
    [500_001, "Q"],
  ] as const)("general level II: lot %i is %s", (lot, letter) => {
    expect(codeLetter(lot, "II")).toBe(letter);
  });

  it("levels I and III sit one band lower and higher", () => {
    expect(codeLetter(1000, "I")).toBe("G");
    expect(codeLetter(1000, "II")).toBe("J");
    expect(codeLetter(1000, "III")).toBe("K");
    expect(codeLetter(600_000, "III")).toBe("R");
  });

  it("special levels sample small", () => {
    expect(codeLetter(1000, "S1")).toBe("C");
    expect(codeLetter(1000, "S2")).toBe("C");
    expect(codeLetter(1000, "S3")).toBe("E");
    expect(codeLetter(1000, "S4")).toBe("F");
    expect(codeLetter(2000, "S4")).toBe("G");
    expect(codeLetter(600_000, "S1")).toBe("D");
  });
});

describe("aqlPlan, normal inspection", () => {
  it.each([
    [2000, 1.0, [125, 3, 4]],
    [1000, 1.0, [80, 2, 3]],
    [400, 1.0, [50, 1, 2]],
    [3000, 2.5, [125, 7, 8]],
    [3000, 0.65, [125, 2, 3]],
    [5000, 4.0, [200, 14, 15]],
    [1000, 6.5, [80, 10, 11]],
    [100, 0.65, [20, 0, 1]],
  ] as const)("lot %i at AQL %f samples %j", (lot, aql, expected) => {
    expect(plan(lot, aql)).toEqual(expected);
  });

  it("follows an up arrow to the plan above", () => {
    // F at 1.0 points up to E: 13 pieces, accept on none.
    expect(plan(120, 1.0)).toEqual([13, 0, 1]);
  });

  it("follows a down arrow to the plan below", () => {
    // G at 1.0 points down to H: 50 pieces, accept on one.
    expect(plan(200, 1.0)).toEqual([50, 1, 2]);
  });

  it("inspects the whole lot when the sample would be bigger", () => {
    // A tight AQL on a small lot points far down; never more than the lot.
    const [size, accept, reject] = plan(10, 0.065);
    expect(size).toBe(10);
    expect(accept).toBe(0);
    expect(reject).toBe(1);
  });
});

// The reduced single-sampling master table of MIL-STD-105E / Z1.4 with its
// arrows followed: sample size / accept number for each AQL from 0.065 to 10.
const REDUCED: [string, number, string][] = [
  ["A", 8, "80/0 50/0 32/0 20/0 13/0 8/0 5/0 3/0 2/0 2/0 2/0 2/0"],
  ["B", 15, "80/0 50/0 32/0 20/0 13/0 8/0 5/0 3/0 2/0 2/0 2/0 2/0"],
  ["C", 25, "80/0 50/0 32/0 20/0 13/0 8/0 5/0 3/0 2/0 2/0 3/0 2/0"],
  ["D", 50, "80/0 50/0 32/0 20/0 13/0 8/0 5/0 3/0 2/0 5/0 3/0 3/1"],
  ["E", 90, "80/0 50/0 32/0 20/0 13/0 8/0 5/0 3/0 8/0 5/0 5/1 5/1"],
  ["F", 150, "80/0 50/0 32/0 20/0 13/0 8/0 5/0 13/0 8/0 8/1 8/1 8/2"],
  ["G", 280, "80/0 50/0 32/0 20/0 13/0 8/0 20/0 13/0 13/1 13/1 13/2 13/3"],
  ["H", 500, "80/0 50/0 32/0 20/0 13/0 32/0 20/0 20/1 20/1 20/2 20/3 20/5"],
  ["J", 1_200, "80/0 50/0 32/0 20/0 50/0 32/0 32/1 32/1 32/2 32/3 32/5 32/7"],
  ["K", 3_200, "80/0 50/0 32/0 80/0 50/0 50/1 50/1 50/2 50/3 50/5 50/7 50/10"],
  [
    "L",
    10_000,
    "80/0 50/0 125/0 80/0 80/1 80/1 80/2 80/3 80/5 80/7 80/10 50/10",
  ],
  [
    "M",
    35_000,
    "80/0 200/0 125/0 125/1 125/1 125/2 125/3 125/5 125/7 125/10 80/10 50/10",
  ],
  [
    "N",
    150_000,
    "315/0 200/0 200/1 200/1 200/2 200/3 200/5 200/7 200/10 125/10 80/10 50/10",
  ],
  [
    "P",
    500_000,
    "315/0 315/1 315/1 315/2 315/3 315/5 315/7 315/10 200/10 125/10 80/10 50/10",
  ],
  [
    "Q",
    500_001,
    "500/1 500/1 500/2 500/3 500/5 500/7 500/10 315/10 200/10 125/10 80/10 50/10",
  ],
  [
    "R",
    500_001,
    "800/1 800/2 800/3 800/5 800/7 800/10 500/10 315/10 200/10 125/10 80/10 50/10",
  ],
];

describe("aqlPlan, tightened and reduced", () => {
  it("tightened keeps the sample and accepts fewer", () => {
    expect(plan(2000, 1.0, "tightened")).toEqual([125, 2, 3]);
    expect(plan(1000, 1.0, "tightened")).toEqual([80, 1, 2]);
    expect(plan(3000, 2.5, "tightened")).toEqual([125, 5, 6]);
  });

  it("reduced samples about 40%", () => {
    expect(plan(2000, 1.0, "reduced")).toEqual([50, 1, 2]);
    expect(plan(1000, 1.0, "reduced")).toEqual([32, 1, 2]);
    expect(plan(3000, 2.5, "reduced")).toEqual([50, 3, 4]);
  });

  it.each(REDUCED)(
    "reduced follows the published row of letter %s",
    (letter, lot, row) => {
      const level = letter === "R" ? "III" : "II";
      expect(codeLetter(lot, level)).toBe(letter);
      expect(
        AQL_VALUES.map((aql) => {
          const [n, ac] = plan(lot, aql, "reduced", level);
          return `${n}/${ac}`;
        }).join(" "),
      ).toBe(
        row
          .split(" ")
          .map((cell) => {
            const [n, ac] = cell.split("/");
            return `${Math.min(Number(n), lot)}/${ac}`;
          })
          .join(" "),
      );
    },
  );

  it("tightened never accepts more than normal, reduced never samples more", () => {
    for (const lot of [10, 60, 300, 900, 2500, 20_000, 300_000]) {
      for (const aql of [0.065, 0.25, 1.0, 2.5, 6.5, 10]) {
        const [n, ac] = plan(lot, aql);
        const [tn, tac] = plan(lot, aql, "tightened");
        const [rn] = plan(lot, aql, "reduced");
        expect(tac / tn).toBeLessThanOrEqual(ac / n + 1e-9);
        expect(rn).toBeLessThanOrEqual(n);
      }
    }
  });
});

describe("samplePlan", () => {
  it("all inspects every piece, zero defects", () => {
    expect(samplePlan({ rule: "all" }, 40)).toMatchObject({
      sampleSize: 40,
      accept: 0,
      reject: 1,
      codeLetter: null,
      severity: null,
    });
  });

  it("first N is capped at the lot", () => {
    expect(samplePlan({ rule: "first_n", count: 5 }, 40).sampleSize).toBe(5);
    expect(samplePlan({ rule: "first_n", count: 50 }, 40).sampleSize).toBe(40);
  });

  it("percent rounds up, at least one", () => {
    expect(samplePlan({ rule: "percent", percent: 10 }, 45).sampleSize).toBe(5);
    expect(samplePlan({ rule: "percent", percent: 1 }, 3).sampleSize).toBe(1);
  });

  it("a fractional lot counts as whole pieces", () => {
    expect(samplePlan({ rule: "all" }, 2.4).sampleSize).toBe(3);
  });

  it("AQL carries its letter and severity", () => {
    expect(
      samplePlan({ rule: "aql", level: "II", aql: 1.0 }, 2000, "tightened"),
    ).toMatchObject({
      codeLetter: "K",
      sampleSize: 125,
      accept: 2,
      reject: 3,
      severity: "tightened",
    });
  });
});

describe("switchingSeverity", () => {
  const A = "accepted" as const;
  const R = "rejected" as const;

  it("starts at normal", () => {
    expect(switchingSeverity([], true)).toBe("normal");
  });

  it("goes tightened on 2 rejects within 5 lots", () => {
    expect(switchingSeverity([A, R, A, A, R], false)).toBe("tightened");
    expect(switchingSeverity([R, A, A, A, A, R], false)).toBe("normal");
  });

  it("goes back to normal after 5 accepted lots in a row", () => {
    expect(switchingSeverity([R, R, A, A, A, A], false)).toBe("tightened");
    expect(switchingSeverity([R, R, A, A, A, A, A], false)).toBe("normal");
  });

  it("a reject while tightened starts the count again", () => {
    expect(switchingSeverity([R, R, A, A, A, R, A, A, A, A], false)).toBe(
      "tightened",
    );
  });

  it("reduces after 10 accepted lots only when allowed", () => {
    const ten = Array.from({ length: 10 }, () => A);
    expect(switchingSeverity(ten, true)).toBe("reduced");
    expect(switchingSeverity(ten, false)).toBe("normal");
    expect(switchingSeverity(ten.slice(1), true)).toBe("normal");
  });

  it("a reject while reduced goes back to normal", () => {
    const ten = Array.from({ length: 10 }, () => A);
    expect(switchingSeverity([...ten, R], true)).toBe("normal");
  });
});
