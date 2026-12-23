import { useParams } from "@tanstack/react-router";
import { authClient } from "@/lib/auth-client";

function useActiveWorkspace() {
  const { data: activeOrganization, error } =
    authClient.useActiveOrganization();
  const { data: organizations, isPending: isOrganizationsPending } =
    authClient.useListOrganizations();
  const { workspaceId } = useParams({
    strict: false,
    select: (params) => ({
      workspaceId:
        "workspaceId" in params && typeof params.workspaceId === "string"
          ? params.workspaceId
          : undefined,
    }),
  });

  const workspaceFromRoute = workspaceId
    ? organizations?.find((organization) => organization.id === workspaceId)
    : undefined;
  const workspace = workspaceFromRoute ?? activeOrganization;
  const isLoading =
    (!!workspaceId && isOrganizationsPending && !workspaceFromRoute) ||
    (!workspace && !error);

  return {
    data: workspace,
    error,
    isLoading,
    // The address names a workspace and the list that holds it is on its way.
    // Unlike isLoading, always ends once the list has answered.
    isResolvingRoute: !!workspaceId && isOrganizationsPending && !workspace,
    isError: !!error,
  };
}

export default useActiveWorkspace;
