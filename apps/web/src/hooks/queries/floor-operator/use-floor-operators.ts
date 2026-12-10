import { useQuery } from "@tanstack/react-query";
import { listFloorOperators } from "@/fetchers/floor-operator/floor-operators";
import { floorOperatorKeys } from "./floor-operator-keys";

export { floorOperatorKeys };

/** A workspace's floor operators (admins). */
export function useFloorOperators(
  workspaceId: string | undefined,
  enabled = true,
) {
  return useQuery({
    queryKey: floorOperatorKeys.workspace(workspaceId ?? ""),
    queryFn: () => listFloorOperators(workspaceId ?? ""),
    enabled: Boolean(workspaceId) && enabled,
  });
}
