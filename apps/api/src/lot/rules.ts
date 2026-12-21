import { eq, inArray } from "drizzle-orm";
import {
  type ExpiredPolicy,
  itemLotSettingsTable,
  type LotPropertyType,
  type LotPropertyValues,
  lotPropertyTable,
  lotSettingsTable,
  type ShelfLifeMode,
  siteTable,
} from "../database/schema";
import type { Executor, StockItem } from "../inventory/catalog";
import { stockItemLabel } from "../inventory/catalog";
import type { PostingProblem } from "../utils/posting/preflight";
import {
  getWorkspaceTimezone,
  resolveTimezone,
  todayInTimezone,
} from "../utils/timezone";

// What decides about a lot: the workspace's settings, the item's own ones,
// its properties, and which day it is where the stock is. Reads and pure
// checks only; nothing here writes.

export type LotSettings = {
  expiredPolicy: ExpiredPolicy;
  nearExpiryDays: number;
  recallProjectId: string | null;
};

/** The workspace's settings, or the defaults before anyone saved. */
export async function loadLotSettings(
  executor: Executor,
  workspaceId: string,
): Promise<LotSettings> {
  const [row] = await executor
    .select()
    .from(lotSettingsTable)
    .where(eq(lotSettingsTable.workspaceId, workspaceId))
    .limit(1);
  return {
    expiredPolicy: row?.expiredPolicy ?? "block",
    nearExpiryDays: row?.nearExpiryDays ?? 30,
    recallProjectId: row?.recallProjectId ?? null,
  };
}

export type ItemLotRules = {
  shelfLifeMode: ShelfLifeMode;
  shelfLifeDays: number | null;
  /** The item's own, else the workspace's. */
  expiredPolicy: ExpiredPolicy;
  nearExpiryDays: number;
  ownNumbers: boolean;
  /** Made lots never outlive the lots that went into them. */
  expiryFromComponents: boolean;
};

/** The rules of each item, with the workspace's where it has none. */
export async function loadItemLotRules(
  executor: Executor,
  workspaceId: string,
  itemIds: Iterable<string>,
): Promise<Map<string, ItemLotRules>> {
  const ids = [...new Set(itemIds)];
  if (ids.length === 0) return new Map();
  const settings = await loadLotSettings(executor, workspaceId);
  const rows = await executor
    .select()
    .from(itemLotSettingsTable)
    .where(inArray(itemLotSettingsTable.itemId, ids));
  const own = new Map(rows.map((row) => [row.itemId, row]));
  return new Map(
    ids.map((id) => {
      const row = own.get(id);
      return [
        id,
        {
          shelfLifeMode: row?.shelfLifeMode ?? "none",
          shelfLifeDays: row?.shelfLifeDays ?? null,
          expiredPolicy: row?.expiredPolicy ?? settings.expiredPolicy,
          nearExpiryDays: row?.nearExpiryDays ?? settings.nearExpiryDays,
          ownNumbers: row?.ownNumbers ?? false,
          expiryFromComponents: row?.expiryFromComponents ?? false,
        },
      ];
    }),
  );
}

export type LotProperty = {
  id: string;
  label: string;
  type: LotPropertyType;
  options: string[];
  required: boolean;
  position: number;
};

/** The properties of each item, in order. */
export async function loadLotProperties(
  executor: Executor,
  itemIds: Iterable<string>,
): Promise<Map<string, LotProperty[]>> {
  const ids = [...new Set(itemIds)];
  if (ids.length === 0) return new Map();
  const rows = await executor
    .select()
    .from(lotPropertyTable)
    .where(inArray(lotPropertyTable.itemId, ids))
    .orderBy(lotPropertyTable.position, lotPropertyTable.createdAt);
  const found = new Map<string, LotProperty[]>();
  for (const row of rows) {
    const list = found.get(row.itemId) ?? [];
    found.set(row.itemId, [...list, row]);
  }
  return found;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isCalendarDay = (value: string): boolean => {
  if (!DAY.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
};

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Today where the stock is: the site's time zone, else the workspace's. */
export async function todayAtSites(
  executor: Executor,
  workspaceId: string,
  siteIds: Iterable<string>,
): Promise<Map<string, string>> {
  const ids = [...new Set(siteIds)];
  if (ids.length === 0) return new Map();
  const rows = await executor
    .select({ id: siteTable.id, timezone: siteTable.timezone })
    .from(siteTable)
    .where(inArray(siteTable.id, ids));
  const zones = new Map(rows.map((row) => [row.id, row.timezone]));
  const fallback = await getWorkspaceTimezone(workspaceId, executor);
  return new Map(
    ids.map((id) => {
      const zone = zones.get(id);
      return [id, todayInTimezone(zone ? resolveTimezone(zone) : fallback)];
    }),
  );
}

/** The last good day is the expiry date itself. */
export const isExpired = (expiresOn: string | null, today: string): boolean =>
  expiresOn !== null && expiresOn < today;

export const MAX_LOT_NUMBER = 100;
const MAX_PROPERTY_TEXT = 500;

const propertyFits = (
  { type, options }: LotProperty,
  value: string | number | boolean,
): boolean => {
  switch (type) {
    case "text":
      return typeof value === "string" && value.length <= MAX_PROPERTY_TEXT;
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "date":
      return typeof value === "string" && isCalendarDay(value);
    case "select":
      return typeof value === "string" && options.includes(value);
    case "boolean":
      return typeof value === "boolean";
  }
};

export type LotDetails = {
  number?: string | null;
  expiresOn?: string | null;
  manufacturedOn?: string | null;
  supplierLot?: string | null;
  properties?: LotPropertyValues;
};

/** The day a new lot expires: the one typed, else its shelf life. */
export function expiryOf(
  rules: Pick<ItemLotRules, "shelfLifeMode" | "shelfLifeDays">,
  lot: LotDetails,
  madeOn: string,
): string | null {
  if (lot.expiresOn) return lot.expiresOn;
  return rules.shelfLifeMode === "fixed" && rules.shelfLifeDays
    ? addDays(lot.manufacturedOn ?? madeOn, rules.shelfLifeDays)
    : null;
}

/**
 * Why a new lot can't be created as typed: a date that is none, a property
 * that is missing or doesn't fit, or an expiry the item asks for.
 */
export function newLotProblems(
  item: StockItem,
  rules: Pick<ItemLotRules, "shelfLifeMode">,
  properties: readonly LotProperty[],
  lot: LotDetails,
): PostingProblem[] {
  const label = stockItemLabel(item);
  const number = lot.number?.trim() || null;
  const name = number ? `${label}, lot ${number}` : label;
  const problem = (
    code: string,
    message: string,
    values: PostingProblem["values"] = {},
  ): PostingProblem => ({
    code,
    severity: "block",
    message: `${name}: ${message}`,
    values: { item: label, lot: number, ...values },
    target: { type: "lot_number", id: `${item.id}|${number ?? ""}|${code}` },
  });
  const problems: PostingProblem[] = [];
  if (number && number.length > MAX_LOT_NUMBER) {
    problems.push(
      problem(
        "lot_number_long",
        `a number has at most ${MAX_LOT_NUMBER} characters.`,
        { max: MAX_LOT_NUMBER },
      ),
    );
  }
  for (const day of [lot.expiresOn, lot.manufacturedOn]) {
    if (day && !isCalendarDay(day)) {
      problems.push(problem("lot_date_invalid", `${day} is not a day.`));
    }
  }
  if (
    lot.expiresOn &&
    lot.manufacturedOn &&
    lot.expiresOn < lot.manufacturedOn
  ) {
    problems.push(
      problem("lot_expires_before_made", "it would expire before it was made."),
    );
  }
  if (rules.shelfLifeMode === "on_receipt" && !lot.expiresOn) {
    problems.push(problem("lot_expiry_missing", "enter the expiry date."));
  }
  const known = new Map(properties.map((property) => [property.id, property]));
  for (const [id, value] of Object.entries(lot.properties ?? {})) {
    const property = known.get(id);
    if (!property) continue;
    if (!propertyFits(property, value)) {
      problems.push(
        problem("lot_property_invalid", `check "${property.label}".`, {
          property: property.label,
        }),
      );
    }
  }
  for (const property of properties) {
    const value = lot.properties?.[property.id];
    if (!property.required || (value !== undefined && value !== "")) continue;
    problems.push(
      problem("lot_property_missing", `enter "${property.label}".`, {
        property: property.label,
      }),
    );
  }
  return problems;
}

/** Only the item's own properties, without empty texts. */
export function cleanProperties(
  properties: readonly LotProperty[],
  values: LotPropertyValues | undefined,
): LotPropertyValues {
  return Object.fromEntries(
    properties.flatMap(({ id }) => {
      const value = values?.[id];
      const kept = typeof value === "string" ? value.trim() : value;
      return kept === undefined || kept === "" ? [] : [[id, kept]];
    }),
  );
}
