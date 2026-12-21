import { and, asc, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { localDay } from "../calendar/windows";
import db from "../database";
import { itemMethodOperationTable, itemMethodTable } from "../database/schema";
import { computePlan, zoneOf } from "../schedule/compute";
import type { OperationFacts, OrderFacts } from "../schedule/load";
import { loadScheduleFacts } from "../schedule/load";
import { isScheduleAppOn } from "../schedule/platform";
import { buildableNow, cumulativeLead } from "./build";
import { addDays, daysBetween, isoWeek, laterDay, mondayOf } from "./dates";
import { floorOf, type PlanFacts, type PlanRow, pairKey, plan } from "./engine";
import { loadPlanFacts } from "./load";

// "When could we deliver this?" Stock and open orders first (what is not
// already promised to someone else), else the time to make or buy it, and
// for a made item the work centers' free time when Scheduling is on. Read
// only: nothing is reserved.

export type PromiseSource = "stock" | "lead_time" | "capacity" | "unknown";

export type AtpWeek = {
  week: string;
  number: number;
  /** Projected stock at the end of the week, counting planned orders. */
  projected: number;
  /** What can still be promised from that week on, without planned orders. */
  available: number;
};

const EPSILON = 1e-9;
const round6 = (value: number) => Math.round(value * 1e6) / 1e6;

/**
 * Available to promise per week: stock and firm receipts (planned orders
 * left out) less what is needed, at the lowest it falls from that week on,
 * less safety stock.
 */
export function availableToPromise(row: PlanRow): AtpWeek[] {
  let plannedSoFar = 0;
  const firm = row.buckets.map((bucket) => {
    plannedSoFar += bucket.planned;
    return {
      week: bucket.week,
      projected: bucket.projected,
      firm: bucket.projected - plannedSoFar,
    };
  });
  const weeks: AtpWeek[] = new Array(firm.length);
  let lowest = Number.POSITIVE_INFINITY;
  for (let index = firm.length - 1; index >= 0; index -= 1) {
    const one = firm[index] as (typeof firm)[number];
    lowest = Math.min(lowest, one.firm);
    weeks[index] = {
      week: one.week,
      number: isoWeek(one.week),
      projected: round6(one.projected),
      available: round6(Math.max(0, lowest - row.floor)),
    };
  }
  return weeks;
}

/**
 * The first day the quantity is free to promise, if within the horizon: the
 * day the last receipt it needs arrives, or today when what is on hand
 * covers it. Without a plan row there is only what is on hand.
 */
export function stockDate(
  weeks: readonly AtpWeek[],
  quantity: number,
  today: string,
  row?: Pick<PlanRow, "onHand" | "floor" | "buckets" | "supply">,
): string | null {
  const index = weeks.findIndex((week) => week.available + EPSILON >= quantity);
  const first = weeks[index];
  if (!first) return null;
  const monday = laterDay(first.week, today);
  if (!row) return monday;
  // Free before this week's receipts, with all its demand already taken off.
  let free = row.onHand - row.floor - (row.buckets[index]?.demand ?? 0);
  for (const bucket of row.buckets.slice(0, index)) {
    free += bucket.supply - bucket.demand;
  }
  if (free + EPSILON >= quantity) return monday;
  const nextWeek = addDays(first.week, 7);
  const receipts = row.supply
    .filter(({ day }) => day < nextWeek && (index === 0 || day >= first.week))
    .sort((a, b) => a.day.localeCompare(b.day));
  for (const receipt of receipts) {
    free += receipt.quantity;
    if (free + EPSILON >= quantity) return laterDay(receipt.day, today);
  }
  return laterDay(receipts.at(-1)?.day ?? monday, today);
}

/** Days to make or buy: the item's own lead time when its parts are in stock. */
export function leadDays(
  facts: Pick<PlanFacts, "items" | "bom" | "settings" | "defaults" | "stock">,
  input: { itemId: string; siteId: string; quantity: number },
): number {
  const lead = new Map<string, number>();
  for (const id of facts.items.keys()) {
    lead.set(
      id,
      (facts.settings.get(pairKey(id, input.siteId)) ?? facts.defaults)
        .leadTimeDays,
    );
  }
  const item = facts.items.get(input.itemId);
  const own = lead.get(input.itemId) ?? facts.defaults.leadTimeDays;
  if (item?.supply !== "make") return own;
  const stock = new Map<string, number>();
  for (const id of facts.items.keys()) {
    stock.set(id, facts.stock.get(pairKey(id, input.siteId)) ?? 0);
  }
  const items = new Map(
    [...facts.items.values()].map((one) => [
      one.id,
      {
        id: one.id,
        number: one.label,
        revision: "",
        name: one.label,
        unit: "",
        decimals: one.decimals,
        supply: one.supply,
      },
    ]),
  );
  const tree = { items, bom: facts.bom, stock, lead };
  const built = buildableNow(tree, input.itemId);
  if (built.quantity !== null && built.quantity + EPSILON >= input.quantity)
    return own;
  return cumulativeLead(tree, input.itemId);
}

const MINUTE = 60_000;

/** When the work centers could finish it, queued among the orders already planned. */
async function capacityDate(input: {
  workspaceId: string;
  itemId: string;
  siteId: string;
  quantity: number;
  start: string;
  due: string | null;
}): Promise<string | null> {
  const steps = await db
    .select({
      id: itemMethodOperationTable.id,
      position: itemMethodOperationTable.position,
      processId: itemMethodOperationTable.processId,
      skillId: itemMethodOperationTable.skillId,
      workCenterId: itemMethodOperationTable.workCenterId,
      setupMinutes: itemMethodOperationTable.setupMinutes,
      runMinutes: itemMethodOperationTable.runMinutes,
      parallel: itemMethodOperationTable.parallel,
    })
    .from(itemMethodOperationTable)
    .innerJoin(
      itemMethodTable,
      eq(itemMethodTable.id, itemMethodOperationTable.methodId),
    )
    .where(
      and(
        eq(itemMethodTable.workspaceId, input.workspaceId),
        eq(itemMethodTable.itemId, input.itemId),
        eq(itemMethodTable.status, "active"),
      ),
    )
    .orderBy(
      asc(itemMethodOperationTable.position),
      asc(itemMethodOperationTable.id),
    );
  if (steps.length === 0) return null;
  const now = Date.now();
  const facts = await loadScheduleFacts(db, {
    workspaceId: input.workspaceId,
    now,
  });
  const id = "planning-promise";
  const order: OrderFacts = {
    id,
    siteId: input.siteId,
    itemId: input.itemId,
    parentId: null,
    priority: "normal",
    quantity: String(input.quantity),
    startDate: input.start,
    dueDate: input.due,
    createdAt: new Date(now),
    deadline: "soft",
    doneAt: null,
  };
  let before: string[] = [];
  const operations: OperationFacts[] = steps.map((step, index) => {
    const opId = `${id}-${index}`;
    const dependsOn = step.parallel
      ? before
      : index > 0
        ? [`${id}-${index - 1}`]
        : [];
    before = dependsOn;
    return {
      id: opId,
      orderId: id,
      position: step.position,
      processId: step.processId,
      skillId: step.skillId,
      workCenterId: step.workCenterId,
      assigneeId: null,
      running: false,
      startedAt: null,
      setup: Math.round(Number(step.setupMinutes) * MINUTE),
      run: Math.round(Number(step.runMinutes) * input.quantity * MINUTE),
      dependsOn,
      pinnedStart: null,
      needBy: null,
    };
  });
  const computed = computePlan({
    ...facts,
    orders: [...facts.orders, order],
    operations: [...facts.operations, ...operations],
  });
  const end = computed.orders.get(id)?.end;
  if (end === null || end === undefined) return null;
  return localDay(new Date(end), zoneOf(facts, input.siteId));
}

export async function checkDelivery(
  workspaceId: string,
  input: {
    itemId: string;
    siteId?: string;
    quantity: string;
    date?: string;
    /** The sales order being checked: its own lines are not demand twice. */
    salesOrderId?: string;
  },
) {
  const quantity = Number(input.quantity);
  if (!(quantity > 0)) {
    throw new HTTPException(400, { message: "Enter a quantity above zero" });
  }
  const loaded = await loadPlanFacts(db, workspaceId, { keepAllPlanned: true });
  const facts: PlanFacts = input.salesOrderId
    ? {
        ...loaded.facts,
        demand: loaded.facts.demand.filter(
          (row) =>
            !(
              row.source.type === "sales_order" &&
              row.source.id === input.salesOrderId &&
              row.itemId === input.itemId
            ),
        ),
      }
    : loaded.facts;
  const item = facts.items.get(input.itemId);
  if (!item) throw new HTTPException(404, { message: "Item not found" });
  const siteId = input.siteId ?? loaded.defaultSiteId;
  if (!siteId) {
    throw new HTTPException(409, { message: "Add a site first" });
  }
  const { today } = facts;
  const result = plan(facts, { suggest: false });
  const row = result.rows.find(
    (one) => one.itemId === input.itemId && one.siteId === siteId,
  );
  const settings =
    facts.settings.get(pairKey(input.itemId, siteId)) ?? facts.defaults;
  const weeks: AtpWeek[] = row
    ? availableToPromise(row)
    : Array.from({ length: facts.horizonWeeks }, (_, index) => {
        const week = addDays(mondayOf(today), index * 7);
        const onHand = facts.stock.get(pairKey(input.itemId, siteId)) ?? 0;
        return {
          week,
          number: isoWeek(week),
          projected: onHand,
          available: Math.max(0, onHand - floorOf(settings)),
        };
      });
  const fromStock = stockDate(weeks, quantity, today, row);
  const lead = leadDays(facts, { itemId: input.itemId, siteId, quantity });
  const leadDate = addDays(today, lead);
  let date = fromStock;
  let source: PromiseSource = fromStock ? "stock" : "lead_time";
  let capacity: string | null = null;
  if (!fromStock) {
    date = leadDate;
    if (item.supply === "make" && (await isScheduleAppOn(workspaceId))) {
      // Parts arrive first; the work centers take it from there.
      const partsBy = addDays(today, Math.max(0, lead - settings.leadTimeDays));
      capacity = await capacityDate({
        workspaceId,
        itemId: input.itemId,
        siteId,
        quantity,
        start: partsBy,
        due: input.date ?? null,
      });
      if (capacity && capacity > leadDate) {
        date = capacity;
        source = "capacity";
      }
    }
  }
  return {
    itemId: input.itemId,
    siteId,
    today,
    quantity: round6(quantity).toString(),
    requestedDate: input.date ?? null,
    date,
    source: date ? source : ("unknown" as PromiseSource),
    fits: input.date && date ? date <= input.date : null,
    leadTimeDays: lead,
    capacityDate: capacity,
    /** For a quote: days from today to that date. */
    suggestedLeadDays: date ? Math.max(0, daysBetween(today, date)) : lead,
    weeks: weeks.slice(0, 26).map((week) => ({
      week: week.week,
      number: week.number,
      projected: week.projected.toString(),
      available: week.available.toString(),
    })),
  };
}
