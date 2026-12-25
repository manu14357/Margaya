import { useQuery } from "@tanstack/react-query";
import getLabelsByWorkspace from "@/fetchers/label/get-label-by-workspace";
import { workspaceWideRead } from "@/lib/workspace-wide-read";

function useGetLabelsByWorkspace(workspaceId: string) {
  return useQuery({
    enabled: Boolean(workspaceId),
    queryKey: ["labels", workspaceId],
    queryFn: ({ client }) =>
      workspaceWideRead(
        client,
        workspaceId,
        () => getLabelsByWorkspace({ workspaceId }),
        [],
      ),
  });
}

export default useGetLabelsByWorkspace;
