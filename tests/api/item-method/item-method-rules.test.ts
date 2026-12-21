import { HTTPException } from "hono/http-exception";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

import { movesToRevision } from "../../../apps/api/src/item/use-in-boms";
import { linesToRepoint } from "../../../apps/api/src/item-method/activate";
import {
  UNIT_CHANGE_BOMS_SHOWN,
  unitChangeProblems,
} from "../../../apps/api/src/item-method/component-change";
import { nextVersion } from "../../../apps/api/src/item-method/copy";
import {
  type EdgeLoader,
  findPath,
} from "../../../apps/api/src/item-method/cycle";
import {
  bomLoop,
  methodLocked,
} from "../../../apps/api/src/item-method/errors";
import {
  BOM_CSV_COLUMNS,
  bomCsv,
  buildExplosion,
  type ExplodeLine,
  type ExplodeLoader,
  type MethodRef,
  pickDefaults,
  quantityPer,
  withScrap,
} from "../../../apps/api/src/item-method/explode";
import { resolveLineType } from "../../../apps/api/src/item-method/line-type";
import {
  assertSameSet,
  positiveDecimal,
  scrapDecimal,
  unreleasedUseProblem,
} from "../../../apps/api/src/item-method/lines";
import {
  FROZEN_CHANGE_STAGES,
  lockVerdict,
  releasedRevisionWarning,
} from "../../../apps/api/src/item-method/lock";
import {
  computeRollup,
  operationCost,
  type RollupMethod,
  resolveOperationRates,
} from "../../../apps/api/src/item-method/rollup-math";
import {
  minutesDecimal,
  stepValues,
} from "../../../apps/api/src/item-method/routing";

function status(fn: () => unknown): number | null {
  try {
    fn();
    return null;
  } catch (error) {
    return error instanceof HTTPException ? error.status : -1;
  }
}

async function body(error: HTTPException) {
  return JSON.parse(await error.getResponse().text());
}

// --- the method lock (assertMethodWritable's rule) --------------------------

describe("lockVerdict", () => {
  const base = {
    status: "draft",
    changeStage: null,
    revisionStatus: "draft",
    releaseControl: "warn" as const,
  };

  it("lets a plain draft of an unreleased revision through", () => {
    expect(lockVerdict(base)).toEqual({ kind: "ok" });
  });

  it("refuses anything but a draft first, whatever else holds", () => {
    for (const methodStatus of ["active", "archived"]) {
      expect(
        lockVerdict({
          ...base,
          status: methodStatus,
          changeStage: "draft",
          revisionStatus: "released",
          releaseControl: "off",
        }),
      ).toEqual({ kind: "locked", reason: "not_draft" });
    }
  });

  it("freezes a change request's draft in review or approved", () => {
    expect(FROZEN_CHANGE_STAGES).toEqual(["in_review", "approved"]);
    for (const stage of FROZEN_CHANGE_STAGES) {
      expect(lockVerdict({ ...base, changeStage: stage })).toEqual({
        kind: "locked",
        reason: "change_frozen",
      });
    }
  });

  it("lets a change request's own draft skip release control", () => {
    expect(
      lockVerdict({
        ...base,
        changeStage: "draft",
        revisionStatus: "released",
        releaseControl: "enforce",
      }),
    ).toEqual({ kind: "ok" });
  });

  it("applies release control to a released or obsolete revision", () => {
    for (const revisionStatus of ["released", "obsolete"]) {
      expect(
        lockVerdict({ ...base, revisionStatus, releaseControl: "enforce" }),
      ).toEqual({ kind: "locked", reason: "release_enforced" });
      expect(
        lockVerdict({ ...base, revisionStatus, releaseControl: "warn" }),
      ).toEqual({ kind: "warn" });
      expect(
        lockVerdict({ ...base, revisionStatus, releaseControl: "off" }),
      ).toEqual({ kind: "ok" });
    }
  });

  it("names the warning code the web acknowledges", () => {
    const problem = releasedRevisionWarning(
      { number: "IT-00001", revision: "B" },
      "m1",
    );
    expect(problem).toMatchObject({
      code: "item_method.released_revision",
      severity: "warn",
      target: { type: "item_method", id: "m1" },
    });
    expect(problem.code).toMatch(/^[a-z][a-z0-9_.]{0,63}$/);
  });

  it("answers refusals as JSON with a stable code", async () => {
    const locked = methodLocked("change_frozen");
    expect(locked.status).toBe(409);
    expect(await body(locked)).toMatchObject({
      code: "METHOD_LOCKED",
      reason: "change_frozen",
    });
    const loop = bomLoop(["a", "b", "a"]);
    expect(loop.status).toBe(422);
    expect(await body(loop)).toMatchObject({
      code: "BOM_LOOP",
      path: ["a", "b", "a"],
    });
  });
});

// --- the loop guard (assertNoCycle's walk) ----------------------------------

function graph(edges: Record<string, string[]>): EdgeLoader {
  return async (ids) =>
    ids.flatMap((id) => (edges[id] ?? []).map((child) => [id, child] as const));
}

describe("findPath (BOM loop guard)", () => {
  it("is clear when the parent is not under the new component", async () => {
    // Adding B under A: is A anywhere below B?
    const edges = graph({ B: ["C", "D"], C: ["E"] });
    expect(await findPath(["B"], "A", edges)).toEqual({ kind: "clear" });
  });

  it("finds a loop several levels down and returns its path", async () => {
    // A -> B (new line); B -> C -> D -> A already: a loop A B C D A.
    const edges = graph({ B: ["C"], C: ["D"], D: ["A"] });
    expect(await findPath(["B"], "A", edges)).toEqual({
      kind: "loop",
      path: ["B", "C", "D", "A"],
    });
  });

  it("catches a direct self-line", async () => {
    expect(await findPath(["A"], "A", graph({}))).toEqual({
      kind: "loop",
      path: ["A"],
    });
  });

  it("walks from several new components at once (a copy)", async () => {
    const edges = graph({ X: ["Y"], Z: ["A"] });
    const walk = await findPath(["X", "Z"], "A", edges);
    expect(walk).toEqual({ kind: "loop", path: ["Z", "A"] });
  });

  it("visits a shared sub-assembly once (diamonds are not loops)", async () => {
    const calls: string[][] = [];
    const base = graph({ B: ["C", "D"], C: ["E"], D: ["E"], E: [] });
    const edges: EdgeLoader = (ids) => {
      calls.push([...ids]);
      return base(ids);
    };
    expect(await findPath(["B"], "A", edges)).toEqual({ kind: "clear" });
    expect(calls.flat().filter((id) => id === "E")).toHaveLength(1);
  });

  it("refuses a tree deeper than the level cap", async () => {
    const chain: Record<string, string[]> = {};
    for (let i = 0; i < 10; i++) chain[`n${i}`] = [`n${i + 1}`];
    expect(await findPath(["n0"], "A", graph(chain), 5)).toEqual({
      kind: "too_deep",
    });
  });
});

// --- activation repoint -----------------------------------------------------

describe("linesToRepoint (activation)", () => {
  const line = (
    id: string,
    componentMethodId: string | null,
    parentMethodStatus = "active",
  ) => ({ id, componentMethodId, parentMethodStatus });

  it("moves lines on live parents from any other version, or none, to the target", () => {
    const lines = [
      line("a", "v1"),
      line("b", null, "draft"),
      // Left on a version archived long ago: it must not stay there for ever.
      line("c", "v0"),
    ];
    expect(linesToRepoint(lines, "v3").map((l) => l.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("leaves archived parents and lines already on the target", () => {
    const lines = [
      line("archivedParent", "v1", "archived"),
      line("onTarget", "v3"),
    ];
    expect(linesToRepoint(lines, "v3")).toEqual([]);
  });
});

describe("nextVersion", () => {
  it("numbers after the highest existing version", () => {
    expect(nextVersion([])).toBe(1);
    expect(nextVersion([{ version: 1 }, { version: 4 }, { version: 2 }])).toBe(
      5,
    );
  });
});

// --- parts a change request has not released yet -----------------------------

describe("unreleasedUseProblem", () => {
  const part = (values: Record<string, unknown> = {}) => ({
    active: false,
    createdByChangeId: "cr1",
    revisionStatus: "draft" as const,
    ...values,
  });

  it("lets a change's drafts use the parts that change made, and only those", () => {
    expect(unreleasedUseProblem({ changeId: "cr1" }, part())).toBeNull();
    expect(unreleasedUseProblem({ changeId: "cr2" }, part())).toContain(
      "not released yet",
    );
    expect(unreleasedUseProblem({ changeId: null }, part())).toContain(
      "not released yet",
    );
  });

  it("treats a released part like any other, and refuses inactive ones", () => {
    const released = part({ revisionStatus: "released", active: true });
    expect(unreleasedUseProblem({ changeId: null }, released)).toBeNull();
    const off = part({ createdByChangeId: null });
    expect(unreleasedUseProblem({ changeId: "cr1" }, off)).toContain(
      "inactive",
    );
    expect(
      unreleasedUseProblem(
        { changeId: "cr1" },
        part({ revisionStatus: "released" }),
      ),
    ).toContain("inactive");
  });
});

// --- what an item change does to the BOMs that use it --------------------------

describe("unitChangeProblems", () => {
  const item = { id: "i1", number: "IT-00001", revision: "" };
  const use = (
    parentItemId: string,
    parentNumber: string,
    parentRevision = "",
  ) => ({
    parentItemId,
    parentNumber,
    parentRevision,
  });

  it("says nothing while no live BOM uses the item", () => {
    expect(unitChangeProblems(item, [])).toEqual([]);
  });

  it("refuses while a BOM uses the item, naming each BOM once", () => {
    const problems = unitChangeProblems(item, [
      use("p2", "TOP-2", "B"),
      use("p1", "TOP-1"),
      use("p1", "TOP-1"),
    ]);
    expect(problems).toMatchObject([
      {
        code: "item_unit_in_boms",
        severity: "block",
        values: { lines: 3, parents: 2, boms: "TOP-1, TOP-2 rev B", more: 0 },
      },
    ]);
    expect(problems[0].message).toContain("TOP-1, TOP-2 rev B");
  });

  it("names the first BOMs and counts the rest", () => {
    const many = Array.from({ length: UNIT_CHANGE_BOMS_SHOWN + 3 }, (_, i) =>
      use(`p${i}`, `TOP-${String(i).padStart(2, "0")}`),
    );
    const [problem] = unitChangeProblems(item, many);
    expect(problem.values?.more).toBe(3);
    expect(String(problem.values?.boms).split(", ")).toHaveLength(
      UNIT_CHANGE_BOMS_SHOWN,
    );
    expect(problem.message).toContain("and 3 more");
  });
});

describe("movesToRevision (use this revision in BOMs)", () => {
  const use = {
    changeId: null,
    parentStatus: "released",
    componentUnitId: "ea",
  };
  it("moves ordinary lines, and released parents unless control is enforced", () => {
    const warn = { unitId: "ea", releaseControl: "warn" as const };
    const enforce = { unitId: "ea", releaseControl: "enforce" as const };
    expect(movesToRevision(use, warn)).toBe(true);
    expect(movesToRevision(use, enforce)).toBe(false);
    expect(movesToRevision({ ...use, parentStatus: "draft" }, enforce)).toBe(
      true,
    );
  });
  it("leaves a change request's drafts and lines in another unit alone", () => {
    const context = { unitId: "ea", releaseControl: "off" as const };
    expect(movesToRevision({ ...use, changeId: "cr1" }, context)).toBe(false);
    expect(movesToRevision({ ...use, componentUnitId: "kg" }, context)).toBe(
      false,
    );
  });
});

describe("pickDefaults (which version a whole-item read uses)", () => {
  it("takes the active version, else the newest draft", () => {
    const row = (
      itemId: string,
      version: number,
      methodStatus: "draft" | "active",
    ) => ({
      id: `${itemId}${version}`,
      itemId,
      version,
      status: methodStatus,
    });
    const picked = pickDefaults([
      row("a", 3, "draft"),
      row("a", 1, "active"),
      row("b", 1, "draft"),
      row("b", 2, "draft"),
    ]);
    expect(picked.get("a")).toMatchObject({ id: "a1", status: "active" });
    expect(picked.get("b")).toMatchObject({ id: "b2", status: "draft" });
  });
});

// --- line and step rules ------------------------------------------------------

describe("BOM line rules", () => {
  it("derives the line type from the component's supply", () => {
    expect(resolveLineType("make", null)).toBe("sub_assembly");
    expect(resolveLineType("make", "kit")).toBe("kit");
    expect(resolveLineType("make", "bought")).toBe("sub_assembly");
    expect(resolveLineType("buy", "kit")).toBe("bought");
    expect(resolveLineType("stock", null)).toBe("stock");
  });

  it("needs a positive quantity", () => {
    expect(positiveDecimal("quantity", "2.5")).toBe("2.5");
    expect(status(() => positiveDecimal("quantity", "0"))).toBe(422);
    expect(status(() => positiveDecimal("quantity", "-1"))).toBe(422);
    expect(status(() => positiveDecimal("quantity", "abc"))).toBe(400);
    // Rounded to scale 6 first: a quantity that rounds to zero is refused.
    expect(status(() => positiveDecimal("quantity", "0.0000001"))).toBe(422);
  });

  it("keeps scrap in [0, 100)", () => {
    expect(scrapDecimal(null)).toBe("0");
    expect(scrapDecimal("")).toBe("0");
    expect(scrapDecimal("12.5")).toBe("12.5");
    expect(status(() => scrapDecimal("100"))).toBe(422);
    expect(status(() => scrapDecimal("x"))).toBe(400);
  });

  it("reorders only with every row named once", () => {
    expect(status(() => assertSameSet(["b", "a"], ["a", "b"]))).toBeNull();
    expect(status(() => assertSameSet(["a"], ["a", "b"]))).toBe(422);
    expect(status(() => assertSameSet(["a", "a"], ["a", "b"]))).toBe(422);
    expect(status(() => assertSameSet(["a", "c"], ["a", "b"]))).toBe(422);
  });

  it("bounds operation minutes", () => {
    expect(minutesDecimal("runMinutes", "1.25", 4)).toBe("1.25");
    expect(status(() => minutesDecimal("runMinutes", "1000001", 4))).toBe(422);
  });

  it("keeps limits only on number steps and options only on list steps", () => {
    expect(
      stepValues({
        kind: "text",
        label: " Note ",
        min: "1",
        max: "2",
        unit: "mm",
        options: ["a", "b"],
      }),
    ).toMatchObject({
      label: "Note",
      min: null,
      max: null,
      unit: null,
      options: [],
    });
    expect(
      stepValues({
        kind: "number",
        label: "Bore",
        min: "9.9",
        max: "10.1",
        unit: "mm",
      }),
    ).toMatchObject({ min: "9.9", max: "10.1", unit: "mm" });
    expect(
      status(() =>
        stepValues({ kind: "number", label: "x", min: "2", max: "1" }),
      ),
    ).toBe(422);
    expect(
      status(() =>
        stepValues({ kind: "list", label: "x", options: ["a", " a "] }),
      ),
    ).toBe(422);
    expect(
      stepValues({ kind: "list", label: "x", options: ["ok", "rework", "ok"] })
        .options,
    ).toEqual(["ok", "rework"]);
  });
});

// --- explosion ---------------------------------------------------------------

function line(
  methodId: string,
  index: number,
  partial: Partial<ExplodeLine> &
    Pick<ExplodeLine, "componentItemId" | "quantity">,
): ExplodeLine {
  return {
    lineId: `${methodId}-${index}`,
    methodId,
    componentMethodId: null,
    conversionFactor: null,
    scrapPercent: "0",
    lineType: "bought",
    position: index,
    number: partial.componentItemId.toUpperCase(),
    revision: "",
    name: partial.componentItemId,
    kind: "part",
    supply: "buy",
    unitCode: "ea",
    operationName: null,
    ...partial,
  };
}

/** An in-memory loader: methods by item, lines by method. */
function loader(
  methodsByItem: Record<string, MethodRef>,
  linesByMethod: Record<string, ExplodeLine[]>,
): ExplodeLoader & { calls: number } {
  const state = {
    calls: 0,
    linesOf: async (ids: readonly string[]) => {
      state.calls++;
      return ids.flatMap((id) => linesByMethod[id] ?? []);
    },
    activeMethodsOf: async (ids: readonly string[]) =>
      new Map(
        ids
          .filter((id) => methodsByItem[id])
          .map((id) => [id, methodsByItem[id] as MethodRef]),
      ),
    methodsByIds: async (ids: readonly string[]) => {
      const all = Object.values(methodsByItem);
      return new Map(
        ids
          .map((id) => all.find((m) => m.id === id))
          .filter((m): m is MethodRef => Boolean(m))
          .map((m) => [m.id, m]),
      );
    },
  };
  return state;
}

const ref = (id: string): MethodRef => ({ id, version: 1, status: "active" });

describe("buildExplosion", () => {
  it("walks a change request's own drafts instead of the version a line points at", async () => {
    const methods = { top: ref("mTop"), sub: ref("mSub") };
    const draft: MethodRef = { id: "mSubDraft", version: 2, status: "draft" };
    const lines = {
      mTop: [
        line("mTop", 1, {
          componentItemId: "sub",
          componentMethodId: "mSub",
          quantity: "1",
          lineType: "sub_assembly",
        }),
      ],
      mSub: [line("mSub", 1, { componentItemId: "old", quantity: "1" })],
      mSubDraft: [
        line("mSubDraft", 1, { componentItemId: "new", quantity: "1" }),
      ],
    };
    const base = loader(methods, lines);
    const result = await buildExplosion(
      { itemId: "top", method: methods.top },
      {
        ...base,
        preferredMethodsOf: async (ids) =>
          new Map(ids.filter((id) => id === "sub").map((id) => [id, draft])),
      },
    );
    expect(result.nodes.map((n) => n.itemId)).toEqual(["sub", "new"]);
    expect(result.nodes[0]?.method).toEqual(draft);
  });

  it("says cut short at the depth cap only when something is below", async () => {
    const methods = { top: ref("mTop"), sub: ref("mSub") };
    const lines = {
      mTop: [
        line("mTop", 1, {
          componentItemId: "sub",
          quantity: "1",
          lineType: "sub_assembly",
        }),
      ],
    };
    const root = { itemId: "top", method: methods.top };
    const empty = await buildExplosion(root, loader(methods, lines), {
      depth: 1,
    });
    expect(empty.truncated).toBe(false);
    const full = await buildExplosion(
      root,
      loader(methods, {
        ...lines,
        mSub: [line("mSub", 1, { componentItemId: "bolt", quantity: "1" })],
      }),
      { depth: 1 },
    );
    expect(full.truncated).toBe(true);
  });

  it("multiplies quantities down the tree, with scrap compounded", async () => {
    const methods = { top: ref("mTop"), sub: ref("mSub") };
    const lines = {
      mTop: [
        line("mTop", 1, {
          componentItemId: "sub",
          quantity: "2",
          lineType: "sub_assembly",
          supply: "make",
          scrapPercent: "10",
        }),
        line("mTop", 2, { componentItemId: "bolt", quantity: "4" }),
      ],
      mSub: [
        line("mSub", 1, {
          componentItemId: "sheet",
          quantity: "500",
          conversionFactor: "0.001",
          scrapPercent: "5",
        }),
      ],
    };
    const result = await buildExplosion(
      { itemId: "top", method: methods.top },
      loader(methods, lines),
    );
    expect(result.truncated).toBe(false);
    expect(result.nodes.map((n) => [n.itemId, n.level])).toEqual([
      ["sub", 1],
      ["sheet", 2],
      ["bolt", 1],
    ]);
    const [sub, sheet, bolt] = result.nodes;
    expect(sub).toMatchObject({
      quantityPer: "2",
      extendedQuantity: "2",
      extendedWithScrap: "2.222222",
      hasChildren: true,
      method: methods.sub,
    });
    // 500 g at 0.001 kg/g = 0.5 per sub; 2 subs -> 1; with scrap 2 / 0.9 * 0.5 / 0.95.
    expect(sheet).toMatchObject({
      quantityPer: "0.5",
      extendedQuantity: "1",
      extendedWithScrap: "1.169591",
      parentKey: sub?.key,
    });
    expect(bolt?.hasChildren).toBe(false);
    expect(quantityPer({ quantity: "3", conversionFactor: null })).toBe("3");
    expect(withScrap("10", "0")).toBe("10");
  });

  it("flags a loop instead of walking it", async () => {
    const methods = { a: ref("mA"), b: ref("mB") };
    const lines = {
      mA: [
        line("mA", 1, {
          componentItemId: "b",
          quantity: "1",
          lineType: "sub_assembly",
        }),
      ],
      mB: [
        line("mB", 1, {
          componentItemId: "a",
          quantity: "1",
          lineType: "sub_assembly",
        }),
      ],
    };
    const result = await buildExplosion(
      { itemId: "a", method: methods.a },
      loader(methods, lines),
    );
    expect(result.nodes.map((n) => [n.itemId, n.cycle])).toEqual([
      ["b", false],
      ["a", true],
    ]);
  });

  it("follows a line's pinned version over the component's active one", async () => {
    const pinned: MethodRef = { id: "mSubOld", version: 1, status: "archived" };
    const methods = { top: ref("mTop"), sub: { ...ref("mSub"), version: 2 } };
    const all = loader(methods, {
      mTop: [
        line("mTop", 1, {
          componentItemId: "sub",
          quantity: "1",
          lineType: "sub_assembly",
          componentMethodId: "mSubOld",
        }),
      ],
      mSubOld: [line("mSubOld", 1, { componentItemId: "old", quantity: "1" })],
      mSub: [line("mSub", 1, { componentItemId: "new", quantity: "1" })],
    });
    all.methodsByIds = async () => new Map([[pinned.id, pinned]]);
    const result = await buildExplosion(
      { itemId: "top", method: methods.top },
      all,
    );
    expect(result.nodes.map((n) => n.itemId)).toEqual(["sub", "old"]);
  });

  it("stops at the depth and node caps and says so", async () => {
    const methods: Record<string, MethodRef> = {};
    const lines: Record<string, ExplodeLine[]> = {};
    for (let i = 0; i < 6; i++) {
      methods[`i${i}`] = ref(`m${i}`);
      lines[`m${i}`] = [
        line(`m${i}`, 1, {
          componentItemId: `i${i + 1}`,
          quantity: "1",
          lineType: "sub_assembly",
        }),
      ];
    }
    const deep = await buildExplosion(
      { itemId: "i0", method: methods.i0 as MethodRef },
      loader(methods, lines),
      { depth: 3 },
    );
    expect(deep.truncated).toBe(true);
    expect(deep.nodes).toHaveLength(3);

    const wide = await buildExplosion(
      { itemId: "w", method: ref("mW") },
      loader(
        {},
        {
          mW: Array.from({ length: 10 }, (_, i) =>
            line("mW", i, { componentItemId: `c${i}`, quantity: "1" }),
          ),
        },
      ),
      { maxNodes: 4 },
    );
    expect(wide.truncated).toBe(true);
    expect(wide.nodes).toHaveLength(4);
  });

  it("reads one level per query, not one query per line", async () => {
    const methods = { top: ref("mTop"), a: ref("mA"), b: ref("mB") };
    const l = loader(methods, {
      mTop: [
        line("mTop", 1, {
          componentItemId: "a",
          quantity: "1",
          lineType: "kit",
        }),
        line("mTop", 2, {
          componentItemId: "b",
          quantity: "1",
          lineType: "kit",
        }),
      ],
      mA: [line("mA", 1, { componentItemId: "x", quantity: "1" })],
      mB: [line("mB", 1, { componentItemId: "y", quantity: "1" })],
    });
    await buildExplosion({ itemId: "top", method: methods.top }, l);
    expect(l.calls).toBe(2);
  });

  it("exports CSV in the documented columns, formula-safe, without costs", async () => {
    const result = await buildExplosion(
      { itemId: "top", method: ref("mTop") },
      loader(
        {},
        {
          mTop: [
            line("mTop", 1, {
              componentItemId: "c",
              quantity: "2",
              name: "=HYPERLINK(1)",
            }),
          ],
        },
      ),
    );
    const csv = bomCsv(result.nodes);
    const rows = csv.replace(/^﻿/, "").trim().split(/\r?\n/);
    expect(rows[0]).toBe(BOM_CSV_COLUMNS.map((c) => `"${c}"`).join(","));
    // One byte-order mark, at the start.
    expect(csv.match(/\uFEFF/g)).toHaveLength(1);
    expect(rows[1]).toContain("'=HYPERLINK(1)");
    expect(csv.toLowerCase()).not.toContain("cost");
  });
});

// --- cost roll-up --------------------------------------------------------------

const rates = {
  labour: 6000,
  machine: 3000,
  overhead: 1200,
  source: "default" as const,
};

describe("cost roll-up", () => {
  it("shares setup over the lot, charges machine on run time and overhead once", () => {
    const cost = operationCost({ setupMinutes: 60, runMinutes: 30 }, 10, rates);
    // labour hours: 1 h / 10 + 0.5 h = 0.6 -> 3600; machine 0.5 h -> 1500;
    // overhead on labour hours only -> 720.
    expect(cost.labour).toBeCloseTo(3600);
    expect(cost.machine).toBeCloseTo(1500);
    expect(cost.overhead).toBeCloseTo(720);
    expect(cost.material).toBe(0);
  });

  it("rolls sub-assemblies up with scrap and reports what is missing", () => {
    const methods = new Map<string, RollupMethod>([
      [
        "mTop",
        {
          id: "mTop",
          itemId: "top",
          version: 3,
          operations: [
            {
              id: "op1",
              name: "Assemble",
              setupMinutes: 0,
              runMinutes: 60,
              workCenterId: null,
              processId: null,
            },
          ],
          lines: [
            {
              id: "l1",
              componentItemId: "sub",
              componentMethodId: "mSub",
              quantityPer: 2,
              scrapPercent: 50,
            },
            {
              id: "l2",
              componentItemId: "bolt",
              componentMethodId: null,
              quantityPer: 4,
              scrapPercent: 0,
            },
            {
              id: "l3",
              componentItemId: "paint",
              componentMethodId: null,
              quantityPer: 1,
              scrapPercent: 0,
            },
          ],
        },
      ],
      [
        "mSub",
        {
          id: "mSub",
          itemId: "sub",
          version: 1,
          operations: [],
          lines: [
            {
              id: "l4",
              componentItemId: "sheet",
              componentMethodId: null,
              quantityPer: 1,
              scrapPercent: 0,
            },
          ],
        },
      ],
    ]);
    const items = new Map(
      ["top", "sub", "bolt", "paint", "sheet"].map((id) => [
        id,
        { id, number: id.toUpperCase(), revision: "", name: id },
      ]),
    );
    const result = computeRollup({
      rootItemId: "top",
      rootMethodId: "mTop",
      lotSize: 1,
      methods,
      items,
      ratesFor: () => rates,
      assumedCosts: new Map([
        ["bolt", 10],
        ["sheet", 100],
      ]),
    });
    // sub = 100 per unit, needed 2 / 0.5 = 4 -> 400; bolts 4 × 10 = 40.
    expect(result.perUnit.material).toBeCloseTo(440);
    expect(result.perUnit.labour).toBeCloseTo(6000);
    expect(result.perUnit.overhead).toBeCloseTo(1200);
    expect(result.perUnit.total).toBeCloseTo(440 + 6000 + 3000 + 1200);
    expect(result.missingCosts).toEqual([{ itemId: "paint", number: "PAINT" }]);
    const sheet = result.nodes.find((node) => node.itemId === "sheet");
    expect(sheet).toMatchObject({ source: "assumed", extendedQuantity: 4 });
    expect(result.nodes.find((n) => n.itemId === "sub")?.source).toBe("rolled");
  });

  it("does not loop through a cycle", () => {
    const methods = new Map<string, RollupMethod>([
      [
        "mA",
        {
          id: "mA",
          itemId: "a",
          version: 1,
          operations: [],
          lines: [
            {
              id: "l1",
              componentItemId: "a",
              componentMethodId: "mA",
              quantityPer: 1,
              scrapPercent: 0,
            },
          ],
        },
      ],
    ]);
    const result = computeRollup({
      rootItemId: "a",
      rootMethodId: "mA",
      lotSize: 1,
      methods,
      items: new Map(),
      ratesFor: () => rates,
      assumedCosts: new Map(),
    });
    expect(result.nodes).toHaveLength(1);
    expect(result.nodes[0]?.source).toBe("cycle");
  });

  it("fills each rate on its own: a center's labour keeps the default overhead", () => {
    expect(
      resolveOperationRates(
        { workCenterId: "wc1", processId: "p1" },
        {
          byWorkCenter: new Map([
            ["wc1", { labour: 100 }],
            ["wc2", { machine: 50 }],
          ]),
          processWorkCenters: new Map([["p1", ["wc1", "wc2"]]]),
          defaults: { labour: 10, machine: 20, overhead: 30 },
        },
      ),
    ).toEqual({
      labour: 100,
      machine: 50,
      overhead: 30,
      source: "work_center",
    });
  });

  it("reports timed work without a labour or machine rate, never idle rows", () => {
    const op = (id: string, runMinutes: number) => ({
      id,
      name: id,
      setupMinutes: 0,
      runMinutes,
      workCenterId: null,
      processId: null,
    });
    const run = (machine: number | null) =>
      computeRollup({
        rootItemId: "a",
        rootMethodId: "m",
        lotSize: 1,
        methods: new Map<string, RollupMethod>([
          [
            "m",
            {
              id: "m",
              itemId: "a",
              version: 1,
              lines: [],
              operations: [op("cut", 5), op("note", 0)],
            },
          ],
        ]),
        items: new Map(),
        ratesFor: () => ({
          labour: null,
          machine,
          overhead: 100,
          source: "default",
        }),
        assumedCosts: new Map(),
      }).missingRates;
    expect(run(null)).toEqual([{ operationId: "cut", name: "cut" }]);
    expect(run(3000)).toEqual([]);
  });

  it("takes rates from the work center, then the process average, then the default", () => {
    const tables = {
      byWorkCenter: new Map([
        ["wc1", { labour: 100 }],
        ["wc2", { labour: 300, machine: 50 }],
      ]),
      processWorkCenters: new Map([["p1", ["wc1", "wc2"]]]),
      defaults: { labour: 10 },
    };
    expect(
      resolveOperationRates({ workCenterId: "wc2", processId: null }, tables),
    ).toEqual({
      labour: 300,
      machine: 50,
      overhead: null,
      source: "work_center",
    });
    expect(
      resolveOperationRates({ workCenterId: null, processId: "p1" }, tables),
    ).toEqual({
      labour: 200,
      machine: 50,
      overhead: null,
      source: "process_average",
    });
    expect(
      resolveOperationRates({ workCenterId: "wcX", processId: null }, tables),
    ).toMatchObject({ labour: 10, source: "default" });
    expect(
      resolveOperationRates(
        { workCenterId: null, processId: null },
        { ...tables, defaults: {} },
      ),
    ).toMatchObject({ labour: null, source: "none" });
  });
});
