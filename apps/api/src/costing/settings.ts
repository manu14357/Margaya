import { eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  COST_ACCOUNT_KINDS,
  type CostAccountCodes,
  type CostAccountKind,
  costEntryTable,
  costingSettingsTable,
  workspaceTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { resolveTimezone, todayInTimezone } from "../utils/zoned-date";
import { COSTING_SETTINGS_LOCK, type Executor } from "./db";
import { isKnownCurrency } from "./money";

export type CostingSettings = {
  currency: string;
  lockDate: string | null;
  defaultBillable: boolean;
};

export const DEFAULT_COSTING_SETTINGS: CostingSettings = {
  currency: "USD",
  lockDate: null,
  defaultBillable: false,
};

/** The workspace's costing settings; defaults until someone saves them. */
export async function getCostingSettings(
  workspaceId: string,
  executor: Executor = db,
): Promise<CostingSettings> {
  const [row] = await executor
    .select({
      currency: costingSettingsTable.currency,
      lockDate: costingSettingsTable.lockDate,
      defaultBillable: costingSettingsTable.defaultBillable,
    })
    .from(costingSettingsTable)
    .where(eq(costingSettingsTable.workspaceId, workspaceId))
    .limit(1);
  return row ?? { ...DEFAULT_COSTING_SETTINGS };
}

/** Whether any cost row exists, which locks the currency. */
export async function hasCostRows(
  workspaceId: string,
  executor: Executor = db,
): Promise<boolean> {
  const [row] = await executor
    .select({ id: costEntryTable.id })
    .from(costEntryTable)
    .where(eq(costEntryTable.workspaceId, workspaceId))
    .limit(1);
  return Boolean(row);
}

export async function workspaceTimezone(
  workspaceId: string,
  executor: Executor = db,
): Promise<string> {
  const [row] = await executor
    .select({ timezone: workspaceTable.timezone })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .limit(1);
  return resolveTimezone(row?.timezone);
}

/** The account code of each kind of cost; kinds without one are left out. */
export async function getAccountCodes(
  workspaceId: string,
  executor: Executor = db,
): Promise<CostAccountCodes> {
  const [row] = await executor
    .select({ accountCodes: costingSettingsTable.accountCodes })
    .from(costingSettingsTable)
    .where(eq(costingSettingsTable.workspaceId, workspaceId))
    .limit(1);
  return row?.accountCodes ?? {};
}

/**
 * The map after a change: a code replaces the kind's, null or an empty code
 * removes it, a kind left out keeps what it had.
 */
export function mergeAccountCodes(
  current: CostAccountCodes,
  change: Partial<Record<CostAccountKind, string | null>>,
): CostAccountCodes {
  const next: CostAccountCodes = {};
  for (const kind of COST_ACCOUNT_KINDS) {
    const value = kind in change ? change[kind]?.trim() : current[kind];
    if (value) next[kind] = value;
  }
  return next;
}

export async function getSettingsView(workspaceId: string) {
  const settings = await getCostingSettings(workspaceId);
  return {
    ...settings,
    accountCodes: await getAccountCodes(workspaceId),
    currencyLocked: await hasCostRows(workspaceId),
  };
}

/** 400 for a lock date after the workspace's today: it would refuse today's time. */
export async function assertLockDateNotFuture(
  workspaceId: string,
  lockDate: string,
  executor: Executor = db,
) {
  const today = todayInTimezone(await workspaceTimezone(workspaceId, executor));
  if (lockDate > today) {
    throw new HTTPException(400, {
      message: "lockDate: The lock date can't be in the future",
    });
  }
}

/**
 * Saves the settings. The currency can't change once a cost row exists
 * (amounts are stored in it). The lock date can't be in the future, since
 * it would refuse today's time. Moving it is a separate step that checks
 * what it would lock (see lock.ts); this writes the already-checked value.
 */
export async function saveCostingSettings({
  workspaceId,
  userId,
  currency,
  defaultBillable,
  lockDate,
  accountCodes,
}: {
  workspaceId: string;
  userId: string;
  currency?: string;
  defaultBillable?: boolean;
  /** undefined keeps it; null clears it. */
  lockDate?: string | null;
  /** Per kind: a code sets it, null removes it, left out keeps it. */
  accountCodes?: Partial<Record<CostAccountKind, string | null>>;
}) {
  const next = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(${COSTING_SETTINGS_LOCK}, hashtext(${workspaceId}))`,
    );
    const current = await getCostingSettings(workspaceId, tx);

    if (currency !== undefined && currency !== current.currency) {
      if (!isKnownCurrency(currency)) {
        throw new HTTPException(400, {
          message: "currency: Expected an ISO 4217 currency code",
        });
      }
      if (await hasCostRows(workspaceId, tx)) {
        throw new HTTPException(409, {
          message: "The currency can't change once costs are recorded in it",
        });
      }
    }
    if (lockDate) await assertLockDateNotFuture(workspaceId, lockDate, tx);

    const currentCodes = await getAccountCodes(workspaceId, tx);
    const codes = accountCodes
      ? mergeAccountCodes(currentCodes, accountCodes)
      : currentCodes;
    const values = {
      currency: currency ?? current.currency,
      defaultBillable: defaultBillable ?? current.defaultBillable,
      lockDate: lockDate === undefined ? current.lockDate : lockDate,
      accountCodes: codes,
      updatedBy: userId,
    };
    await tx
      .insert(costingSettingsTable)
      .values({ workspaceId, ...values })
      .onConflictDoUpdate({
        target: costingSettingsTable.workspaceId,
        set: values,
      });
    const changed = [
      values.currency !== current.currency ? "currency" : null,
      values.defaultBillable !== current.defaultBillable
        ? "defaultBillable"
        : null,
      values.lockDate !== current.lockDate ? "lockDate" : null,
      JSON.stringify(codes) !== JSON.stringify(currentCodes)
        ? "accountCodes"
        : null,
    ].filter((name): name is string => name !== null);
    return {
      changedLock: values.lockDate !== current.lockDate,
      changed,
      previousLockDate: current.lockDate,
      settings: values,
    };
  });

  // Field names and lock dates for the audit log; never amounts.
  await publishEvent("costing.settings_updated", {
    workspaceId,
    userId,
    lockDateChanged: next.changedLock,
    changed: next.changed,
    lockDate: next.settings.lockDate,
    previousLockDate: next.previousLockDate,
  });
  return getSettingsView(workspaceId);
}
