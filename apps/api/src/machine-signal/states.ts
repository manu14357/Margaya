import { and, eq, inArray } from "drizzle-orm";
import db from "../database";
import { type MachineState, machineSourceTable } from "../database/schema";
import { MAINTENANCE_APP_KEY } from "../maintenance/types";
import { workspaceAppEnabledCondition } from "../workspace-app/gate";

export type MachineNow = { state: MachineState; since: Date | null };

/**
 * What the machines of a workspace do now, by work center, for other
 * screens: the floor, the wallboard and the scoreboard. Work centers without
 * a source, and workspaces without Maintenance, have none.
 */
export async function machineStates(
  workspaceId: string,
  workCenterIds?: readonly string[],
): Promise<Map<string, MachineNow>> {
  if (workCenterIds?.length === 0) return new Map();
  const rows = await db
    .select({
      workCenterId: machineSourceTable.workCenterId,
      state: machineSourceTable.state,
      since: machineSourceTable.stateSince,
    })
    .from(machineSourceTable)
    .where(
      and(
        eq(machineSourceTable.workspaceId, workspaceId),
        eq(machineSourceTable.active, true),
        workCenterIds
          ? inArray(machineSourceTable.workCenterId, [...workCenterIds])
          : undefined,
        workspaceAppEnabledCondition(
          MAINTENANCE_APP_KEY,
          machineSourceTable.workspaceId,
        ),
      ),
    );
  return new Map(rows.map(({ workCenterId, ...now }) => [workCenterId, now]));
}
