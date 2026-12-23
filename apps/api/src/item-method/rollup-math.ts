// The BOM cost roll-up, as pure arithmetic over a loaded tree (unit tested
// on its own). Report-only: nothing here writes an item cost.
//
// Rules:
// - material is the component's cost times the BOM quantity WITH scrap;
// - a made component rolls up its own method (bottom-up, recursively); a
//   bought or stocked one uses the cost assumed for this run, else it is
//   reported missing (no item cost exists before Purchasing);
// - setup minutes are spread over the lot; a sub-assembly's lot is the
//   parent lot times the quantity it needs (with scrap);
// - labour hours are setup plus run; machine hours are run only;
// - overhead is charged ONCE, on labour hours (never again on setup);
// - each rate (labour, machine, overhead) comes from the operation's work
//   center, else the plain average of the active work centers that run its
//   process, else the workspace default, so a center with only a labour
//   rate still takes the default overhead; a missing rate counts 0 and is
//   reported, never guessed.
// Money is in minor units of the costing currency, per one unit of the item.

export type RollupRates = {
  labour: number | null;
  machine: number | null;
  overhead: number | null;
  source: "work_center" | "process_average" | "default" | "none";
};

export type RollupOperation = {
  id: string;
  name: string;
  setupMinutes: number;
  runMinutes: number;
  workCenterId: string | null;
  processId: string | null;
};

export type RollupLine = {
  id: string;
  componentItemId: string;
  /** The method a made line rolls up through, or null (bought, stocked, none). */
  componentMethodId: string | null;
  /** Component units per parent unit (quantity × conversion factor). */
  quantityPer: number;
  scrapPercent: number;
};

export type RollupMethod = {
  id: string;
  itemId: string;
  version: number;
  lines: RollupLine[];
  operations: RollupOperation[];
};

export type RollupItem = {
  id: string;
  number: string;
  revision: string;
  name: string;
};

export type Breakdown = {
  material: number;
  labour: number;
  machine: number;
  overhead: number;
};

export type RollupNode = {
  key: string;
  parentKey: string | null;
  level: number;
  itemId: string;
  number: string;
  revision: string;
  name: string;
  quantityPer: number;
  scrapPercent: number;
  /** Per one root unit, with scrap compounded. */
  extendedQuantity: number;
  source: "rolled" | "assumed" | "item_cost" | "missing" | "cycle";
  unitCostMinor: number | null;
  extendedCostMinor: number | null;
};

export type RollupOperationResult = {
  key: string;
  itemId: string;
  methodVersion: number;
  operationId: string;
  name: string;
  lot: number;
  setupMinutes: number;
  runMinutes: number;
  rates: RollupRates;
  /** Per one unit of the item the operation belongs to. */
  perUnit: Breakdown;
  /** Per one root unit. */
  extended: Breakdown;
};

export type RollupResult = {
  perUnit: Breakdown & { total: number };
  nodes: RollupNode[];
  operations: RollupOperationResult[];
  missingCosts: { itemId: string; number: string }[];
  missingRates: { operationId: string; name: string }[];
  truncated: boolean;
};

const ZERO: Breakdown = { material: 0, labour: 0, machine: 0, overhead: 0 };

function add(a: Breakdown, b: Breakdown, times = 1): Breakdown {
  return {
    material: a.material + b.material * times,
    labour: a.labour + b.labour * times,
    machine: a.machine + b.machine * times,
    overhead: a.overhead + b.overhead * times,
  };
}

const sum = (b: Breakdown) => b.material + b.labour + b.machine + b.overhead;

/** One operation's cost per unit of its item, for a lot of `lot` units. */
export function operationCost(
  operation: Pick<RollupOperation, "setupMinutes" | "runMinutes">,
  lot: number,
  rates: RollupRates,
): Breakdown {
  const units = lot > 0 ? lot : 1;
  const setupHours = Math.max(0, operation.setupMinutes) / 60 / units;
  const runHours = Math.max(0, operation.runMinutes) / 60;
  const labourHours = setupHours + runHours;
  return {
    material: 0,
    labour: labourHours * (rates.labour ?? 0),
    machine: runHours * (rates.machine ?? 0),
    overhead: labourHours * (rates.overhead ?? 0),
  };
}

export function computeRollup(input: {
  rootItemId: string;
  rootMethodId: string;
  lotSize: number;
  methods: ReadonlyMap<string, RollupMethod>;
  items: ReadonlyMap<string, RollupItem>;
  ratesFor: (operation: RollupOperation) => RollupRates;
  assumedCosts: ReadonlyMap<string, number>;
  /** What the items cost today, for components without an assumption. */
  itemCosts?: ReadonlyMap<string, number>;
  maxNodes?: number;
  maxDepth?: number;
}): RollupResult {
  const maxNodes = input.maxNodes ?? 2000;
  const maxDepth = input.maxDepth ?? 20;
  const nodes: RollupNode[] = [];
  const operations: RollupOperationResult[] = [];
  const missingCosts = new Map<string, string>();
  const missingRates = new Map<string, string>();
  let truncated = false;

  // Cost of one unit of the method's item, made in a lot of `lot` units.
  const rollMethod = (
    method: RollupMethod,
    lot: number,
    ancestors: ReadonlySet<string>,
    parentKey: string | null,
    level: number,
    extended: number,
  ): Breakdown => {
    let total = ZERO;
    for (const operation of method.operations) {
      const rates = input.ratesFor(operation);
      // Overhead alone prices no work: time without a labour or a machine
      // rate is reported. An operation without time needs no rate.
      const timed = operation.setupMinutes > 0 || operation.runMinutes > 0;
      if (timed && rates.labour === null && rates.machine === null) {
        missingRates.set(operation.id, operation.name);
      }
      const perUnit = operationCost(operation, lot, rates);
      total = add(total, perUnit);
      operations.push({
        key: parentKey ? `${parentKey}#${operation.id}` : operation.id,
        itemId: method.itemId,
        methodVersion: method.version,
        operationId: operation.id,
        name: operation.name,
        lot,
        setupMinutes: operation.setupMinutes,
        runMinutes: operation.runMinutes,
        rates,
        perUnit,
        extended: add(ZERO, perUnit, extended),
      });
    }
    for (const line of method.lines) {
      if (nodes.length >= maxNodes || level > maxDepth) {
        truncated = true;
        break;
      }
      const item = input.items.get(line.componentItemId);
      const withScrap = line.quantityPer / (1 - line.scrapPercent / 100);
      const key = parentKey ? `${parentKey}/${line.id}` : line.id;
      const node: RollupNode = {
        key,
        parentKey,
        level,
        itemId: line.componentItemId,
        number: item?.number ?? "",
        revision: item?.revision ?? "",
        name: item?.name ?? "",
        quantityPer: line.quantityPer,
        scrapPercent: line.scrapPercent,
        extendedQuantity: extended * withScrap,
        source: "missing",
        unitCostMinor: null,
        extendedCostMinor: null,
      };
      nodes.push(node);
      const child = line.componentMethodId
        ? input.methods.get(line.componentMethodId)
        : undefined;
      let unit: Breakdown | null = null;
      if (ancestors.has(line.componentItemId)) {
        node.source = "cycle";
      } else if (child) {
        unit = rollMethod(
          child,
          lot * withScrap,
          new Set([...ancestors, line.componentItemId]),
          key,
          level + 1,
          extended * withScrap,
        );
        node.source = "rolled";
      } else if (input.assumedCosts.has(line.componentItemId)) {
        const cost = input.assumedCosts.get(line.componentItemId) ?? 0;
        unit = { ...ZERO, material: cost };
        node.source = "assumed";
      } else if (input.itemCosts?.has(line.componentItemId)) {
        const cost = input.itemCosts.get(line.componentItemId) ?? 0;
        unit = { ...ZERO, material: cost };
        node.source = "item_cost";
      } else {
        missingCosts.set(line.componentItemId, node.number);
      }
      if (unit) {
        node.unitCostMinor = sum(unit);
        node.extendedCostMinor = sum(unit) * extended * withScrap;
        total = add(total, unit, withScrap);
      }
    }
    return total;
  };

  const root = input.methods.get(input.rootMethodId);
  const perUnit = root
    ? rollMethod(root, input.lotSize, new Set([input.rootItemId]), null, 1, 1)
    : ZERO;
  return {
    perUnit: { ...perUnit, total: sum(perUnit) },
    nodes,
    operations,
    missingCosts: [...missingCosts].map(([itemId, number]) => ({
      itemId,
      number,
    })),
    missingRates: [...missingRates].map(([operationId, name]) => ({
      operationId,
      name,
    })),
    truncated,
  };
}

/** Rates for an operation: its work center, the process average, the default. */
export function resolveOperationRates(
  operation: Pick<RollupOperation, "workCenterId" | "processId">,
  tables: {
    byWorkCenter: ReadonlyMap<
      string,
      Partial<Record<"labour" | "machine" | "overhead", number>>
    >;
    processWorkCenters: ReadonlyMap<string, readonly string[]>;
    defaults: Partial<Record<"labour" | "machine" | "overhead", number>>;
  },
): RollupRates {
  const kinds = ["labour", "machine", "overhead"] as const;
  type Rates = Partial<Record<(typeof kinds)[number], number>>;
  const average: Rates = {};
  if (operation.processId) {
    const centers = tables.processWorkCenters.get(operation.processId) ?? [];
    for (const kind of kinds) {
      const values = centers
        .map((id) => tables.byWorkCenter.get(id)?.[kind])
        .filter((value): value is number => typeof value === "number");
      if (values.length > 0) {
        average[kind] = values.reduce((a, b) => a + b, 0) / values.length;
      }
    }
  }
  // Most specific first; `source` names the first one that gave a rate.
  const levels: [Exclude<RollupRates["source"], "none">, Rates][] = [
    [
      "work_center",
      (operation.workCenterId &&
        tables.byWorkCenter.get(operation.workCenterId)) ||
        {},
    ],
    ["process_average", average],
    ["default", tables.defaults],
  ];
  const rates: RollupRates = {
    labour: null,
    machine: null,
    overhead: null,
    source: "none",
  };
  for (const [source, level] of levels) {
    for (const kind of kinds) {
      if (rates[kind] !== null || level[kind] === undefined) continue;
      rates[kind] = level[kind];
      if (rates.source === "none") rates.source = source;
    }
  }
  return rates;
}
