import { useQuery } from "@tanstack/react-query";
import getGiteaIntegration from "@/fetchers/gitea-integration/get-gitea-integration";
import { useSharedDeviceMode } from "@/lib/shared-device";

function useGetGiteaIntegration(projectId: string) {
  // Integration settings stay off a shared device (the API refuses them);
  // a task's links to issues still show (external links).
  const onDevice = useSharedDeviceMode();
  return useQuery({
    queryKey: ["gitea-integration", projectId],
    queryFn: () => getGiteaIntegration(projectId),
    enabled: !!projectId && !onDevice,
  });
}

export default useGetGiteaIntegration;
