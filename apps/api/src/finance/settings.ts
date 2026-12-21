import { eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  type BudgetControl,
  type CostingMethod,
  financeSettingsTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";

// The finance settings of a workspace: the costing method, the three-way
// match tolerances of supplier bills and what a purchase or expense over its
// project's budget does. Defaults until someone saves them. None of them is
// an amount, so every member may read them; only workspace:manage_settings
// changes them.

export const FINANCE_SETTINGS_CHANGED_EVENT =
  "finance.settings_changed" as const;

export type FinanceSettings = {
  costingMethod: CostingMethod;
  /** When the current method took over; null: average since the start. */
  costingMethodSince: Date | null;
  billPriceTolerancePct: string;
  billQuantityTolerancePct: string;
  budgetControl: BudgetControl;
};

export const DEFAULT_FINANCE_SETTINGS: FinanceSettings = {
  costingMethod: "average",
  costingMethodSince: null,
  billPriceTolerancePct: "0",
  billQuantityTolerancePct: "0",
  // Off until an admin turns it on: an upgrade must not start refusing
  // expenses and purchase orders.
  budgetControl: "off",
};

export async function getFinanceSettings(
  workspaceId: string,
  executor: Executor = db,
): Promise<FinanceSettings> {
  const [row] = await executor
    .select({
      costingMethod: financeSettingsTable.costingMethod,
      costingMethodSince: financeSettingsTable.costingMethodSince,
      billPriceTolerancePct: financeSettingsTable.billPriceTolerancePct,
      billQuantityTolerancePct: financeSettingsTable.billQuantityTolerancePct,
      budgetControl: financeSettingsTable.budgetControl,
    })
    .from(financeSettingsTable)
    .where(eq(financeSettingsTable.workspaceId, workspaceId))
    .limit(1);
  return row ?? { ...DEFAULT_FINANCE_SETTINGS };
}

export type FinanceSettingsPatch = Partial<
  Pick<
    FinanceSettings,
    | "costingMethod"
    | "billPriceTolerancePct"
    | "billQuantityTolerancePct"
    | "budgetControl"
  >
>;

const percent = (value: string, field: string) => {
  const number = Number(value);
  if (!/^\d+(\.\d{1,3})?$/.test(value) || number < 0 || number > 100) {
    throw new HTTPException(400, {
      message: `${field}: a percent from 0 to 100`,
    });
  }
  return value;
};

/**
 * Saves what the patch names. A new costing method counts from now on:
 * movements already written keep the cost they had, and stock already on
 * hand keeps its value until it moves.
 */
export async function saveFinanceSettings(input: {
  workspaceId: string;
  userId: string;
  patch: FinanceSettingsPatch;
}): Promise<FinanceSettings> {
  const { workspaceId, userId, patch } = input;
  const named: Partial<typeof financeSettingsTable.$inferInsert> = {
    ...(patch.costingMethod ? { costingMethod: patch.costingMethod } : {}),
    ...(patch.billPriceTolerancePct !== undefined
      ? {
          billPriceTolerancePct: percent(
            patch.billPriceTolerancePct,
            "billPriceTolerancePct",
          ),
        }
      : {}),
    ...(patch.billQuantityTolerancePct !== undefined
      ? {
          billQuantityTolerancePct: percent(
            patch.billQuantityTolerancePct,
            "billQuantityTolerancePct",
          ),
        }
      : {}),
    ...(patch.budgetControl ? { budgetControl: patch.budgetControl } : {}),
  };
  const saved = await db.transaction(async (tx) => {
    // The row is locked before it is read and only what the patch names is
    // written, so two people saving different settings both keep theirs.
    await tx
      .insert(financeSettingsTable)
      .values({ workspaceId, ...DEFAULT_FINANCE_SETTINGS })
      .onConflictDoNothing();
    const [current] = await tx
      .select({ costingMethod: financeSettingsTable.costingMethod })
      .from(financeSettingsTable)
      .where(eq(financeSettingsTable.workspaceId, workspaceId))
      .for("update");
    const methodChanged =
      patch.costingMethod !== undefined &&
      patch.costingMethod !== current?.costingMethod;
    await tx
      .update(financeSettingsTable)
      .set({
        ...named,
        // The database's clock at this statement, as the layers' own times:
        // a posting that began before the switch and reads the new method
        // still writes layers later than it.
        ...(methodChanged
          ? { costingMethodSince: sql`clock_timestamp()` }
          : {}),
        updatedBy: userId,
        updatedAt: new Date(),
      })
      .where(eq(financeSettingsTable.workspaceId, workspaceId));
    return {
      settings: await getFinanceSettings(workspaceId, tx),
      methodChanged,
    };
  });
  await publishEvent(FINANCE_SETTINGS_CHANGED_EVENT, {
    workspaceId,
    userId,
    changed: Object.keys(patch),
    methodChanged: saved.methodChanged,
  });
  return saved.settings;
}
