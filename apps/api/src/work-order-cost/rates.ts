import { multiplyDecimal } from "@margaya/apps";
import { and, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";
import { canConvert, exchangeRateOn } from "../costing/exchange";
import { getCostingSettings } from "../costing/settings";
import {
  costRateTable,
  processWorkCenterTable,
  workCenterTable,
  workOrderCostTable,
  workOrderEstimateTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { companyCurrency } from "../item-cost/service";
import { resolveOperationRates } from "../item-method/rollup-math";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { hourlyRate } from "./amounts";

// The currency of an order's costs, and the hourly rates that price its time.
//
// Item costs are kept in the company's currency, so an order's costs are too.
// Rates are kept in the Costing app's currency. When the two differ, a rate
// is converted with the workspace's exchange rate of the entry's own day
// (costing/exchange.ts), and the cost row keeps the exchange rate it used.
// Without any exchange rate for the pair, time is not priced at all and the
// order's cost page says why; two currencies are never added.

/**
 * The currency an order's costs are in: the one it started with, so a company
 * that changes its currency later never mixes two in one order.
 */
export async function orderCurrency(
  executor: Executor,
  order: { id: string; workspaceId: string },
): Promise<string> {
  const [row] = await executor
    .select({ currency: workOrderCostTable.currency })
    .from(workOrderCostTable)
    .where(eq(workOrderCostTable.workOrderId, order.id))
    .limit(1);
  if (row) return row.currency;
  const [estimate] = await executor
    .select({ currency: workOrderEstimateTable.currency })
    .from(workOrderEstimateTable)
    .where(eq(workOrderEstimateTable.workOrderId, order.id))
    .limit(1);
  return estimate?.currency ?? companyCurrency(executor, order.workspaceId);
}

export type TimePricing = "on" | "costing_off" | "other_currency";

/**
 * Whether the workspace's rates can price time in `currency`: in their own
 * currency, or through an exchange rate (some day's; a day before the first
 * one prices nothing, like a day with no rate).
 */
export async function timePricing(
  executor: Executor,
  workspaceId: string,
  currency: string,
): Promise<TimePricing> {
  const settings = await getCostingSettings(workspaceId, executor);
  if (
    settings.currency !== currency &&
    !(await canConvert(executor, {
      workspaceId,
      from: settings.currency,
      to: currency,
    }))
  ) {
    return "other_currency";
  }
  return (await isWorkspaceAppEnabled(workspaceId, "costing"))
    ? "on"
    : "costing_off";
}

const KINDS = ["labour", "machine", "overhead"] as const;
type Kind = (typeof KINDS)[number];

/**
 * Per hour, in major units of the order's currency; null: no rate that day.
 * `exchangeRate`: what one unit of the rates' currency was worth in the
 * order's that day, when the two differ; null when they don't.
 */
export type HourlyRates = Record<Kind, string | null> & {
  exchangeRate?: string | null;
};

export const NO_RATES: HourlyRates = {
  labour: null,
  machine: null,
  overhead: null,
};

/** Scale of a converted hourly rate, as the ledger's unit cost stores it. */
const CONVERTED_RATE_SCALE = 6;

type RateTables = Parameters<typeof resolveOperationRates>[1];
type Work = { workCenterId: string | null; processId: string | null };

/** The rates in force on `date`, by work center and the workspace default. */
async function loadRateTables(
  executor: Executor,
  workspaceId: string,
  date: string,
): Promise<RateTables> {
  const rows = await executor
    .select({
      kind: costRateTable.kind,
      subjectType: costRateTable.subjectType,
      subjectId: costRateTable.subjectId,
      rateMinor: costRateTable.rateMinor,
    })
    .from(costRateTable)
    .where(
      and(
        eq(costRateTable.workspaceId, workspaceId),
        inArray(costRateTable.kind, [...KINDS]),
        inArray(costRateTable.subjectType, ["work_center", "default"]),
        lte(costRateTable.validFrom, date),
        or(isNull(costRateTable.validTo), gte(costRateTable.validTo, date)),
      ),
    )
    // The latest start wins when several are in force.
    .orderBy(costRateTable.validFrom);
  const byWorkCenter = new Map<string, Partial<Record<Kind, number>>>();
  const defaults: Partial<Record<Kind, number>> = {};
  for (const row of rows) {
    const kind = row.kind as Kind;
    if (row.subjectType === "default") {
      defaults[kind] = row.rateMinor;
    } else {
      const own = byWorkCenter.get(row.subjectId) ?? {};
      own[kind] = row.rateMinor;
      byWorkCenter.set(row.subjectId, own);
    }
  }
  const links = await executor
    .select({
      processId: processWorkCenterTable.processId,
      workCenterId: processWorkCenterTable.workCenterId,
    })
    .from(processWorkCenterTable)
    .innerJoin(
      workCenterTable,
      eq(workCenterTable.id, processWorkCenterTable.workCenterId),
    )
    .where(
      and(
        eq(workCenterTable.workspaceId, workspaceId),
        eq(workCenterTable.active, true),
      ),
    );
  const processWorkCenters = new Map<string, string[]>();
  for (const link of links) {
    const centers = processWorkCenters.get(link.processId) ?? [];
    centers.push(link.workCenterId);
    processWorkCenters.set(link.processId, centers);
  }
  return { byWorkCenter, processWorkCenters, defaults };
}

/**
 * The hourly rates for work on a day: its work center's, else the average of
 * the work centers that run its process, else the workspace default. The same
 * choice as an item's planned cost. Each day's rates are read once.
 */
export function rateReader(
  executor: Executor,
  workspaceId: string,
  currency: string,
) {
  const days = new Map<string, RateTables>();
  const exchange = new Map<string, string | null>();
  let ratesCurrency: string | null = null;
  return async (date: string, work: Work): Promise<HourlyRates> => {
    ratesCurrency ??= (await getCostingSettings(workspaceId, executor))
      .currency;
    const tables =
      days.get(date) ?? (await loadRateTables(executor, workspaceId, date));
    days.set(date, tables);
    const found = resolveOperationRates(work, tables);
    if (ratesCurrency === currency) {
      const major = (rate: number | null) =>
        rate === null ? null : hourlyRate(rate, currency);
      return {
        labour: major(found.labour),
        machine: major(found.machine),
        overhead: major(found.overhead),
        exchangeRate: null,
      };
    }
    if (!exchange.has(date)) {
      exchange.set(
        date,
        await exchangeRateOn(executor, {
          workspaceId,
          from: ratesCurrency,
          to: currency,
          date,
        }),
      );
    }
    const factor = exchange.get(date) ?? null;
    // No exchange rate that day: priced like a day with no rate.
    if (factor === null) return { ...NO_RATES, exchangeRate: null };
    const from = ratesCurrency;
    const converted = (rate: number | null) =>
      rate === null
        ? null
        : multiplyDecimal(hourlyRate(rate, from), factor, CONVERTED_RATE_SCALE);
    return {
      labour: converted(found.labour),
      machine: converted(found.machine),
      overhead: converted(found.overhead),
      exchangeRate: factor,
    };
  };
}
