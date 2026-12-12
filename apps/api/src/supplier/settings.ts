import { and, eq, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type { Executor } from "../approval-policy/service";
import db from "../database";
import {
  projectTable,
  purchasingSettingsTable,
  supplierTable,
  type WithinToleranceMode,
} from "../database/schema";
import { publishEvent } from "../events";
import { recordEvent } from "../purchasing/platform";
import { SUPPLIER_RECORD_TYPE } from "../purchasing/types";
import { bad, cleanLine, cleanNotes } from "./clean";
import { MAX_NOTES, MAX_STAGE_NAME, MAX_STAGES } from "./types";

// The Purchasing app's workspace settings. No row means the defaults.

export type PurchasingSettings = {
  overReceiptTolerancePct: string;
  overReceiptWithinTolerance: WithinToleranceMode;
  requirePromisedDate: boolean;
  requireSupplierContact: boolean;
  requireApprovedSupplier: boolean;
  supplierStages: string[];
  requestProjectId: string | null;
  approvalProjectId: string | null;
  defaultTerms: string | null;
  shareLinkDays: number;
  requestDoneOnOrder: boolean;
};

export const DEFAULT_PURCHASING_SETTINGS: PurchasingSettings = {
  overReceiptTolerancePct: "0",
  overReceiptWithinTolerance: "warn",
  requirePromisedDate: false,
  requireSupplierContact: false,
  requireApprovedSupplier: false,
  supplierStages: [],
  requestProjectId: null,
  approvalProjectId: null,
  defaultTerms: null,
  shareLinkDays: 30,
  requestDoneOnOrder: false,
};

const trimZeros = (value: string) =>
  value.includes(".") ? value.replace(/\.?0+$/, "") : value;

export async function loadPurchasingSettings(
  executor: Executor,
  workspaceId: string,
): Promise<PurchasingSettings> {
  const [row] = await executor
    .select()
    .from(purchasingSettingsTable)
    .where(eq(purchasingSettingsTable.workspaceId, workspaceId))
    .limit(1);
  if (!row) return { ...DEFAULT_PURCHASING_SETTINGS, supplierStages: [] };
  return {
    overReceiptTolerancePct: trimZeros(row.overReceiptTolerancePct),
    overReceiptWithinTolerance: row.overReceiptWithinTolerance,
    requirePromisedDate: row.requirePromisedDate,
    requireSupplierContact: row.requireSupplierContact,
    requireApprovedSupplier: row.requireApprovedSupplier,
    supplierStages: row.supplierStages,
    requestProjectId: row.requestProjectId,
    approvalProjectId: row.approvalProjectId,
    defaultTerms: row.defaultTerms,
    shareLinkDays: row.shareLinkDays,
    requestDoneOnOrder: row.requestDoneOnOrder,
  };
}

/** A live project of the workspace, or null (trashed, archived, elsewhere). */
export async function liveProject(
  executor: Executor,
  workspaceId: string,
  projectId: string | null,
) {
  if (!projectId) return null;
  const [row] = await executor
    .select({
      id: projectTable.id,
      name: projectTable.name,
      slug: projectTable.slug,
      icon: projectTable.icon,
    })
    .from(projectTable)
    .where(
      and(
        eq(projectTable.id, projectId),
        eq(projectTable.workspaceId, workspaceId),
        isNull(projectTable.deletedAt),
        isNull(projectTable.archivedAt),
      ),
    )
    .limit(1);
  return row ?? null;
}

export function cleanStages(raw: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    const stage = cleanLine(value, "supplierStages", MAX_STAGE_NAME);
    if (!stage || seen.has(stage.toLowerCase())) continue;
    seen.add(stage.toLowerCase());
    out.push(stage);
  }
  if (out.length > MAX_STAGES) bad(`supplierStages: at most ${MAX_STAGES}`);
  return out;
}

export type PurchasingSettingsPatch = Partial<
  Omit<PurchasingSettings, "supplierStages">
> & {
  supplierStages?: string[];
  /** Old stage name to new one: suppliers in the old stage move with it. */
  renamedStages?: Record<string, string>;
};

/** Saves the fields given. A removed stage is cleared from its suppliers. */
export async function updatePurchasingSettings(input: {
  workspaceId: string;
  userId: string;
  patch: PurchasingSettingsPatch;
}): Promise<PurchasingSettings> {
  const { workspaceId, userId } = input;
  const { renamedStages, ...patch } = input.patch;
  const result = await db.transaction(async (tx) => {
    // The row exists from the first save on, so two saves take turns on it.
    await tx
      .insert(purchasingSettingsTable)
      .values({ workspaceId })
      .onConflictDoNothing();
    await tx
      .select({ id: purchasingSettingsTable.workspaceId })
      .from(purchasingSettingsTable)
      .where(eq(purchasingSettingsTable.workspaceId, workspaceId))
      .for("update");
    const before = await loadPurchasingSettings(tx, workspaceId);

    for (const key of ["requestProjectId", "approvalProjectId"] as const) {
      const projectId = patch[key];
      if (!projectId || projectId === before[key]) continue;
      if (!(await liveProject(tx, workspaceId, projectId))) {
        throw new HTTPException(404, { message: "Project not found" });
      }
    }
    const next: PurchasingSettings = {
      ...before,
      ...Object.fromEntries(
        Object.entries(patch).filter(([, value]) => value !== undefined),
      ),
      ...(patch.supplierStages
        ? { supplierStages: cleanStages(patch.supplierStages) }
        : {}),
      ...(patch.defaultTerms !== undefined
        ? {
            defaultTerms: cleanNotes(
              patch.defaultTerms,
              "defaultTerms",
              MAX_NOTES,
            ),
          }
        : {}),
    };
    if (patch.supplierStages) {
      for (const [from, to] of Object.entries(renamedStages ?? {})) {
        if (
          from === to ||
          !before.supplierStages.includes(from) ||
          next.supplierStages.includes(from) ||
          !next.supplierStages.includes(to)
        ) {
          continue;
        }
        await tx
          .update(supplierTable)
          .set({ stage: to })
          .where(
            and(
              eq(supplierTable.workspaceId, workspaceId),
              eq(supplierTable.stage, from),
            ),
          );
      }
      const removed = before.supplierStages.filter(
        (stage) => !next.supplierStages.includes(stage),
      );
      for (const stage of removed) {
        const cleared = await tx
          .update(supplierTable)
          .set({ stage: null })
          .where(
            and(
              eq(supplierTable.workspaceId, workspaceId),
              eq(supplierTable.stage, stage),
            ),
          )
          .returning({ id: supplierTable.id });
        for (const supplier of cleared) {
          await recordEvent(tx, {
            workspaceId,
            recordType: SUPPLIER_RECORD_TYPE,
            recordId: supplier.id,
            action: "updated",
            actorId: userId,
            changes: { stage: { from: stage, to: null } },
          });
        }
      }
    }
    const changed = (Object.keys(next) as (keyof PurchasingSettings)[]).filter(
      (key) => JSON.stringify(next[key]) !== JSON.stringify(before[key]),
    );
    if (changed.length > 0) {
      await tx
        .update(purchasingSettingsTable)
        .set({ ...next, updatedBy: userId, updatedAt: new Date() })
        .where(eq(purchasingSettingsTable.workspaceId, workspaceId));
    }
    return { next, changed };
  });
  if (result.changed.length > 0) {
    await publishEvent("purchasing.settings_changed", {
      workspaceId,
      userId,
      changed: result.changed,
    });
  }
  return loadPurchasingSettings(db, workspaceId);
}
