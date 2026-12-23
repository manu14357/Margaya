import { useQuery } from "@tanstack/react-query";
import {
  getMaintenanceReserved,
  listMaintenanceParts,
  type PartOwner,
} from "@/fetchers/maintenance/parts";

// Under the maintenance prefix: a MAINTENANCE_CHANGED hint (parts added,
// issued or voided) refreshes them with the rest (lib/workspace-realtime.ts).
export const maintenancePartKeys = {
  all: ["maintenance", "parts"] as const,
  list: (owner: PartOwner) =>
    ["maintenance", "parts", owner.kind, owner.id] as const,
  reserved: (workspaceId: string, itemId: string) =>
    ["maintenance", "reserved", workspaceId, itemId] as const,
};

export function useMaintenanceParts(owner: PartOwner, enabled = true) {
  return useQuery({
    queryKey: maintenancePartKeys.list(owner),
    queryFn: () => listMaintenanceParts(owner),
    enabled: enabled && Boolean(owner.id),
  });
}

/** What open maintenance orders still need of an item. */
export function useMaintenanceReserved(
  workspaceId: string,
  itemId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: maintenancePartKeys.reserved(workspaceId, itemId),
    queryFn: () => getMaintenanceReserved(workspaceId, itemId),
    enabled: enabled && Boolean(workspaceId && itemId),
  });
}
