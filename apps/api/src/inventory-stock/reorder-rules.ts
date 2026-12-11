import {
  addDecimal,
  compareDecimal,
  multiplyDecimal,
  QUANTITY_SCALE,
} from "@margaya/apps";
import { DEFAULT_REORDER_WAIT_DAYS } from "./types";

// When stock counts as short, when that asks for a task, and how much to
// order. Pure, so every case can be tested without a database.

const DAY_MS = 24 * 60 * 60 * 1000;

const units = (value: string) =>
  BigInt(multiplyDecimal(value, `1${"0".repeat(QUANTITY_SCALE)}`, 0));

/** The fewest whole lots that cover `need` (both above zero). */
export function lotsFor(need: string, lot: string): bigint {
  const needed = units(need);
  const size = units(lot);
  return (needed + size - 1n) / size;
}

/**
 * How much to order for a shortage. With a fixed order quantity: the fewest
 * whole lots that reach the minimum. Otherwise up to the maximum, or up to
 * the minimum when there is no maximum.
 */
export function reorderAmount(input: {
  available: string;
  minQuantity: string;
  maxQuantity: string | null;
  reorderQuantity: string | null;
}): string {
  const upTo = (level: string) =>
    addDecimal(level, multiplyDecimal(input.available, "-1"));
  if (input.reorderQuantity) {
    const lots = lotsFor(upTo(input.minQuantity), input.reorderQuantity);
    return multiplyDecimal(input.reorderQuantity, String(lots));
  }
  return upTo(input.maxQuantity ?? input.minQuantity);
}

export type ReorderDecision =
  | { state: "fine" }
  | { state: "recovered" }
  /** `isNew`: it fell below just now. */
  | { state: "short"; isNew: boolean; createTask: boolean };

/**
 * One shortage never opens two tasks: while its task is open nothing
 * happens. A task closed during this shortage usually means the goods are
 * ordered, so the item stays quiet until they should have arrived.
 */
export function judgeMinimum(input: {
  available: string;
  minQuantity: string | null;
  belowMinimumSince: Date | null;
  hasProject: boolean;
  task: { open: boolean; closedAt: Date | null } | null;
  leadTimeDays: number | null;
  now: Date;
}): ReorderDecision {
  const short =
    input.minQuantity !== null &&
    compareDecimal(input.available, input.minQuantity) < 0;
  if (!short) {
    return { state: input.belowMinimumSince ? "recovered" : "fine" };
  }
  const isNew = input.belowMinimumSince === null;
  const { task } = input;
  let createTask = input.hasProject && !task?.open;
  if (createTask && task && !isNew && input.belowMinimumSince) {
    const closedAt = task.closedAt ?? input.now;
    const sinceThisShortage =
      closedAt.getTime() >= input.belowMinimumSince.getTime();
    const waitMs = (input.leadTimeDays ?? DEFAULT_REORDER_WAIT_DAYS) * DAY_MS;
    if (
      sinceThisShortage &&
      input.now.getTime() < closedAt.getTime() + waitMs
    ) {
      createTask = false;
    }
  }
  return { state: "short", isNew, createTask };
}

/**
 * Whether a card that asks by itself waits after its task was closed. Closed
 * with nothing put in the location usually means the goods are on their way;
 * once something came in, the next shortage is a new one.
 */
export function waitsForRefill(input: {
  task: { open: boolean; closedAt: Date | null } | null;
  refilledSince: boolean;
  leadTimeDays: number | null;
  now: Date;
}): boolean {
  if (!input.task?.closedAt || input.task.open || input.refilledSince) {
    return false;
  }
  const waitMs = (input.leadTimeDays ?? DEFAULT_REORDER_WAIT_DAYS) * DAY_MS;
  return input.now.getTime() < input.task.closedAt.getTime() + waitMs;
}

/** Whole kanban cards that bring a location back to its level. */
export function levelRefill(
  held: string,
  level: string,
  quantity: string,
): string {
  const missing = addDecimal(level, multiplyDecimal(held, "-1"));
  return multiplyDecimal(quantity, String(lotsFor(missing, quantity)));
}
