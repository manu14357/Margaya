import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));
vi.mock("../../../apps/api/src/events", () => ({ publishEvent: vi.fn() }));

const { restorableConfiguration } = await import(
  "../../../apps/api/src/configurator/backup"
);
const { compareBoms } = await import("../../../apps/api/src/configurator/ebom");
const { partDeclaration, rollUp, worstStatus } = await import(
  "../../../apps/api/src/configurator/compliance"
);
const { sameBom } = await import("../../../apps/api/src/configurator/import");
const { checkPattern, patternNumber } = await import(
  "../../../apps/api/src/configurator/materials"
);
const { externalRefIndex } = await import("../../../apps/api/src/item/csv");

const line = (componentItemId: string, quantity: string) => ({
  componentItemId,
  number: componentItemId.toUpperCase(),
  name: componentItemId,
  unitCode: "pc",
  quantity,
  lineType: null,
});

describe("compareBoms", () => {
  it("shows same, changed and one-sided rows by component", () => {
    const rows = compareBoms(
      [line("a", "2"), line("b", "1"), line("a", "1"), line("c", "5")],
      new Map([
        ["a", "3"],
        ["b", "2"],
        ["d", "1"],
      ]),
      new Map([["d", { number: "D", name: "d", unitCode: "pc" }]]),
    );
    const by = Object.fromEntries(
      rows.map((row) => [row.componentItemId, row]),
    );
    expect(by.a).toMatchObject({
      ebomQuantity: "3",
      mbomQuantity: "3",
      status: "same",
    });
    expect(by.b).toMatchObject({ status: "quantity" });
    expect(by.c).toMatchObject({ mbomQuantity: null, status: "only_ebom" });
    expect(by.d).toMatchObject({
      ebomQuantity: null,
      status: "only_mbom",
      number: "D",
    });
  });
});

describe("a configuration from a backup", () => {
  const row = {
    answers: { length: 2500, material: "Steel", coated: true },
    bom: [
      {
        componentItemId: "steel",
        number: "STEEL",
        name: "Steel",
        quantity: "2.5",
        unitCode: "pc",
        lineType: "bought",
        operationName: null,
      },
    ],
    routing: [
      {
        methodOperationId: "cut",
        name: "Cut",
        setupMinutes: "0",
        runMinutes: "1.5",
      },
    ],
    materials: [
      {
        itemId: "steel",
        quantityPer: "2.5",
        scrapPercent: "0",
        consume: "manual",
        methodOperationId: null,
        note: null,
      },
    ],
    price_lines: [{ label: "Long", amount: "-15" }],
  };
  const inArchive = (id: string) => id === "steel";

  it("comes back with items the backup holds", () => {
    expect(restorableConfiguration(row, inArchive)).toBe(true);
  });

  it("stays out with an item from elsewhere or another shape", () => {
    const [part] = row.materials;
    const [bomLine] = row.bom;
    for (const changed of [
      { materials: [{ ...part, itemId: "theirs" }] },
      { bom: [{ ...bomLine, componentItemId: "theirs" }] },
      { materials: [{ ...part, quantityPer: "a lot" }] },
      { materials: null },
      { answers: { length: { deep: true } } },
    ]) {
      expect(restorableConfiguration({ ...row, ...changed }, inArchive)).toBe(
        false,
      );
    }
  });
});

describe("compliance", () => {
  it("takes the worst status; nothing known is unknown", () => {
    expect(worstStatus([])).toBe("unknown");
    expect(worstStatus(["compliant", "exempt"])).toBe("exempt");
    expect(worstStatus(["compliant", "unknown", "exempt"])).toBe("unknown");
    expect(worstStatus(["unknown", "not_compliant"])).toBe("not_compliant");
  });

  const declaration = (
    itemId: string | null,
    supplierId: string | null,
    status: "compliant" | "exempt" | "not_compliant" | "unknown",
    validUntil: string | null = null,
    substances: string[] = [],
  ) => ({ itemId, supplierId, status, validUntil, substances });

  it("prefers the item's own declaration, then its suppliers'", () => {
    const rows = [
      declaration("i1", null, "exempt", null, ["Lead"]),
      declaration("i1", "s1", "not_compliant"),
      declaration(null, "s2", "compliant"),
    ];
    expect(partDeclaration(rows, "i1", ["s1"], "2026-12-12")).toMatchObject({
      status: "exempt",
      source: "item",
      substances: ["Lead"],
    });
    expect(
      partDeclaration(rows.slice(1), "i1", ["s1"], "2026-12-12").source,
    ).toBe("supplier_item");
    expect(partDeclaration(rows, "i2", ["s2"], "2026-12-12").source).toBe(
      "supplier",
    );
    expect(partDeclaration(rows, "i2", [], "2026-12-12")).toEqual({
      status: "unknown",
      source: "none",
      substances: [],
    });
  });

  it("counts an expired declaration as unknown", () => {
    const rows = [declaration("i1", null, "compliant", "2026-01-01")];
    expect(partDeclaration(rows, "i1", [], "2026-12-12").status).toBe(
      "unknown",
    );
    expect(partDeclaration(rows, "i1", [], "2025-12-31").status).toBe(
      "compliant",
    );
  });

  it("rolls the worst status up through the BOM", () => {
    const node = (
      key: string,
      parentKey: string | null,
      own: Parameters<typeof rollUp>[0][number]["own"],
    ) => ({
      key,
      parentKey,
      level: parentKey ? key.split("/").length - 1 : 0,
      itemId: key,
      number: key,
      revision: "A",
      name: key,
      hasChildren: false,
      own,
    });
    const none = {
      status: "unknown" as const,
      source: "none" as const,
      substances: [],
    };
    const nodes = rollUp([
      node("top", null, none),
      node("top/a", "top", {
        status: "compliant",
        source: "item",
        substances: [],
      }),
      node("top/b", "top", none),
      node("top/b/c", "top/b", {
        status: "exempt",
        source: "supplier",
        substances: ["Lead"],
      }),
    ]);
    const by = Object.fromEntries(nodes.map((entry) => [entry.key, entry]));
    expect(by["top/b"]).toMatchObject({
      status: "exempt",
      source: "components",
      substances: ["Lead"],
    });
    expect(by.top).toMatchObject({ status: "exempt", source: "components" });
  });
});

describe("import", () => {
  it("compares BOMs by component and quantity", () => {
    const a = new Map([
      ["x", "2"],
      ["y", "1.5"],
    ]);
    expect(
      sameBom(
        a,
        new Map([
          ["y", "1.500"],
          ["x", "2.0"],
        ]),
      ),
    ).toBe(true);
    expect(sameBom(a, new Map([["x", "2"]]))).toBe(false);
    expect(
      sameBom(
        a,
        new Map([
          ["x", "2"],
          ["y", "1"],
        ]),
      ),
    ).toBe(false);
  });

  it("indexes current revisions by external reference and drops shared ones", () => {
    const item = (
      id: string,
      externalRef: string | null,
      isCurrentRevision = true,
    ) => ({ id, externalRef, isCurrentRevision }) as never;
    const index = externalRefIndex([
      item("1", " PDM-1 "),
      item("2", "pdm-2"),
      item("3", "PDM-2"),
      item("4", "pdm-3", false),
      item("5", null),
    ]);
    expect([...index.keys()]).toEqual(["pdm-1"]);
  });
});

describe("material numbers", () => {
  it("accepts the five tokens and refuses anything else", () => {
    expect(checkPattern(" {substance}-{form}-{dimension} ")).toBe(
      "{substance}-{form}-{dimension}",
    );
    expect(() => checkPattern("MAT-")).toThrow();
    expect(() => checkPattern("{colour}")).toThrow();
    expect(() => checkPattern("{substance")).toThrow();
  });

  it("fills a pattern only when every token has a value", () => {
    expect(
      patternNumber("{substance}-{form}", {
        substance: { code: "ST" },
        form: { code: "SH" },
      }),
    ).toBe("ST-SH");
    expect(
      patternNumber("{substance}-{grade}", { substance: { code: "ST" } }),
    ).toBeNull();
    expect(patternNumber(null, { substance: { code: "ST" } })).toBeNull();
  });
});
