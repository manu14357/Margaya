import { compareDecimal } from "@margaya/apps";
import { eq } from "drizzle-orm";
import db from "../database";
import { serviceSettingsTable } from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { SERVICE_SETTINGS_EVENT } from "./types";

export type ServiceSettings = Omit<
  typeof serviceSettingsTable.$inferSelect,
  "workspaceId" | "updatedBy" | "updatedAt"
>;

/** The workspace's service settings, or the defaults before anyone saved. */
export async function loadServiceSettings(
  executor: Executor,
  workspaceId: string,
): Promise<ServiceSettings> {
  const [row] = await executor
    .select()
    .from(serviceSettingsTable)
    .where(eq(serviceSettingsTable.workspaceId, workspaceId))
    .limit(1);
  return {
    jobProjectId: row?.jobProjectId ?? null,
    labourWarrantyMonths: row?.labourWarrantyMonths ?? 12,
    partsWarrantyMonths: row?.partsWarrantyMonths ?? 12,
    createUnitsOnShipment: row?.createUnitsOnShipment ?? true,
    defaultBillRate: row?.defaultBillRate ?? null,
    estimateTerms: row?.estimateTerms ?? null,
    emailCustomers: row?.emailCustomers ?? false,
    shareLinkDays: row?.shareLinkDays ?? 90,
    issuePartsOn: row?.issuePartsOn ?? "use",
    returnReasons: row?.returnReasons ?? [],
    restockFeePercent: row?.restockFeePercent ?? "0",
  };
}

/** Saves the fields given; the rest keep what they are. */
export async function saveServiceSettings(input: {
  workspaceId: string;
  userId: string;
  patch: Partial<ServiceSettings>;
}): Promise<void> {
  const { workspaceId, userId } = input;
  const changed = await db.transaction(async (tx) => {
    // The row exists from the first save on, so two saves take turns on it.
    await tx
      .insert(serviceSettingsTable)
      .values({ workspaceId })
      .onConflictDoNothing();
    await tx
      .select({ id: serviceSettingsTable.workspaceId })
      .from(serviceSettingsTable)
      .where(eq(serviceSettingsTable.workspaceId, workspaceId))
      .for("update");
    const before = await loadServiceSettings(tx, workspaceId);
    const patch = Object.fromEntries(
      Object.entries(input.patch).filter(([field, value]) => {
        const was = before[field as keyof ServiceSettings];
        if (value === undefined || value === was) return false;
        if (Array.isArray(value)) {
          return JSON.stringify(value) !== JSON.stringify(was);
        }
        // "85" is the rate that is stored as "85.000000".
        return !(
          (field === "defaultBillRate" || field === "restockFeePercent") &&
          value !== null &&
          was !== null &&
          compareDecimal(String(value), String(was)) === 0
        );
      }),
    ) as Partial<ServiceSettings>;
    const fields = Object.keys(patch);
    if (fields.length > 0) {
      await tx
        .update(serviceSettingsTable)
        .set({ ...patch, updatedBy: userId })
        .where(eq(serviceSettingsTable.workspaceId, workspaceId));
    }
    return fields;
  });
  if (changed.length > 0) {
    // Names only: one of them is a rate.
    await publishEvent(SERVICE_SETTINGS_EVENT, {
      workspaceId,
      userId,
      changed,
    });
  }
}
