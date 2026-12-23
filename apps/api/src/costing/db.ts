import type db from "../database";

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** The pool or an open transaction: reads run on whichever the caller holds. */
export type Executor = typeof db | Transaction;

// pg_advisory_xact_lock classes (1524–1531 are taken elsewhere): one rate
// table writer per workspace, so overlap checks can't race.
export const COST_RATE_LOCK = 1561;
// One lock-date or currency change per workspace at a time.
export const COSTING_SETTINGS_LOCK = 1562;
