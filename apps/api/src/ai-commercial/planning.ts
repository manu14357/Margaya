import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { aiOnForApp } from "../ai/apps";
import { AiError } from "../ai/errors";
import { loadWorkspaceAiPolicy } from "../ai/workspace-settings";
import db from "../database";
import { loadStockItems, stockItemLabel } from "../inventory/catalog";
import { readerOf as planningReaderOf } from "../planning";
import { listActions } from "../planning/actions";
import { addDays, daysBetween, isoWeek, mondayOf } from "../planning/dates";
import { type PlanningReader, readCell } from "../planning/grid";
import { checkDelivery } from "../planning/promise";
import { workspaceToday } from "../utils/timezone";
import { aiSight, FACT_RULES, type Facts, label } from "./ask";

// What planning already worked out, laid out for a model to put in words:
// one line of the worklist, one delivery date and one suggested demand.

export const ACTION_INSTRUCTIONS = `You explain one suggestion of a planning run to a planner in two to four short sentences.
Rules:
${FACT_RULES}
- Say what is suggested, then why, then what happens without it, only when a fact says "Without this suggestion". Name the order or the demand behind it when it is given.
- The planner decides: do not tell them what to do. No headings, no lists.`;

export const DELIVERY_INSTRUCTIONS = `You explain an earliest delivery date to a sales person in two to four short sentences.
Rules:
${FACT_RULES}
- Say the date, what it comes from, and how it stands against the date the customer wants when there is one.
- Nothing is reserved by this check; mention it only when the date is met. No headings, no lists.`;

export const DEMAND_INSTRUCTIONS = `You explain a suggested weekly demand to a planner in two to four short sentences.
Rules:
${FACT_RULES}
- Say in everyday words how the numbers were worked out, how close that way was in the past, and what a planner should keep in mind, such as few weeks of sales or weeks without any.
- The planner decides whether to take it. No headings, no lists.`;

const KINDS: Record<string, string> = {
  order: "Buy new goods",
  make: "Make more",
  expedite: "Bring an open order forward",
  defer: "Move an open order later",
  cancel: "Cancel an open order",
};

const n = (value: unknown) =>
  value === null || value === undefined || value === "" ? null : String(value);

/** What needs or brings it; a record without a name is one to keep quiet. */
function sourceName(type: unknown, name: unknown): string {
  if (type === "forecast") return "expected demand";
  if (type === "safety_stock") return "the safety stock";
  if (type === "stock") return "stock";
  const text = n(name);
  switch (type) {
    case "sales_order":
      return text ? `sales order ${text}` : "a sales order not named here";
    case "work_order":
      return text ? `work order ${text}` : "a work order not named here";
    case "purchase_order_line":
      return text
        ? `purchase order ${text}`
        : "a purchase order not named here";
    case "planned_order":
      return text ? `planned order ${text}` : "a planned order";
    default:
      return text ?? "something not named here";
  }
}

type Action = Awaited<ReturnType<typeof listActions>>["actions"][number];

export function reasonLines(action: Pick<Action, "reason" | "item">): string[] {
  const { reason, item } = action;
  if (!reason) return [];
  const params = reason.params;
  const order = n(params.order) ?? "an order not named here";
  const source = sourceName(params.sourceType, params.source);
  switch (reason.code) {
    case "short":
      return [
        `Reason: ${n(params.quantity)} ${item.unit} short in week ${n(params.week)}, needed for ${source}${Number(params.more) > 0 ? ` and ${params.more} more` : ""}.`,
        ...(Number(params.fence) > 0
          ? [
              "The date was moved to the end of the time fence, in which nothing new is planned.",
            ]
          : []),
      ];
    case "not_needed":
      return [`Reason: no demand needs ${order} any more.`];
    case "needed_earlier":
      return [
        `Reason: ${source} needs ${order} already in week ${n(params.week)}.`,
      ];
    case "needed_later":
      return [
        `Reason: ${order} is not needed before week ${n(params.week)}, by ${source}.`,
      ];
    case "firm":
      return [
        `Reason: a person fixed this planned order for week ${n(params.week)}; it still has to become a real order.`,
      ];
    case "fenced":
      return [
        `Reason: this planned order is inside the time fence (week ${n(params.week)}); it still has to become a real order.`,
      ];
    default:
      return [];
  }
}

type Cell = Awaited<ReturnType<typeof readCell>>;

const sourceLine = (
  row: { type: string; label: string; day: string; quantity: string },
  unit: string,
) => `${row.day}: ${row.quantity} ${unit}, ${sourceName(row.type, row.label)}`;

const MAX_SOURCES = 12;

/** Whether the week's expected stock already counts on the suggestion. */
const counted = (kind: string) => kind === "order" || kind === "make";

function cellLines(cell: Cell, unit: string, kind: string): string[] {
  const list = (
    name: string,
    rows: { type: string; label: string; day: string; quantity: string }[],
  ) =>
    rows.length > 0
      ? [
          `${name} in week ${cell.number}:`,
          ...rows.slice(0, MAX_SOURCES).map((row) => sourceLine(row, unit)),
          ...(rows.length > MAX_SOURCES
            ? [`and ${rows.length - MAX_SOURCES} more`]
            : []),
        ]
      : [];
  return [
    ...(cell.projected === null
      ? []
      : [
          counted(kind)
            ? `Expected stock at the end of week ${cell.number} once this suggestion and all other orders are in: ${cell.projected} ${unit}.`
            : `Without this suggestion, expected stock at the end of week ${cell.number}: ${cell.projected} ${unit}.`,
        ]),
    ...list("Demand", cell.demand),
    ...list("Open orders coming in", cell.supply),
    ...cell.planned.map(
      (row) =>
        `Planned for ${row.dueDate}: ${row.quantity} ${unit}, not ordered yet`,
    ),
  ];
}

export function actionLines(
  action: Action,
  cell: Cell | null,
  today: string,
): string[] {
  const { item, target } = action;
  // The plan moves a start in the past to the day it ran and keeps by how
  // many days in the reason: the real day is that much earlier.
  const latest =
    action.latestOrderDate &&
    addDays(action.latestOrderDate, -Number(action.reason?.params.late ?? 0));
  return [
    `Suggestion: ${KINDS[action.kind] ?? action.kind}`,
    `Item: ${item.revision ? `${item.number} ${item.revision}` : item.number}, ${item.name}`,
    `Site: ${action.site.name}`,
    ...label(
      "Quantity",
      action.quantity ? `${action.quantity} ${item.unit}` : null,
    ),
    ...label("Date now", action.currentDate),
    ...(action.suggestedDate
      ? [
          `Suggested date: ${action.suggestedDate}, week ${isoWeek(action.suggestedDate)}`,
        ]
      : []),
    ...(latest
      ? [
          `Latest day to order or start: ${latest}`,
          ...(latest < today
            ? [`That day was ${daysBetween(latest, today)} days ago.`]
            : []),
        ]
      : []),
    ...label("Supplier", action.supplier?.name),
    ...label("Order it is about", target?.number),
    ...reasonLines(action),
    ...(cell ? cellLines(cell, item.unit, action.kind) : []),
    `Today: ${today}`,
  ];
}

const findAction = async (reader: PlanningReader, id: string) =>
  (await listActions(reader, { status: "all", id })).actions[0];

export async function actionFacts(c: Context, actionId: string) {
  const reader = await planningReaderOf(c);
  const [{ hiddenProjectIds }, policy] = await Promise.all([
    aiSight(c),
    loadWorkspaceAiPolicy(reader.workspaceId),
  ]);
  // Orders AI may not read stay unnamed, like the ones the person can't see.
  const forAi = {
    ...reader,
    hiddenProjectIds,
    salesOrders: reader.salesOrders && aiOnForApp(policy, "sales"),
    purchaseOrders: reader.purchaseOrders && aiOnForApp(policy, "purchasing"),
  };
  const action = await findAction(forAi, actionId);
  if (!action) {
    if (await findAction(reader, actionId)) {
      throw new AiError("AI_DISABLED", "AI can't read the project of this");
    }
    throw new HTTPException(404, { message: "Suggestion not found" });
  }
  const today = await workspaceToday(reader.workspaceId);
  const day = action.suggestedDate ?? action.currentDate;
  const cell = day
    ? await readCell(forAi, {
        itemId: action.item.id,
        siteId: action.site.id,
        week: mondayOf(day < today ? today : day),
      })
    : null;
  return { lines: actionLines(action, cell, today) } satisfies Facts;
}

const SOURCES = {
  stock: "stock on hand and open orders that are not promised elsewhere",
  lead_time:
    "the time to make or buy it, because stock and open orders don't cover it",
  capacity: "the first time the work centers are free for it",
  unknown: "nothing: no date can be given yet",
} as const;

export function deliveryLines(
  item: { label: string; name: string; unitCode: string },
  check: Awaited<ReturnType<typeof checkDelivery>>,
): string[] {
  const wanted = check.requestedDate;
  return [
    `Item: ${item.label}, ${item.name}`,
    `Quantity asked: ${check.quantity} ${item.unitCode}`,
    `Earliest date it could leave: ${check.date ?? "not known"}`,
    `The date comes from: ${SOURCES[check.source]}`,
    ...label("Date the customer wants", wanted),
    ...(wanted && check.date
      ? [
          check.fits
            ? "It fits the date wanted."
            : `It is ${daysBetween(wanted, check.date)} days later than wanted.`,
        ]
      : []),
    `Usual time to make or buy it: ${check.leadTimeDays} days`,
    ...label("Work centers have time for it by", check.capacityDate),
    ...check.weeks
      .slice(0, 8)
      .map(
        (week) =>
          `Week ${week.number} (from ${week.week}): ${week.available} ${item.unitCode} free to promise, expected stock ${week.projected} ${item.unitCode}`,
      ),
    "Checking does not reserve anything.",
    `Today: ${check.today}`,
  ];
}

export async function deliveryFacts(
  workspaceId: string,
  input: Parameters<typeof checkDelivery>[1],
) {
  const check = await checkDelivery(workspaceId, input);
  const item = (await loadStockItems(db, workspaceId, [input.itemId])).get(
    input.itemId,
  );
  if (!item) throw new HTTPException(404, { message: "Item not found" });
  return {
    lines: deliveryLines({ ...item, label: stockItemLabel(item) }, check),
  } satisfies Facts;
}
