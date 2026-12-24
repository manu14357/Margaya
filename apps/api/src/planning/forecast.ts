import { addDecimal, compareDecimal, isDecimalString } from "@margaya/apps";
import {
  and,
  asc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  demandForecastTable,
  itemTable,
  salesOrderLineTable,
  salesOrderTable,
  siteTable,
  unitTable,
} from "../database/schema";
import { readCsvTable } from "../external-import/csv-table";
import { linePromised } from "../sales-order/queries";
import { escapeLikePattern } from "../search/like-pattern";
import { assertQuantityFitsUnit } from "../unit/service";
import { workspaceToday } from "../utils/timezone";
import { addDays, isDay, isoWeek, mondayOf } from "./dates";
import { publishPlanningChange } from "./platform";
import { defaultPlanningSite } from "./sites";
import { MAX_FORECAST_ROWS, MAX_GRID_WEEKS, MAX_ROWS } from "./types";

// Expected demand: a weekly grid per item and site that people type or
// import. Sales orders promised in the same week use it up ("consumed"):
// only what is left counts as demand. Zero is never stored.

export type ForecastQuery = {
  siteId?: string;
  /** Any day of the first week; this week by default. */
  from?: string;
  weeks?: number;
  q?: string;
};

const n = (value: string | number) => addDecimal(String(value), "0");

/** Sales ordered per item, site and week (cancelled and drafts left out). */
export async function soldByWeek(
  workspaceId: string,
  input: { from: string; to: string; itemIds?: readonly string[] },
  defaultSiteId: string | null,
): Promise<Map<string, string>> {
  const week = sql<string>`date_trunc('week', ${linePromised})::date::text`;
  const rows = await db
    .select({
      itemId: salesOrderLineTable.itemId,
      siteId: salesOrderTable.siteId,
      week,
      quantity: sql<string>`sum(${salesOrderLineTable.quantity})::text`,
    })
    .from(salesOrderLineTable)
    .innerJoin(
      salesOrderTable,
      eq(salesOrderTable.id, salesOrderLineTable.orderId),
    )
    .where(
      and(
        eq(salesOrderTable.workspaceId, workspaceId),
        inArray(salesOrderTable.status, [
          "in_approval",
          "open",
          "partly_shipped",
          "shipped",
          "closed",
        ]),
        ne(salesOrderLineTable.kind, "charge"),
        sql`${salesOrderLineTable.itemId} is not null`,
        sql`${linePromised} between ${input.from}::date and ${input.to}::date`,
        input.itemIds && input.itemIds.length > 0
          ? inArray(salesOrderLineTable.itemId, [...input.itemIds])
          : undefined,
      ),
    )
    .groupBy(salesOrderLineTable.itemId, salesOrderTable.siteId, week);
  const sold = new Map<string, string>();
  for (const row of rows) {
    const siteId = row.siteId ?? defaultSiteId;
    if (!row.itemId || !siteId) continue;
    const key = `${row.itemId}|${siteId}|${row.week}`;
    sold.set(key, addDecimal(sold.get(key) ?? "0", row.quantity));
  }
  return sold;
}

export async function readForecast(workspaceId: string, query: ForecastQuery) {
  const today = await workspaceToday(workspaceId);
  const first = mondayOf(query.from && isDay(query.from) ? query.from : today);
  const count = Math.min(Math.max(query.weeks ?? 12, 1), MAX_GRID_WEEKS);
  const last = addDays(first, count * 7 - 1);
  const q = query.q?.trim();
  const rows = await db
    .select({
      itemId: demandForecastTable.itemId,
      siteId: demandForecastTable.siteId,
      week: demandForecastTable.week,
      quantity: demandForecastTable.quantity,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
      unit: unitTable.code,
      siteName: siteTable.name,
    })
    .from(demandForecastTable)
    .innerJoin(itemTable, eq(itemTable.id, demandForecastTable.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .innerJoin(siteTable, eq(siteTable.id, demandForecastTable.siteId))
    .where(
      and(
        eq(demandForecastTable.workspaceId, workspaceId),
        gte(demandForecastTable.week, first),
        lte(demandForecastTable.week, last),
        query.siteId ? eq(demandForecastTable.siteId, query.siteId) : undefined,
        q
          ? or(
              ilike(itemTable.number, `%${escapeLikePattern(q)}%`),
              ilike(itemTable.name, `%${escapeLikePattern(q)}%`),
            )
          : undefined,
      ),
    )
    .orderBy(
      asc(itemTable.number),
      asc(siteTable.name),
      asc(demandForecastTable.week),
    );
  const sold = await soldByWeek(
    workspaceId,
    { from: first, to: last, itemIds: [...new Set(rows.map((r) => r.itemId))] },
    await defaultPlanningSite(db, workspaceId),
  );
  const pairs = new Map<
    string,
    {
      item: {
        id: string;
        number: string;
        revision: string;
        name: string;
        unit: string;
      };
      site: { id: string; name: string };
      values: Map<string, string>;
    }
  >();
  for (const row of rows) {
    const key = `${row.itemId}|${row.siteId}`;
    const pair = pairs.get(key) ?? {
      item: {
        id: row.itemId,
        number: row.number,
        revision: row.revision,
        name: row.name,
        unit: row.unit,
      },
      site: { id: row.siteId, name: row.siteName },
      values: new Map<string, string>(),
    };
    pair.values.set(row.week, n(row.quantity));
    pairs.set(key, pair);
  }
  const weeks = Array.from({ length: count }, (_, index) => {
    const week = addDays(first, index * 7);
    return { week, number: isoWeek(week) };
  });
  const list = [...pairs.values()];
  return {
    weeks,
    rows: list.slice(0, MAX_ROWS).map((pair) => ({
      item: pair.item,
      site: pair.site,
      cells: weeks.map(({ week }) => {
        const quantity = pair.values.get(week) ?? null;
        const ordered =
          sold.get(`${pair.item.id}|${pair.site.id}|${week}`) ?? "0";
        const consumed =
          quantity === null
            ? null
            : compareDecimal(ordered, quantity) < 0
              ? ordered
              : quantity;
        return { week, quantity, consumed };
      }),
    })),
    more: list.length > MAX_ROWS,
  };
}

/** What is typed for these weeks of one item at one site; 404 for its site. */
export async function readCells(input: {
  workspaceId: string;
  itemId: string;
  siteId: string;
  weeks: readonly string[];
}): Promise<Map<string, string>> {
  await forecastSite(input.workspaceId, input.siteId);
  if (input.weeks.length === 0) return new Map();
  const rows = await db
    .select({
      week: demandForecastTable.week,
      quantity: demandForecastTable.quantity,
    })
    .from(demandForecastTable)
    .where(
      and(
        eq(demandForecastTable.workspaceId, input.workspaceId),
        eq(demandForecastTable.itemId, input.itemId),
        eq(demandForecastTable.siteId, input.siteId),
        inArray(demandForecastTable.week, [...input.weeks]),
      ),
    );
  return new Map(rows.map((row) => [row.week, n(row.quantity)]));
}

async function forecastItem(workspaceId: string, itemId: string) {
  const [item] = await db
    .select({
      id: itemTable.id,
      kind: itemTable.kind,
      unitCode: unitTable.code,
      unitDecimals: unitTable.decimals,
    })
    .from(itemTable)
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(
      and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!item || item.kind === "service") {
    throw new HTTPException(404, { message: "Item not found" });
  }
  return item;
}

async function forecastSite(workspaceId: string, siteId: string) {
  const [site] = await db
    .select({ id: siteTable.id })
    .from(siteTable)
    .where(
      and(
        eq(siteTable.id, siteId),
        eq(siteTable.workspaceId, workspaceId),
        isNull(siteTable.archivedAt),
      ),
    )
    .limit(1);
  if (!site) throw new HTTPException(404, { message: "Site not found" });
}

export type ForecastCell = { week: string; quantity: string };

/** Writes weeks of one item at one site; 0 removes a week. */
export async function saveForecast(input: {
  workspaceId: string;
  userId: string;
  itemId: string;
  siteId: string;
  cells: readonly ForecastCell[];
}) {
  const { workspaceId, userId, itemId, siteId } = input;
  const item = await forecastItem(workspaceId, itemId);
  await forecastSite(workspaceId, siteId);
  const cells = normalizeCells(input.cells, item);
  await db.transaction(async (tx) => {
    await writeCells(tx, { workspaceId, userId, itemId, siteId, cells });
  });
  await publishPlanningChange({
    workspaceId,
    recordType: "demand_forecast",
    recordId: itemId,
  });
  return { saved: cells.length };
}

function normalizeCells(
  cells: readonly ForecastCell[],
  item: { unitCode: string; unitDecimals: number },
) {
  const byWeek = new Map<string, string>();
  for (const cell of cells) {
    if (!isDay(cell.week)) {
      throw new HTTPException(400, {
        message: `week: ${cell.week} is not a date`,
      });
    }
    if (
      !isDecimalString(cell.quantity) ||
      compareDecimal(cell.quantity, "0") < 0
    ) {
      throw new HTTPException(400, {
        message: `quantity: ${cell.quantity} is not a quantity`,
      });
    }
    if (compareDecimal(cell.quantity, "0") > 0) {
      assertQuantityFitsUnit(cell.quantity, {
        code: item.unitCode,
        decimals: item.unitDecimals,
      });
    }
    byWeek.set(mondayOf(cell.week), n(cell.quantity));
  }
  return [...byWeek].map(([week, quantity]) => ({ week, quantity }));
}

async function writeCells(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  input: {
    workspaceId: string;
    userId: string;
    itemId: string;
    siteId: string;
    cells: readonly ForecastCell[];
  },
) {
  const { workspaceId, userId, itemId, siteId, cells } = input;
  const zero = cells.filter((cell) => compareDecimal(cell.quantity, "0") === 0);
  const set = cells.filter((cell) => compareDecimal(cell.quantity, "0") > 0);
  if (zero.length > 0) {
    await tx.delete(demandForecastTable).where(
      and(
        eq(demandForecastTable.itemId, itemId),
        eq(demandForecastTable.siteId, siteId),
        inArray(
          demandForecastTable.week,
          zero.map((cell) => cell.week),
        ),
      ),
    );
  }
  if (set.length > 0) {
    await tx
      .insert(demandForecastTable)
      .values(
        set.map((cell) => ({
          itemId,
          siteId,
          week: cell.week,
          workspaceId,
          quantity: cell.quantity,
          updatedBy: userId,
        })),
      )
      .onConflictDoUpdate({
        target: [
          demandForecastTable.itemId,
          demandForecastTable.siteId,
          demandForecastTable.week,
        ],
        set: { quantity: sql`excluded.quantity`, updatedBy: userId },
      });
  }
}

/** Removes every week of one item at one site from this week on. */
export async function clearForecast(input: {
  workspaceId: string;
  itemId: string;
  siteId: string;
}) {
  const today = await workspaceToday(input.workspaceId);
  await db
    .delete(demandForecastTable)
    .where(
      and(
        eq(demandForecastTable.workspaceId, input.workspaceId),
        eq(demandForecastTable.itemId, input.itemId),
        eq(demandForecastTable.siteId, input.siteId),
        gte(demandForecastTable.week, mondayOf(today)),
      ),
    );
  await publishPlanningChange({
    workspaceId: input.workspaceId,
    recordType: "demand_forecast",
    recordId: input.itemId,
  });
}

// --- CSV import -------------------------------------------------------------

export type ImportProblem = {
  line: number;
  code: "item_unknown" | "site_unknown" | "week_invalid" | "quantity_invalid";
  value: string;
};

const ISO_WEEK = /^(\d{4})-?W(\d{1,2})$/i;

/** A week as YYYY-MM-DD (any day of it) or YYYY-Www. */
export function parseWeek(value: string): string | null {
  const text = value.trim();
  const iso = ISO_WEEK.exec(text);
  if (iso) {
    const year = Number(iso[1]);
    const week = Number(iso[2]);
    if (week < 1 || week > 53) return null;
    // Week 1 holds 4 January.
    const monday = addDays(mondayOf(`${year}-01-04`), (week - 1) * 7);
    return isoWeek(monday) === week ? monday : null;
  }
  return isDay(text) ? mondayOf(text) : null;
}

/**
 * A decimal comma becomes a point. Null for a comma and exactly three
 * digits: "1,000" is a thousand to some and one to others, so nobody's
 * thousand is quietly read as one.
 */
export const parseImportQuantity = (text: string): string | null =>
  /,\d{3}$/.test(text) ? null : text.replace(",", ".");

/**
 * Reads `item, site, week, quantity` rows (site may be left out: the
 * default site). Nothing is saved while any row is wrong; each wrong row is
 * named by its line.
 */
export async function importForecast(input: {
  workspaceId: string;
  userId: string;
  csv: string;
}) {
  const { workspaceId, userId } = input;
  const read = readCsvTable(input.csv, ["item", "week", "quantity"]);
  if (!read.ok) {
    throw new HTTPException(400, {
      message:
        read.error === "wrongFormat"
          ? "The file needs the columns item, week and quantity"
          : "The file is empty or not a CSV file",
    });
  }
  const { columns, rows } = read.table;
  if (rows.length > MAX_FORECAST_ROWS) {
    throw new HTTPException(400, {
      message: `A file holds at most ${MAX_FORECAST_ROWS} rows`,
    });
  }
  const numbers = [
    ...new Set(rows.map((row) => columns.one(row.cells, "item").toLowerCase())),
  ];
  const items = await db
    .select({
      id: itemTable.id,
      number: itemTable.number,
      kind: itemTable.kind,
      unitCode: unitTable.code,
      unitDecimals: unitTable.decimals,
    })
    .from(itemTable)
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(
      and(
        eq(itemTable.workspaceId, workspaceId),
        eq(itemTable.isCurrentRevision, true),
        ne(itemTable.kind, "service"),
        inArray(sql`lower(${itemTable.number})`, numbers),
      ),
    );
  const itemOf = new Map(
    items.map((item) => [item.number.toLowerCase(), item]),
  );
  const sites = await db
    .select({ id: siteTable.id, code: siteTable.code, name: siteTable.name })
    .from(siteTable)
    .where(
      and(eq(siteTable.workspaceId, workspaceId), isNull(siteTable.archivedAt)),
    );
  const siteOf = new Map<string, string>();
  for (const site of sites) {
    siteOf.set(site.name.toLowerCase(), site.id);
    siteOf.set(site.code.toLowerCase(), site.id);
  }
  const fallbackSite = await defaultPlanningSite(db, workspaceId);
  const problems: ImportProblem[] = [];
  const cells = new Map<
    string,
    { itemId: string; siteId: string; week: string; quantity: string }
  >();
  for (const row of rows) {
    const itemText = columns.one(row.cells, "item");
    const siteText = columns.one(row.cells, "site");
    const weekText = columns.one(row.cells, "week");
    const typed = columns.one(row.cells, "quantity").trim();
    const quantityText = parseImportQuantity(typed);
    const item = itemOf.get(itemText.toLowerCase());
    const siteId = siteText ? siteOf.get(siteText.toLowerCase()) : fallbackSite;
    const week = parseWeek(weekText);
    if (!item)
      problems.push({ line: row.line, code: "item_unknown", value: itemText });
    if (!siteId)
      problems.push({ line: row.line, code: "site_unknown", value: siteText });
    if (!week)
      problems.push({ line: row.line, code: "week_invalid", value: weekText });
    let quantity: string | null = null;
    if (
      quantityText !== null &&
      isDecimalString(quantityText) &&
      compareDecimal(quantityText, "0") >= 0
    ) {
      try {
        if (item && compareDecimal(quantityText, "0") > 0) {
          assertQuantityFitsUnit(quantityText, {
            code: item.unitCode,
            decimals: item.unitDecimals,
          });
        }
        quantity = n(quantityText);
      } catch {
        quantity = null;
      }
    }
    if (quantity === null) {
      problems.push({
        line: row.line,
        code: "quantity_invalid",
        value: typed,
      });
    }
    if (item && siteId && week && quantity !== null) {
      cells.set(`${item.id}|${siteId}|${week}`, {
        itemId: item.id,
        siteId,
        week,
        quantity,
      });
    }
  }
  if (problems.length > 0)
    return { imported: 0, problems: problems.slice(0, 100) };
  const byPair = new Map<string, ForecastCell[]>();
  for (const cell of cells.values()) {
    const key = `${cell.itemId}|${cell.siteId}`;
    byPair.set(key, [...(byPair.get(key) ?? []), cell]);
  }
  await db.transaction(async (tx) => {
    for (const [key, list] of byPair) {
      const [itemId = "", siteId = ""] = key.split("|");
      await writeCells(tx, {
        workspaceId,
        userId,
        itemId,
        siteId,
        cells: list,
      });
    }
  });
  await publishPlanningChange({ workspaceId, recordType: "demand_forecast" });
  return { imported: cells.size, problems: [] };
}
