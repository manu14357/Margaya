// The Planning app's door to the shared platform frame.

import { sql } from "drizzle-orm";
import { publishEvent } from "../events";
import type { Transaction } from "../utils/posting";
import {
  isWorkspaceAppEnabled,
  requireWorkspaceApp,
} from "../workspace-app/gate";
import {
  PLANNING_APP_KEY,
  PLANNING_CHANGED_EVENT,
  type PlanningChangedEvent,
} from "./types";

/** Route middleware: 403 APP_DISABLED while the Planning app is off. */
export const requirePlanningApp = () => requireWorkspaceApp(PLANNING_APP_KEY);

export function isPlanningAppOn(workspaceId: string): Promise<boolean> {
  return isWorkspaceAppEnabled(workspaceId, PLANNING_APP_KEY);
}

/** After the commit: tells open screens to refetch. */
export function publishPlanningChange(event: PlanningChangedEvent) {
  return publishEvent(PLANNING_CHANGED_EVENT, event);
}

const WAIT_FOR_OTHER = "20s";

/**
 * The one planning lock of a workspace, held to the end of the transaction:
 * a run's save, and every person's change to planned orders and actions,
 * take it, so they never interleave. Waits a while for the other one.
 */
export async function lockPlanning(tx: Transaction, workspaceId: string) {
  const key = sql`hashtextextended(${`planning:${workspaceId}`}, 0)`;
  await tx.execute(sql.raw(`set local lock_timeout = '${WAIT_FOR_OTHER}'`));
  await tx.execute(sql`select pg_advisory_xact_lock(${key})`);
  await tx.execute(sql.raw("set local lock_timeout = default"));
}
