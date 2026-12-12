import { and, asc, count, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  type ProductionReasonKind,
  productionReasonTable,
  workOrderQuantityTable,
} from "../database/schema";
import { announceReasonsChanged } from "../ws/settings-hints";
import { MAX_REASONS } from "./limits";

// Why pieces are scrapped or sent back. A reason that was used is switched
// off instead of deleted, so old reports keep its name.

export const REASON_NOT_FOUND = "Reason not found";

const columns = {
  id: productionReasonTable.id,
  kind: productionReasonTable.kind,
  name: productionReasonTable.name,
  active: productionReasonTable.active,
  position: productionReasonTable.position,
};

export function listReasons(workspaceId: string, kind?: ProductionReasonKind) {
  return db
    .select(columns)
    .from(productionReasonTable)
    .where(
      and(
        eq(productionReasonTable.workspaceId, workspaceId),
        kind ? eq(productionReasonTable.kind, kind) : undefined,
      ),
    )
    .orderBy(
      asc(productionReasonTable.kind),
      asc(productionReasonTable.position),
      asc(productionReasonTable.name),
    );
}

/** The unique index says the name is taken. */
async function named<Result>(write: () => Promise<Result>): Promise<Result> {
  try {
    return await write();
  } catch (error) {
    const raised = error as { code?: string; cause?: { code?: string } };
    if ((raised.cause?.code ?? raised.code) === "23505") {
      throw new HTTPException(409, {
        message: "There is already a reason with this name",
      });
    }
    throw error;
  }
}

export async function createReason(input: {
  workspaceId: string;
  kind: ProductionReasonKind;
  name: string;
}) {
  const [stats] = await db
    .select({ value: count() })
    .from(productionReasonTable)
    .where(eq(productionReasonTable.workspaceId, input.workspaceId));
  const position = stats?.value ?? 0;
  if (position >= MAX_REASONS) {
    throw new HTTPException(422, {
      message: `A workspace has at most ${MAX_REASONS} reasons`,
    });
  }
  const [reason] = await named(() =>
    db
      .insert(productionReasonTable)
      .values({ ...input, position })
      .returning(columns),
  );
  if (!reason) throw new Error("The reason was not written");
  await announceReasonsChanged(input.workspaceId, "production");
  return reason;
}

export async function updateReason(input: {
  workspaceId: string;
  reasonId: string;
  patch: { name?: string; active?: boolean; position?: number };
}) {
  const [reason] = await named(() =>
    db
      .update(productionReasonTable)
      .set({ ...input.patch, updatedAt: new Date() })
      .where(
        and(
          eq(productionReasonTable.id, input.reasonId),
          eq(productionReasonTable.workspaceId, input.workspaceId),
        ),
      )
      .returning(columns),
  );
  if (!reason) throw new HTTPException(404, { message: REASON_NOT_FOUND });
  await announceReasonsChanged(input.workspaceId, "production");
  return reason;
}

export async function deleteReason(input: {
  workspaceId: string;
  reasonId: string;
}): Promise<void> {
  await db.transaction(async (tx) => {
    const [reason] = await tx
      .select({ id: productionReasonTable.id })
      .from(productionReasonTable)
      .where(
        and(
          eq(productionReasonTable.id, input.reasonId),
          eq(productionReasonTable.workspaceId, input.workspaceId),
        ),
      )
      .for("update");
    if (!reason) throw new HTTPException(404, { message: REASON_NOT_FOUND });
    const [used] = await tx
      .select({ id: workOrderQuantityTable.id })
      .from(workOrderQuantityTable)
      .where(eq(workOrderQuantityTable.reasonId, reason.id))
      .limit(1);
    if (used) {
      throw new HTTPException(409, {
        message:
          "Pieces were reported with this reason. Switch it off instead.",
      });
    }
    await tx
      .delete(productionReasonTable)
      .where(eq(productionReasonTable.id, reason.id));
  });
  await announceReasonsChanged(input.workspaceId, "production");
}
