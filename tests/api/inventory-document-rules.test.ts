import { describe, expect, it, vi } from "vitest";

// Pure rules of stock documents: what a line writes, how far a shipment may
// go over its order, what is still on its way, and which steps show.
vi.mock("../../apps/api/src/database", () => ({ default: {}, schema: {} }));

import type { StockItem } from "../../apps/api/src/inventory/catalog";
import {
  arrivalEntries,
  lineEntries,
} from "../../apps/api/src/inventory-document/entries";
import { lotsOfPart } from "../../apps/api/src/inventory-document/line-lots";
import type { LineRow } from "../../apps/api/src/inventory-document/lines";
import {
  type DocumentFacts,
  documentActions,
} from "../../apps/api/src/inventory-document/status";
import { overQuantityProblem } from "../../apps/api/src/inventory-document/tolerance";

const line = {
  id: "l1",
  itemId: "i1",
  quantity: "5",
  correctedQuantity: null,
  direction: null as "in" | "out" | null,
  fromBinId: "from",
  toBinId: "to",
  reasonId: null as string | null,
  note: "why",
  lots: [] as LineRow["lots"],
};
const lot = (lotId: string, quantity: string, more: object = {}) =>
  ({
    lotId,
    quantity,
    correctedQuantity: null,
    ...more,
  }) as LineRow["lots"][number];
const document = (
  kind: "receipt" | "shipment" | "transfer" | "adjustment" | "issue",
  toSiteId: string | null = null,
  sourceType: "work_order" | null = null,
) => ({ id: "d1", kind, siteId: "s1", toSiteId, sourceType });
const reasons = new Map([
  ["broken", "scrap" as const],
  ["counted", "adjust" as const],
]);
const brief = (entries: ReturnType<typeof lineEntries>) =>
  entries.map((entry) => [
    entry.entryType,
    entry.siteId,
    entry.binId,
    entry.quantity,
  ]);

describe("lineEntries", () => {
  it("adds what is received and takes away what is shipped", () => {
    expect(brief(lineEntries(document("receipt"), line, reasons))).toEqual([
      ["receipt", "s1", "to", "5"],
    ]);
    expect(brief(lineEntries(document("shipment"), line, reasons))).toEqual([
      ["shipment", "s1", "from", "-5"],
    ]);
  });

  it("keeps a move inside a site balanced", () => {
    expect(brief(lineEntries(document("transfer"), line, reasons))).toEqual([
      ["move_out", "s1", "from", "-5"],
      ["move_in", "s1", "to", "5"],
    ]);
  });

  it("writes only the leaving half to another site; arriving is its own row", () => {
    const away = document("transfer", "s2");
    expect(brief(lineEntries(away, line, reasons))).toEqual([
      ["move_out", "s1", "from", "-5"],
    ]);
    const place = { siteId: "s2", binId: "dock" };
    const arrive = (quantity: string) =>
      arrivalEntries(away, line, [{ quantity }], place);
    expect(brief(arrive("3"))).toEqual([["move_in", "s2", "dock", "3"]]);
    expect(arrive("0")).toEqual([]);
  });

  it("books scrap as scrap, only when taking away", () => {
    const entry = (direction: "in" | "out", reasonId: string | null) =>
      lineEntries(
        document("adjustment"),
        { ...line, direction, reasonId },
        reasons,
      )[0]?.entryType;
    expect(entry("out", "broken")).toBe("scrap");
    expect(entry("out", "counted")).toBe("adjust_out");
    expect(entry("out", null)).toBe("adjust_out");
    expect(entry("in", "broken")).toBe("adjust_in");
  });

  it("uses the corrected quantity and writes nothing for zero or no item", () => {
    const corrected = { ...line, correctedQuantity: "2.500000" };
    expect(
      lineEntries(document("receipt"), corrected, reasons)[0]?.quantity,
    ).toBe("2.5");
    for (const empty of [
      { ...line, correctedQuantity: "0" },
      { ...line, itemId: null },
    ]) {
      expect(lineEntries(document("receipt"), empty, reasons)).toEqual([]);
    }
  });
});

describe("lineEntries of lots", () => {
  const named = {
    ...line,
    lots: [lot("a", "3"), lot("b", "2", { correctedQuantity: "0" })],
  };

  it("writes a row per lot, and none for a lot taken back", () => {
    const entries = lineEntries(document("transfer"), named, reasons);
    expect(entries.map((entry) => [entry.lotId, entry.quantity])).toEqual([
      ["a", "-3"],
      ["a", "3"],
    ]);
  });

  it("tells output from what was bought, and returns from issues", () => {
    const type = (
      kind: "receipt" | "issue",
      source: "work_order" | null,
      direction: "in" | "out" | null = null,
    ) =>
      lineEntries(
        document(kind, null, source),
        { ...line, direction },
        reasons,
      )[0]?.entryType;
    expect(type("receipt", "work_order")).toBe("output");
    expect(type("receipt", null)).toBe("receipt");
    expect(type("issue", "work_order", "out")).toBe("issue");
    expect(type("issue", "work_order", "in")).toBe("issue_return");
  });
});

describe("lotsOfPart", () => {
  const item = {
    id: "i1",
    number: "B-1",
    revision: "",
    tracking: "batch",
    unitDecimals: 3,
    unitCode: "EA",
  } as StockItem;
  const left = [
    { lotId: "a", number: "A", quantity: "3" },
    { lotId: "b", number: "B", quantity: "2" },
  ];

  it("needs no names for all of it, or while one lot is left", () => {
    expect(lotsOfPart({ item, quantity: "5", left })).toEqual([
      { lotId: "a", quantity: "3" },
      { lotId: "b", quantity: "2" },
    ]);
    expect(lotsOfPart({ item, quantity: "1", left: left.slice(0, 1) })).toEqual(
      [{ lotId: "a", quantity: "1" }],
    );
  });

  it("asks which lots a part is, and refuses names that don't fit", () => {
    const part = (named?: { lotId: string; quantity: string }[]) => () =>
      lotsOfPart({ item, quantity: "4", left, named });
    expect(part()).toThrow("say which lots");
    expect(part([{ lotId: "a", quantity: "4" }])).toThrow("3 left at most");
    expect(part([{ lotId: "a", quantity: "3" }])).toThrow("add up to 3");
    expect(part([{ lotId: "x", quantity: "4" }])).toThrow("not a lot of");
    expect(
      part([
        { lotId: "a", quantity: "2" },
        { lotId: "a", quantity: "2" },
      ]),
    ).toThrow("each lot once");
    expect(
      part([
        { lotId: "a", quantity: "3" },
        { lotId: "b", quantity: "1" },
      ])(),
    ).toHaveLength(2);
  });
});

describe("overQuantityProblem", () => {
  const check = (quantity: string, more: object = {}) =>
    overQuantityProblem({
      code: "over_shipment",
      label: "P-1",
      unitCode: "EA",
      ordered: "10",
      alreadyPosted: "0",
      quantity,
      tolerancePct: "0",
      withinTolerance: "warn",
      ...more,
    })?.severity ?? null;

  it("never goes over the order without a tolerance", () => {
    expect(check("10")).toBeNull();
    expect(check("10.000001")).toBe("block");
    expect(check("4", { alreadyPosted: "6" })).toBeNull();
    expect(check("4.5", { alreadyPosted: "6" })).toBe("block");
  });

  it("warns or stays silent up to the tolerance, and blocks past it", () => {
    const five = { tolerancePct: "5" };
    expect(check("10.5", five)).toBe("warn");
    expect(check("10.5", { ...five, withinTolerance: "silent" })).toBeNull();
    expect(check("10.51", { ...five, withinTolerance: "silent" })).toBe(
      "block",
    );
    // Decimal text: no rounding error lets a millionth through.
    expect(
      check("0.1", { ordered: "0.3", alreadyPosted: "0.2", tolerancePct: "0" }),
    ).toBeNull();
  });
});

describe("documentActions", () => {
  const all = { move: true, adjust: true };
  const facts = (change: Partial<DocumentFacts>): DocumentFacts => ({
    kind: "receipt",
    status: "draft",
    siteTransfer: false,
    lineCount: 1,
    needsApproval: false,
    approval: null,
    openLines: 1,
    movedLines: 0,
    wholeOnly: false,
    canPutAway: false,
    ...change,
  });
  const actions = (change: Partial<DocumentFacts>, rights = all) =>
    documentActions(facts(change), rights).sort();

  it("offers posting only once there is something to post", () => {
    expect(actions({ lineCount: 0 })).toEqual(["delete", "edit"]);
    expect(actions({})).toEqual(["delete", "edit", "post"]);
  });

  it("asks for approval first, and posts only what was approved", () => {
    const adjustment = { kind: "adjustment", needsApproval: true } as const;
    expect(actions(adjustment)).toEqual(["delete", "edit", "submit"]);
    expect(
      actions({ ...adjustment, status: "in_approval", approval: "pending" }),
    ).toEqual(["withdraw"]);
    expect(
      actions({ ...adjustment, status: "in_approval", approval: "approved" }),
    ).toEqual(["post", "withdraw"]);
  });

  it("ships and receives between sites, and picks inside one", () => {
    const away = { kind: "transfer", siteTransfer: true } as const;
    expect(actions(away)).toEqual(["delete", "edit", "ship"]);
    expect(
      actions({ ...away, status: "in_transit", openLines: 0, movedLines: 0 }),
    ).toEqual(["close_transit", "receive", "void"]);
    expect(actions({ kind: "transfer" })).toContain("pick");
    expect(
      actions({
        kind: "transfer",
        status: "in_transit",
        openLines: 1,
        movedLines: 1,
      }),
    ).toEqual(["finish", "pick", "post", "undo_line", "void"]);
  });

  it("only voids a put-away or a transfer that was closed short", () => {
    const done = { kind: "transfer", status: "posted", movedLines: 1 } as const;
    expect(actions(done)).toEqual(["undo_line", "void"]);
    expect(actions({ ...done, wholeOnly: true })).toEqual(["void"]);
  });

  it("keeps void, correction and adjustments for people who may adjust", () => {
    const mover = { move: true, adjust: false };
    expect(actions({ status: "posted", canPutAway: true }, mover)).toEqual([
      "put_away",
    ]);
    expect(actions({ kind: "adjustment" }, mover)).toEqual([]);
    expect(actions({ status: "posted" })).toEqual(["correct", "void"]);
    expect(actions({}, { move: false, adjust: false })).toEqual([]);
  });
});
