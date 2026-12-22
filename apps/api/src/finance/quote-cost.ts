import {
  addDecimal,
  compareDecimal,
  isDecimalString,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  type ConfigurationRow,
  configurationsOf,
} from "../configurator/configure";
import { exchangeRateOn } from "../costing/exchange";
import { currencyDecimals } from "../costing/money";
import { getCostingSettings } from "../costing/settings";
import {
  processTable,
  salesQuoteBreakTable,
  salesQuoteTable,
  supplierProcessTable,
} from "../database/schema";
import { defaultMethodOf } from "../item-method/explode";
import { loadRates, loadTree } from "../item-method/rollup";
import {
  computeRollup,
  type RollupMethod,
  type RollupOperation,
  type RollupRates,
  resolveOperationRates,
} from "../item-method/rollup-math";
import {
  announceQuote,
  assertQuoteAllows,
  onQuote,
  type QuoteCall,
  quoteHistory,
} from "../sales-quote/core";
import type { Transaction } from "../utils/posting";
import { itemCostsIn } from "../work-order-cost/estimate";
import {
  COST_PARTS,
  type CostParts,
  MARKUP_PRICE,
  minorToMajor,
  operationFactor,
  outsidePerUnit,
  quotePrice,
} from "./pricing-math";

// The cost of a quote line at each of its quantities, from the item's
// default method: material, the operations (people, machines, overhead)
// and outside work. Setup is charged once per quantity: the quantity is the
// lot. It reads the Costing app's rates and item costs in the costing
// currency and converts at today's exchange rate. A markup turns the cost
// into the price: one on the whole cost, or one each on material, operations
// (people, machines and overhead) and outside work. Nothing here leaves
// through events: the history says the cost was rolled up, never what it
// came to.
//
// A configured line costs its configuration: the materials and the steps its
// answers left in, with their quantities and minutes, not every option of
// the method.

const ZERO_RATES: RollupRates = {
  labour: 0,
  machine: 0,
  overhead: 0,
  source: "none",
};
const MAX_MARKUP = "9999.999";

export type QuoteCostResult = {
  /** Quantities whose cost was written. */
  updated: number;
  /** Item numbers with no cost to roll up from. */
  missingCosts: string[];
  /** Operations with time and no rate. */
  missingRates: string[];
};

function checkedMarkup(value: string, field = "markupPercent"): string {
  if (!isDecimalString(value) || value.startsWith("-")) {
    throw new HTTPException(400, {
      message: `${field}: zero or more, as a decimal number`,
    });
  }
  const rounded = roundDecimal(value, 3);
  if (compareDecimal(rounded, MAX_MARKUP) > 0) {
    throw new HTTPException(400, {
      message: `${field}: at most ${MAX_MARKUP}`,
    });
  }
  return rounded;
}

const evenly = (percent: string): CostParts => ({
  material: percent,
  operations: percent,
  outside: percent,
});

/** The markups a call asks for, one per part; null: keep the prices. */
export function requestedMarkups(call: {
  markupPercent?: string | null;
  markups?: CostParts | null;
}): CostParts | null {
  const one = call.markupPercent ?? null;
  const parts = call.markups ?? null;
  if (one !== null && parts !== null) {
    throw new HTTPException(400, {
      message: "Give markupPercent or markups, not both",
    });
  }
  if (one !== null) return evenly(checkedMarkup(one));
  if (parts === null) return null;
  return {
    material: checkedMarkup(parts.material, "markups.material"),
    operations: checkedMarkup(parts.operations, "markups.operations"),
    outside: checkedMarkup(parts.outside, "markups.outside"),
  };
}

/** The markups that made a quantity's price, which a new cost follows. */
function markupsOf(entry: {
  priceSource: string | null;
  markupPercent: string | null;
  markups: CostParts | null;
}): CostParts | null {
  if (entry.priceSource !== MARKUP_PRICE) return null;
  if (entry.markups) {
    return Object.fromEntries(
      COST_PARTS.map((part) => [
        part,
        roundDecimal(entry.markups?.[part] ?? "0", 3),
      ]),
    ) as CostParts;
  }
  return entry.markupPercent === null
    ? null
    : evenly(roundDecimal(entry.markupPercent, 3));
}

/** Outside work per process: the lowest supplier price, in costing minor. */
async function outsidePrices(
  tx: Transaction,
  workspaceId: string,
  processIds: readonly string[],
  costCurrency: string,
  today: string,
): Promise<Map<string, { unit: number; minimum: number }>> {
  const prices = new Map<string, { unit: number; minimum: number }>();
  if (processIds.length === 0) return prices;
  const rows = await tx
    .select({
      processId: supplierProcessTable.processId,
      unitPrice: supplierProcessTable.unitPrice,
      minimumPrice: supplierProcessTable.minimumPrice,
      currency: supplierProcessTable.currency,
    })
    .from(supplierProcessTable)
    .where(inArray(supplierProcessTable.processId, [...processIds]));
  const scale = 10 ** currencyDecimals(costCurrency);
  for (const row of rows) {
    const rate = await exchangeRateOn(tx, {
      workspaceId,
      from: row.currency,
      to: costCurrency,
      date: today,
    });
    if (rate === null) continue;
    const unit = Number(multiplyDecimal(row.unitPrice, rate, 6)) * scale;
    const minimum = Number(multiplyDecimal(row.minimumPrice, rate, 6)) * scale;
    const known = prices.get(row.processId);
    if (!known || unit < known.unit) {
      prices.set(row.processId, { unit, minimum });
    }
  }
  return prices;
}

/**
 * The method a configuration stands for: its own parts list (kits already
 * opened into their parts) and the steps its answers kept. Parts made in
 * house still cost what their own method says.
 */
export function configuredMethod(
  root: RollupMethod,
  methods: ReadonlyMap<string, RollupMethod>,
  configuration: Pick<ConfigurationRow, "materials" | "routing">,
): RollupMethod {
  const madeFrom = new Map(
    [...methods.values()].flatMap((method) =>
      method.lines.map(
        (line) => [line.componentItemId, line.componentMethodId] as const,
      ),
    ),
  );
  const steps = new Map(root.operations.map((op) => [op.id, op]));
  return {
    ...root,
    lines: configuration.materials.map((material, index) => ({
      id: `configured-${index}`,
      componentItemId: material.itemId,
      componentMethodId: madeFrom.get(material.itemId) ?? null,
      quantityPer: Number(material.quantityPer),
      scrapPercent: Number(material.scrapPercent),
    })),
    operations: configuration.routing.flatMap((step) => {
      const op = steps.get(step.methodOperationId);
      return op
        ? [
            {
              ...op,
              setupMinutes: Number(step.setupMinutes),
              runMinutes: Number(step.runMinutes),
            },
          ]
        : [];
    }),
  };
}

type BreakCost = {
  material: number;
  operations: number;
  outside: number;
};

/**
 * Rolls up the cost of a draft quote's lines (one, or every line of goods)
 * at each quantity and stores it. With a markup, each quantity's price
 * becomes cost plus the markup, or each part of the cost plus its own; a
 * quantity priced by markup before follows its new cost with the markups it
 * had.
 */
export async function rollUpQuoteCost(
  call: QuoteCall & {
    userId: string;
    lineId?: string | null;
    markupPercent?: string | null;
    markups?: CostParts | null;
  },
): Promise<QuoteCostResult> {
  const markup = requestedMarkups(call);
  const { result } = await onQuote(
    call,
    "quote_cost_rollup",
    async (state, context) => {
      const { tx } = context;
      assertQuoteAllows("edit", state);
      const { quote, today } = state;
      const lines = state.lines.filter(
        (line) =>
          line.itemId !== null &&
          !line.noQuote &&
          (!call.lineId || line.id === call.lineId),
      );
      if (call.lineId && lines.length === 0) {
        throw new HTTPException(404, { message: "Quote line not found" });
      }
      const { currency: costCurrency } = await getCostingSettings(
        quote.workspaceId,
        tx,
      );
      const rate = await exchangeRateOn(tx, {
        workspaceId: quote.workspaceId,
        from: costCurrency,
        to: quote.currency,
        date: today,
      });
      if (rate === null) {
        throw new HTTPException(422, {
          message: `No exchange rate from ${costCurrency} to ${quote.currency} on ${today}. Add one in Costing.`,
        });
      }
      const decimals = currencyDecimals(costCurrency);
      const scale = 10 ** decimals;
      const rateTables = await loadRates(quote.workspaceId, today, tx);
      const configurations = await configurationsOf(
        tx,
        "sales_quote_line",
        lines.map((line) => line.id),
      );
      const missingCosts = new Set<string>();
      const missingRates = new Set<string>();
      let updated = 0;

      for (const line of lines) {
        const itemId = line.itemId as string;
        const saved = configurations.get(line.id);
        // Not the answers of an item the line was changed from.
        const configuration = saved?.itemId === itemId ? saved : undefined;
        const method = configuration
          ? configuration.methodId && { id: configuration.methodId }
          : await defaultMethodOf(itemId, tx);
        let costOf: (quantity: number) => BreakCost | null;
        if (method) {
          const { methods, items } = await loadTree(method.id, null, tx);
          const root = methods.get(method.id);
          if (configuration && root) {
            methods.set(
              root.id,
              configuredMethod(root, methods, configuration),
            );
          }
          const operations = [...methods.values()].flatMap(
            (entry) => entry.operations,
          );
          const processIds = [
            ...new Set(operations.flatMap((op) => op.processId ?? [])),
          ];
          const outsideIds = new Set(
            processIds.length === 0
              ? []
              : (
                  await tx
                    .select({ id: processTable.id, type: processTable.type })
                    .from(processTable)
                    .where(inArray(processTable.id, processIds))
                ).flatMap((row) => (row.type === "outside" ? [row.id] : [])),
          );
          const outside = await outsidePrices(
            tx,
            quote.workspaceId,
            [...outsideIds],
            costCurrency,
            today,
          );
          const processOf = new Map(
            operations.map((op) => [op.id, op.processId]),
          );
          const isOutside = (op: Pick<RollupOperation, "processId">) =>
            op.processId !== null && outsideIds.has(op.processId);
          const componentIds = [...items.keys()].filter((id) => id !== itemId);
          const known = await itemCostsIn(
            tx,
            quote.workspaceId,
            componentIds,
            costCurrency,
          );
          const assumedCosts = new Map(
            [...known].map(([id, cost]) => [id, Number(cost) * scale]),
          );
          costOf = (quantity) => {
            const rolled = computeRollup({
              rootItemId: itemId,
              rootMethodId: method.id,
              lotSize: quantity,
              methods,
              items,
              ratesFor: (op) =>
                isOutside(op)
                  ? ZERO_RATES
                  : resolveOperationRates(op, rateTables),
              assumedCosts,
            });
            for (const missing of rolled.missingCosts) {
              missingCosts.add(missing.number);
            }
            for (const missing of rolled.missingRates) {
              missingRates.add(missing.name);
            }
            let outsideMinor = 0;
            for (const op of rolled.operations) {
              const processId = processOf.get(op.operationId) ?? null;
              if (!processId || !outsideIds.has(processId)) continue;
              const price = outside.get(processId);
              if (!price) {
                missingRates.add(op.name);
                continue;
              }
              outsideMinor +=
                outsidePerUnit(price.unit, price.minimum, op.lot) *
                operationFactor(op.key, rolled.nodes);
            }
            const { material, labour, machine, overhead } = rolled.perUnit;
            return {
              material,
              operations: labour + machine + overhead,
              outside: outsideMinor,
            };
          };
        } else if (configuration && configuration.methodVersion !== null) {
          // Its method was deleted: nobody can say what these answers cost,
          // and the item's own method would count every option.
          costOf = () => null;
        } else {
          // Bought or stocked: its own cost is the material.
          const own = (
            await itemCostsIn(tx, quote.workspaceId, [itemId], costCurrency)
          ).get(itemId);
          costOf = () =>
            own === undefined
              ? null
              : { material: Number(own) * scale, operations: 0, outside: 0 };
        }

        for (const entry of line.breaks) {
          const cost = costOf(Number(entry.quantity));
          if (!cost) {
            missingCosts.add(line.description);
            continue;
          }
          const inQuote = (minor: number) =>
            roundDecimal(
              multiplyDecimal(minorToMajor(minor, decimals), rate, 12),
            );
          const breakdown = {
            material: inQuote(cost.material),
            operations: inQuote(cost.operations),
            outside: inQuote(cost.outside),
          };
          const unitCost = roundDecimal(
            addDecimal(
              addDecimal(breakdown.material, breakdown.operations, 12),
              breakdown.outside,
              12,
            ),
          );
          const follows = markup ?? markupsOf(entry);
          await tx
            .update(salesQuoteBreakTable)
            .set({
              unitCost,
              costBreakdown: breakdown,
              ...(follows !== null
                ? {
                    ...quotePrice(unitCost, breakdown, follows),
                    priceSource: MARKUP_PRICE,
                    pricingRuleId: null,
                    priceTrace: null,
                  }
                : {}),
            })
            .where(eq(salesQuoteBreakTable.id, entry.id));
          updated += 1;
        }
      }
      await tx
        .update(salesQuoteTable)
        .set({ updatedBy: call.userId, updatedAt: new Date() })
        .where(eq(salesQuoteTable.id, quote.id));
      await quoteHistory(tx, quote, "cost_rolled_up", call.userId, {
        quantities: updated,
        markup: markup !== null,
      });
      announceQuote(context, quote);
      return {
        updated,
        missingCosts: [...missingCosts].sort(),
        missingRates: [...missingRates].sort(),
      };
    },
  );
  return result;
}
