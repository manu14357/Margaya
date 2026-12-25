import { useQuery } from "@tanstack/react-query";
import { getBilling } from "@/fetchers/billing/get-billing";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { workspaceWideRead } from "@/lib/workspace-wide-read";

export function useGetBilling(workspaceId: string | undefined) {
  // Billing is not for a shared device; the API refuses it there.
  const onDevice = useSharedDeviceMode();
  return useQuery({
    queryKey: ["billing", workspaceId],
    queryFn: ({ client }) =>
      workspaceWideRead(
        client,
        workspaceId as string,
        () => getBilling(workspaceId as string),
        null,
      ),
    enabled: Boolean(workspaceId) && !onDevice,
  });
}
