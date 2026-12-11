import { repairBalances } from "../inventory/balances";
import { withJobLease } from "../scheduler/leader-lock";

// The nightly check that every stock balance still equals the sum of its
// movements. It should never find anything: balances change only together
// with the ledger. When it does, the balance is set right from the ledger
// and the log says so, because something wrote around the ledger.

export const STOCK_BALANCE_LEASE = "inventory-balance-check";

export async function checkBalancesOnce() {
  const repaired = await repairBalances();
  if (repaired > 0) {
    console.warn(
      `inventory: ${repaired} stock balance(s) differed from their movements and were set right`,
    );
  }
  return { degraded: false, repaired };
}

/** The scheduler entry: once a night, on one instance. */
export function runStockBalanceCheck() {
  return withJobLease(
    STOCK_BALANCE_LEASE,
    checkBalancesOnce,
    () => ({ degraded: false, repaired: 0 }),
    { leaseMs: 30 * 60 * 1000, holdMs: 6 * 60 * 60 * 1000 },
  );
}
