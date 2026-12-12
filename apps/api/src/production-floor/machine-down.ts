import { and, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { workCenterTable } from "../database/schema";
import { downWorkCenterIds } from "../maintenance/down-state";
import { getSettings } from "../maintenance/failure-modes";
import { createOrder } from "../maintenance/orders";
import { MAINTENANCE_APP_KEY } from "../maintenance/types";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";

// Someone at the machine says it is down (E-7). It raises the same "down"
// maintenance order a floor report raises, in the request project, so the
// floor refuses new work there, the plan leaves it out and the maintenance
// people are told, until that order is completed or cancelled. The floor
// right (work_order:report) is enough: an operator need not see the request
// project, and the answer names nothing of it.

// pg_advisory_xact_lock class for one work center's "mark down": two
// people pressing at once must raise one order, not two.
const MACHINE_DOWN_LOCK = 1588;

export async function markMachineDown(input: {
  workspaceId: string;
  workCenterId: string;
  userId: string;
  note: string;
  failureModeId?: string | null;
}): Promise<{ workCenterId: string; down: true; alreadyDown: boolean }> {
  const { workspaceId, workCenterId, userId } = input;
  if (!(await isWorkspaceAppEnabled(workspaceId, MAINTENANCE_APP_KEY))) {
    throw new HTTPException(409, {
      message:
        "Machines are marked down through the Maintenance app, which is off in this workspace.",
    });
  }
  const [center] = await db
    .select({ id: workCenterTable.id, name: workCenterTable.name })
    .from(workCenterTable)
    .where(
      and(
        eq(workCenterTable.id, workCenterId),
        eq(workCenterTable.workspaceId, workspaceId),
        eq(workCenterTable.active, true),
      ),
    )
    .limit(1);
  if (!center) {
    throw new HTTPException(404, { message: "Work center not found" });
  }
  if ((await downWorkCenterIds(workspaceId, [center.id])).has(center.id)) {
    return { workCenterId: center.id, down: true, alreadyDown: true };
  }
  const { requestProjectId } = await getSettings(workspaceId);
  if (!requestProjectId) {
    throw new HTTPException(409, {
      message:
        "Nobody can be told yet: pick a project for floor requests in the Maintenance settings.",
    });
  }
  const note = input.note.trim();
  // The lock is held until the order is written (createOrder commits on its
  // own connection first), so a second press waits and then sees it down.
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(${MACHINE_DOWN_LOCK}, hashtext(${center.id}))`,
    );
    // Down already: pressing it again, or a second person, adds nothing.
    if ((await downWorkCenterIds(workspaceId, [center.id])).has(center.id)) {
      return {
        workCenterId: center.id,
        down: true as const,
        alreadyDown: true,
      };
    }
    await createOrder({
      workspaceId,
      projectId: requestProjectId,
      userId,
      input: {
        title: `${center.name} · ${note}`.slice(0, 200),
        description: note,
        impact: "down",
        workCenterId: center.id,
        source: "reactive",
        severity: "support_required",
        suspectedFailureModeId: input.failureModeId ?? null,
      },
      fromFloor: true,
    });
    return { workCenterId: center.id, down: true as const, alreadyDown: false };
  });
}
