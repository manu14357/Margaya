import { useMutation, useQueryClient } from "@tanstack/react-query";
import revokeConnection from "@/fetchers/user/revoke-connection";
import { accountSecurityQueryKey } from "@/hooks/queries/user/use-account-security";

/** Disconnects one app the user connected over MCP or A2A. */
function useRevokeConnection() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (connectionId: string) => revokeConnection(connectionId),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: accountSecurityQueryKey }),
  });
}

export default useRevokeConnection;
