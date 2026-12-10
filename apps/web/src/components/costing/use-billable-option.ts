import { useCostingSettings } from "@/hooks/queries/costing/use-costing";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useSharedDeviceMode } from "@/lib/shared-device";

/**
 * Whether time forms offer the billable flag (only while Costing is on) and
 * what new time starts as. The flag itself is not money, so anyone who logs
 * time may set it.
 */
export function useBillableOption(workspaceId: string | undefined) {
  const { isEnabled } = useWorkspaceApps(workspaceId);
  // A shared device can't read the costing settings; its time starts with the
  // workspace default, which the API applies.
  const onDevice = useSharedDeviceMode();
  const shown = isEnabled("costing") && !onDevice;
  const settings = useCostingSettings(workspaceId, shown);
  return {
    shown,
    defaultBillable: settings.data?.defaultBillable ?? false,
  };
}
