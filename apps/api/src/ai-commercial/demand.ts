import { addDecimal } from "@margaya/apps";
import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { itemTable } from "../database/schema";
import { loadStockItems, stockItemLabel } from "../inventory/catalog";
import {
  addDays,
  daysBetween,
  isDay,
  isoWeek,
  mondayOf,
} from "../planning/dates";
import { readCells, soldByWeek } from "../planning/forecast";
import { defaultPlanningSite } from "../planning/sites";
import { MAX_GRID_WEEKS } from "../planning/types";
import { workspaceToday } from "../utils/timezone";
import { type Facts, label } from "./ask";
import {
  type ForecastMethod,
  MIN_HISTORY_WEEKS,
  MIN_WEEKS_WITH_DEMAND,
  suggestDemand,
} from "./forecast-math";

// A suggestion for the expected demand grid, from the sales orders promised
// in past weeks. It only answers: the grid is filled through Planning's own
// save when a person takes it.

/** Three years: enough for last year's season, tested on a whole year. */
const MAX_HISTORY_WEEKS = 156;
/** Past weeks shown next to the suggestion. */
const SHOWN_HISTORY = 26;

export async function demandSuggestion(
  workspaceId: string,
  input: { itemId: string; siteId: string; from?: string; weeks: number },
) {
  const [today, items, defaultSite] = await Promise.all([
    workspaceToday(workspaceId),
    loadStockItems(db, workspaceId, [input.itemId]),
    defaultPlanningSite(db, workspaceId),
  ]);
  const item = items.get(input.itemId);
  if (!item || item.kind === "service") {
    throw new HTTPException(404, { message: "Item not found" });
  }
  const thisWeek = mondayOf(today);
  const asked =
    input.from && isDay(input.from) ? mondayOf(input.from) : thisWeek;
  // Weeks already over have their sales; only this week on is suggested.
  const first = asked < thisWeek ? thisWeek : asked;
  const end = addDays(asked, Math.min(input.weeks, MAX_GRID_WEEKS) * 7);
  const weeks: string[] = [];
  for (let week = first; week < end; week = addDays(week, 7)) weeks.push(week);

  const start = addDays(thisWeek, -MAX_HISTORY_WEEKS * 7);
  // Every revision of an item was sold under the same number.
  const revisions = (
    await db
      .select({ id: itemTable.id })
      .from(itemTable)
      .where(
        and(
          eq(itemTable.workspaceId, workspaceId),
          eq(itemTable.number, item.number),
        ),
      )
  ).map(({ id }) => id);
  const [sold, current] = await Promise.all([
    soldByWeek(
      workspaceId,
      { from: start, to: addDays(thisWeek, -1), itemIds: revisions },
      defaultSite,
    ),
    readCells({ workspaceId, itemId: item.id, siteId: input.siteId, weeks }),
  ]);
  const past = Array.from({ length: MAX_HISTORY_WEEKS }, (_, index) => {
    const week = addDays(start, index * 7);
    const quantity = revisions.reduce(
      (sum, id) =>
        addDecimal(sum, sold.get(`${id}|${input.siteId}|${week}`) ?? "0"),
      "0",
    );
    return { week, number: isoWeek(week), quantity };
  });
  const suggestion = suggestDemand({
    history: past.map(({ quantity }) => Number(quantity)),
    weeks: weeks.length,
    skip: weeks[0] ? daysBetween(thisWeek, weeks[0]) / 7 : 0,
    decimals: item.unitDecimals,
  });
  const base = {
    item: {
      id: item.id,
      number: stockItemLabel(item),
      name: item.name,
      unit: item.unitCode,
    },
    siteId: input.siteId,
    historyWeeks: suggestion.historyWeeks,
    weeksWithDemand: suggestion.weeksWithDemand,
    neededWeeks: MIN_HISTORY_WEEKS,
    neededWeeksWithDemand: MIN_WEEKS_WITH_DEMAND,
    history: past.slice(-Math.min(SHOWN_HISTORY, suggestion.historyWeeks || 1)),
  };
  if (!suggestion.ok) {
    return { ...base, suggestion: null };
  }
  return {
    ...base,
    suggestion: {
      method: suggestion.method,
      parameter: suggestion.parameter,
      error: String(suggestion.error),
      average: String(suggestion.average),
      testedWeeks: suggestion.testedWeeks,
      methods: suggestion.methods.map((one) => ({
        ...one,
        error: String(one.error),
      })),
      weeks: weeks.map((week, index) => ({
        week,
        number: isoWeek(week),
        quantity: String(suggestion.values[index] ?? 0),
        current: current.get(week) ?? null,
      })),
    },
  };
}

export type DemandAnswer = Awaited<ReturnType<typeof demandSuggestion>>;

export function methodText(method: ForecastMethod, parameter: number | null) {
  switch (method) {
    case "moving_average":
      return `the average of the last ${parameter} weeks`;
    case "exponential_smoothing":
      return `an average in which recent weeks count more (smoothing factor ${parameter})`;
    case "seasonal_naive":
      return "the same week of last year";
  }
}

export function demandLines(answer: DemandAnswer): string[] {
  const { item, suggestion } = answer;
  const unit = item.unit;
  return [
    `Item: ${item.number}, ${item.name}`,
    `Weeks since the first sale: ${answer.historyWeeks}, of which ${answer.weeksWithDemand} with sales`,
    ...(suggestion
      ? [
          `Way used: ${methodText(suggestion.method, suggestion.parameter)}`,
          `Tested on the last ${suggestion.testedWeeks} weeks: off by ${suggestion.error} ${unit} a week on average, while ${suggestion.average} ${unit} a week were sold on average`,
          ...suggestion.methods
            .slice(1)
            .map(
              (one) =>
                `Also tried: ${methodText(one.method, one.parameter)}, off by ${one.error} ${unit} a week`,
            ),
          "Suggested:",
          ...suggestion.weeks.map(
            (week) => `Week ${week.number}: ${week.quantity} ${unit}`,
          ),
        ]
      : [
          `No suggestion: it needs ${answer.neededWeeks} weeks of history with sales in at least ${answer.neededWeeksWithDemand} of them.`,
        ]),
    "Sold in the last weeks:",
    ...answer.history
      .slice(-13)
      .flatMap((week) =>
        label(`Week ${week.number}`, `${week.quantity} ${unit}`),
      ),
  ];
}

export const demandFacts = (answer: DemandAnswer): Facts => ({
  lines: demandLines(answer),
});
