import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { MAINTENANCE_APP_KEY } from "./types";

/** Whether the Maintenance app is on; no other import, so anyone may use it. */
export function isMaintenanceAppOn(workspaceId: string): Promise<boolean> {
  return isWorkspaceAppEnabled(workspaceId, MAINTENANCE_APP_KEY);
}
