import { DAILY_JOB_HOLD_MS, withJobLease } from "../scheduler/leader-lock";
import { checkLevels } from "./kanban-refill";
import { checkAllMinimums } from "./reorder";

// Nightly: every minimum and kanban level again, for what no stock change
// asks about: an item whose reorder task was closed long ago and is still
// short, or a server that stopped between a posting and its check.

export const STOCK_LEVEL_LEASE = "inventory-stock-levels";
const LEASE_MS = 30 * 60 * 1000;

export function runStockLevelCheck() {
  return withJobLease(
    STOCK_LEVEL_LEASE,
    async () => ({
      minimums: await checkAllMinimums(),
      cards: await checkLevels(),
    }),
    () => null,
    { leaseMs: LEASE_MS, holdMs: DAILY_JOB_HOLD_MS },
  );
}
