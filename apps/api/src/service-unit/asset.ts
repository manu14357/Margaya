import { and, eq, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  createItem,
  deleteItem,
  ITEM_NOT_FOUND,
  loadItem,
} from "../asset-register/service";
import { MAX_ITEM_CODE, MAX_ITEM_NAME } from "../asset-register/types";
import db from "../database";
import { serviceUnitTable } from "../database/schema";
import { recordEvent } from "../record-event";
import { SERVICE_UNIT_RECORD_TYPE } from "../service/types";
import type { UnitReader } from "./queries";
import {
  loadServiceUnit,
  publishUnitHint,
  type ServiceUnitRow,
} from "./service";

// A unit's asset in the register: what gives it a printed label, a QR code
// and "report a problem". The asset names no customer, because everyone in
// the workspace may read the register.

/** A code from free text: letters, digits and the separators labels allow. */
export function assetCodeOf(
  unit: Pick<ServiceUnitRow, "serialNumber" | "name">,
): string {
  const code = (unit.serialNumber ?? unit.name)
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._\-/]+/g, "-")
    .replace(/^[^A-Za-z0-9]+|-+$/g, "")
    .slice(0, MAX_ITEM_CODE);
  return code || "UNIT";
}

const ALREADY = "This unit has an asset already";

/** Creates the unit's asset, or uses one that is there. */
export async function giveUnitAsset(
  reader: UnitReader,
  call: { userId: string; unitId: string },
  input: { code?: string; registerItemId?: string },
): Promise<void> {
  const { workspaceId } = reader;
  const unit = await loadServiceUnit(db, workspaceId, call.unitId);
  if (unit.registerItemId) {
    throw new HTTPException(409, { message: ALREADY });
  }
  const isNew = !input.registerItemId;
  const need = isNew ? "create" : "read";
  if (!reader.can({ asset: [need] })) {
    throw new HTTPException(403, { message: `Missing asset:${need}` });
  }
  const asset = input.registerItemId
    ? await loadItem(input.registerItemId)
    : await createItem(workspaceId, call.userId, {
        kind: "asset",
        name: unit.name.slice(0, MAX_ITEM_NAME),
        code: input.code?.trim() || assetCodeOf(unit),
        ...(unit.serialNumber
          ? { properties: [{ key: "Serial number", value: unit.serialNumber }] }
          : {}),
      });
  if (asset?.workspaceId !== workspaceId) {
    throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  }
  if (asset.kind !== "asset") {
    throw new HTTPException(400, {
      message: "registerItemId: a location can't be a customer's unit",
    });
  }
  const written = await db
    .transaction(async (tx) => {
      const rows = await tx
        .update(serviceUnitTable)
        .set({
          registerItemId: asset.id,
          updatedBy: call.userId,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(serviceUnitTable.id, unit.id),
            isNull(serviceUnitTable.registerItemId),
          ),
        )
        .returning({ id: serviceUnitTable.id });
      if (rows.length === 0) return false;
      await recordEvent(tx, {
        workspaceId,
        recordType: SERVICE_UNIT_RECORD_TYPE,
        recordId: unit.id,
        action: "asset_linked",
        actorId: call.userId,
        changes: { asset: `${asset.code} ${asset.name}` },
      });
      return true;
    })
    .catch((error: unknown) => {
      const raised = error as { code?: string; cause?: { code?: string } };
      if ((raised.cause?.code ?? raised.code) !== "23505") throw error;
      return null;
    });
  if (!written) {
    // Somebody was faster; an asset made for nothing goes again.
    if (isNew) await deleteItem(asset, call.userId);
    throw new HTTPException(409, {
      message: written === null ? "Another unit has this asset" : ALREADY,
    });
  }
  await publishUnitHint(workspaceId, unit.id);
}

/** The unit has no asset any more; the asset itself stays. */
export async function dropUnitAsset(
  workspaceId: string,
  call: { userId: string; unitId: string },
): Promise<void> {
  const unit = await loadServiceUnit(db, workspaceId, call.unitId);
  if (!unit.registerItemId) return;
  const asset = await loadItem(unit.registerItemId);
  await db.transaction(async (tx) => {
    await tx
      .update(serviceUnitTable)
      .set({
        registerItemId: null,
        updatedBy: call.userId,
        updatedAt: new Date(),
      })
      .where(eq(serviceUnitTable.id, unit.id));
    await recordEvent(tx, {
      workspaceId,
      recordType: SERVICE_UNIT_RECORD_TYPE,
      recordId: unit.id,
      action: "asset_unlinked",
      actorId: call.userId,
      changes: { asset: asset ? `${asset.code} ${asset.name}` : null },
    });
  });
  await publishUnitHint(workspaceId, unit.id);
}
