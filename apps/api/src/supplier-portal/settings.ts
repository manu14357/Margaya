import { eq } from "drizzle-orm";
import db from "../database";
import {
  supplierPortalAccountTable,
  supplierPortalSessionTable,
  supplierPortalSettingsTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import {
  SUPPLIER_PORTAL_SETTINGS_EVENT,
  type SupplierPortalSettingsEvent,
} from "./types";

// The workspace's portal switch. It starts off; while it is off nobody signs
// in, and turning it off ends every session at once. Accounts stay, so
// turning it on again needs no new invites.

export type SupplierPortalSettings = { enabled: boolean };

export async function loadPortalSettings(
  executor: Executor,
  workspaceId: string,
): Promise<SupplierPortalSettings> {
  const [row] = await executor
    .select({ enabled: supplierPortalSettingsTable.enabled })
    .from(supplierPortalSettingsTable)
    .where(eq(supplierPortalSettingsTable.workspaceId, workspaceId))
    .limit(1);
  return { enabled: row?.enabled ?? false };
}

export async function updatePortalSettings(input: {
  workspaceId: string;
  userId: string;
  enabled?: boolean;
}): Promise<SupplierPortalSettings> {
  const { workspaceId, userId } = input;
  const changed = await db.transaction(async (tx) => {
    await tx
      .insert(supplierPortalSettingsTable)
      .values({ workspaceId })
      .onConflictDoNothing();
    const [before] = await tx
      .select({ enabled: supplierPortalSettingsTable.enabled })
      .from(supplierPortalSettingsTable)
      .where(eq(supplierPortalSettingsTable.workspaceId, workspaceId))
      .for("update");
    if (input.enabled === undefined || before?.enabled === input.enabled) {
      return [];
    }
    await tx
      .update(supplierPortalSettingsTable)
      .set({ enabled: input.enabled, updatedBy: userId, updatedAt: new Date() })
      .where(eq(supplierPortalSettingsTable.workspaceId, workspaceId));
    if (!input.enabled) {
      await tx
        .delete(supplierPortalSessionTable)
        .where(eq(supplierPortalSessionTable.workspaceId, workspaceId));
    }
    return ["enabled"];
  });
  if (changed.length > 0) {
    await publishEvent(SUPPLIER_PORTAL_SETTINGS_EVENT, {
      workspaceId,
      userId,
      changed,
    } satisfies SupplierPortalSettingsEvent);
  }
  return loadPortalSettings(db, workspaceId);
}

/** How many accounts the workspace has, for the settings page. */
export async function countPortalAccounts(workspaceId: string) {
  const rows = await db
    .select({ status: supplierPortalAccountTable.status })
    .from(supplierPortalAccountTable)
    .where(eq(supplierPortalAccountTable.workspaceId, workspaceId));
  return {
    active: rows.filter((row) => row.status === "active").length,
    invited: rows.filter((row) => row.status === "invited").length,
  };
}
