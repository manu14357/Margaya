import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { recordAudit, trackAudit } from "../audit-log/record";
import db from "../database";
import {
  type ExpiredPolicy,
  inventoryBalanceTable,
  inventoryDocumentTable,
  itemTable,
  lotSettingsTable,
  projectTable,
} from "../database/schema";
import { publishEvent, subscribeToEvent } from "../events";
import { registerAppDisableGuard } from "../workspace-app/registry";
import { publishLotsChange } from "./platform";
import { loadLotSettings } from "./rules";
import { LOTS_APP_KEY } from "./types";

// What an admin sets for lots in the whole workspace: what happens with
// expired stock, how early a lot counts as near its expiry, and where the
// task of a recall opens.

/** The names of the changed settings, no values. */
export const LOT_SETTINGS_EVENT = "lot.settings_changed" as const;

export type LotSettingsPatch = {
  expiredPolicy?: ExpiredPolicy;
  nearExpiryDays?: number;
  recallProjectId?: string | null;
};

type Caller = { workspaceId: string; userId: string };

/** The settings; the recall project only when the reader can see it. */
export async function lotSettingsView(
  workspaceId: string,
  hiddenProjectIds: readonly string[],
) {
  const settings = await loadLotSettings(db, workspaceId);
  const [project] = settings.recallProjectId
    ? await db
        .select({ id: projectTable.id, name: projectTable.name })
        .from(projectTable)
        .where(
          and(
            eq(projectTable.id, settings.recallProjectId),
            isNull(projectTable.deletedAt),
          ),
        )
        .limit(1)
    : [];
  const hidden = project ? hiddenProjectIds.includes(project.id) : false;
  return {
    expiredPolicy: settings.expiredPolicy,
    nearExpiryDays: settings.nearExpiryDays,
    recallProject: project && !hidden ? project : null,
    hiddenRecallProject: hidden,
  };
}

export async function updateLotSettings(
  caller: Caller,
  hiddenProjectIds: readonly string[],
  patch: LotSettingsPatch,
) {
  const { workspaceId, userId } = caller;
  if (patch.recallProjectId) {
    const [project] = await db
      .select({ id: projectTable.id, archivedAt: projectTable.archivedAt })
      .from(projectTable)
      .where(
        and(
          eq(projectTable.id, patch.recallProjectId),
          eq(projectTable.workspaceId, workspaceId),
          isNull(projectTable.deletedAt),
        ),
      )
      .limit(1);
    if (!project || hiddenProjectIds.includes(project.id)) {
      throw new HTTPException(404, { message: "Project not found" });
    }
    if (project.archivedAt) {
      throw new HTTPException(400, { message: "The project is archived" });
    }
  }
  const changed = await db.transaction(async (tx) => {
    await tx
      .insert(lotSettingsTable)
      .values({ workspaceId })
      .onConflictDoNothing();
    const [before] = await tx
      .select()
      .from(lotSettingsTable)
      .where(eq(lotSettingsTable.workspaceId, workspaceId))
      .for("update");
    if (!before) throw new Error("lot settings are missing");
    const fields = (
      ["expiredPolicy", "nearExpiryDays", "recallProjectId"] as const
    ).filter(
      (field) => patch[field] !== undefined && patch[field] !== before[field],
    );
    if (fields.length === 0) return fields;
    await tx
      .update(lotSettingsTable)
      .set({ ...patch, updatedBy: userId, updatedAt: new Date() })
      .where(eq(lotSettingsTable.workspaceId, workspaceId));
    return fields;
  });
  if (changed.length === 0) return;
  await publishLotsChange({ workspaceId, lotIds: [] });
  await publishEvent(LOT_SETTINGS_EVENT, { ...caller, changed });
}

void subscribeToEvent<Partial<Caller> & { changed?: string[] }>(
  LOT_SETTINGS_EVENT,
  async ({ workspaceId, userId, changed }) => {
    if (!workspaceId) return;
    await trackAudit(() =>
      recordAudit({
        workspaceId,
        action: LOT_SETTINGS_EVENT,
        target: { type: "workspace", id: workspaceId, label: null },
        metadata: { changed: changed ?? [] },
        actor: { userId: userId ?? null },
      }),
    );
  },
);

// Without the app nobody can name a lot, so its stock would be stuck.
registerAppDisableGuard(LOTS_APP_KEY, async ({ tx, workspaceId }) => {
  const [held] = await tx
    .select({
      items: sql<number>`count(distinct ${inventoryBalanceTable.itemId})::int`,
      example: sql<string | null>`min(${itemTable.number})`,
    })
    .from(inventoryBalanceTable)
    .innerJoin(itemTable, eq(itemTable.id, inventoryBalanceTable.itemId))
    .where(
      and(
        eq(inventoryBalanceTable.workspaceId, workspaceId),
        sql`${inventoryBalanceTable.lotId} is not null`,
        ne(inventoryBalanceTable.onHand, "0"),
      ),
    );
  if (!held?.items) {
    const [onTheWay] = await tx
      .select({ number: inventoryDocumentTable.number })
      .from(inventoryDocumentTable)
      .where(
        and(
          eq(inventoryDocumentTable.workspaceId, workspaceId),
          eq(inventoryDocumentTable.status, "in_transit"),
          sql`exists (select 1 from inventory_document_line l join inventory_document_line_lot ll on ll.line_id = l.id where l.document_id = ${inventoryDocumentTable.id})`,
        ),
      )
      .limit(1);
    return onTheWay
      ? `Transfer ${onTheWay.number} with batches or serial numbers is still on its way. Receive it first.`
      : null;
  }
  return `${held.items === 1 ? "1 item" : `${held.items} items`} tracked by batch or serial number still ${held.items === 1 ? "has" : "have"} stock, for example ${held.example}. Use up or adjust that stock first.`;
});
