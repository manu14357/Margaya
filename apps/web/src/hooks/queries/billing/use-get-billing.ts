import { useQuery } from "@tanstack/react-query";
import { getBilling } from "@/fetchers/billing/get-billing";
import { useSharedDeviceMode } from "@/lib/shared-device";

export function useGetBilling(workspaceId: string | undefined) {
  // Billing is not for a shared device; the API refuses it there.
  const onDevice = useSharedDeviceMode();
  return useQuery({
    queryKey: ["billing", workspaceId],
    queryFn: () => getBilling(workspaceId as string),
    enabled: Boolean(workspaceId) && !onDevice,
  });
}
