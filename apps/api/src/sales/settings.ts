import { roundDecimal } from "@margaya/apps";
import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { cleanPercent } from "../customer/customers";
import db from "../database";
import { salesSettingsTable } from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { cleanNotes } from "../supplier/clean";
import { liveProject } from "../supplier/settings";
import { SALES_SETTINGS_EVENT } from "./types";

export type SalesSettings = Omit<
  typeof salesSettingsTable.$inferSelect,
  "updatedAt" | "updatedBy"
>;

/** The workspace's Sales settings, the defaults when nobody saved any. */
export async function salesSettings(
  executor: Executor,
  workspaceId: string,
): Promise<SalesSettings> {
  const [row] = await executor
    .select()
    .from(salesSettingsTable)
    .where(eq(salesSettingsTable.workspaceId, workspaceId))
    .limit(1);
  if (!row) {
    return {
      workspaceId,
      quoteValidDays: 30,
      quoteTerms: null,
      orderTerms: null,
      invoiceTerms: null,
      paymentDays: 30,
      onlineAnswers: true,
      overInvoiceTolerancePct: "0",
      overInvoiceWithin: "warn",
      requireCustomerPo: false,
      requirePromisedDate: false,
      pipelineProjectId: null,
      workProjectId: null,
      approvalProjectId: null,
      shareLinkDays: 30,
    };
  }
  const { updatedAt: _updatedAt, updatedBy: _updatedBy, ...settings } = row;
  return {
    ...settings,
    overInvoiceTolerancePct: roundDecimal(settings.overInvoiceTolerancePct, 3),
  };
}

const MAX_TERMS = 5_000;
const TERMS = ["quoteTerms", "orderTerms", "invoiceTerms"] as const;
const PROJECTS = [
  "pipelineProjectId",
  "workProjectId",
  "approvalProjectId",
] as const;

export type SalesSettingsPatch = Partial<Omit<SalesSettings, "workspaceId">>;

/** Saves the fields given; the rest keep what they are. */
export async function updateSalesSettings(input: {
  workspaceId: string;
  userId: string;
  patch: SalesSettingsPatch;
}): Promise<SalesSettings> {
  const { workspaceId, userId, patch } = input;
  const changed = await db.transaction(async (tx) => {
    // The row exists from the first save on, so two saves take turns on it.
    await tx
      .insert(salesSettingsTable)
      .values({ workspaceId })
      .onConflictDoNothing();
    await tx
      .select({ id: salesSettingsTable.workspaceId })
      .from(salesSettingsTable)
      .where(eq(salesSettingsTable.workspaceId, workspaceId))
      .for("update");
    const before = await salesSettings(tx, workspaceId);
    for (const key of PROJECTS) {
      const projectId = patch[key];
      if (!projectId || projectId === before[key]) continue;
      if (!(await liveProject(tx, workspaceId, projectId))) {
        throw new HTTPException(404, { message: "Project not found" });
      }
    }
    const next: SalesSettings = {
      ...before,
      ...Object.fromEntries(
        Object.entries(patch).filter(([, value]) => value !== undefined),
      ),
    };
    for (const key of TERMS) {
      next[key] = cleanNotes(next[key], key, MAX_TERMS);
    }
    next.overInvoiceTolerancePct = cleanPercent(
      next.overInvoiceTolerancePct,
      "overInvoiceTolerancePct",
    );
    const keys = (Object.keys(next) as (keyof SalesSettings)[]).filter(
      (key) => next[key] !== before[key],
    );
    if (keys.length > 0) {
      await tx
        .update(salesSettingsTable)
        .set({ ...next, updatedBy: userId, updatedAt: new Date() })
        .where(eq(salesSettingsTable.workspaceId, workspaceId));
    }
    return keys;
  });
  await salesSettingsChanged({ workspaceId, userId }, changed);
  return salesSettings(db, workspaceId);
}

/** Names of what changed, for the audit log and the open screens. */
export async function salesSettingsChanged(
  by: { workspaceId: string; userId: string },
  changed: string[],
) {
  if (changed.length === 0) return;
  await publishEvent(SALES_SETTINGS_EVENT, { ...by, changed });
}
