import { useQuery } from "@tanstack/react-query";
import getGithubIntegration from "@/fetchers/github-integration/get-github-integration";
import { useSharedDeviceMode } from "@/lib/shared-device";

function useGetGithubIntegration(projectId: string) {
  // Integration settings stay off a shared device (the API refuses them);
  // a task's links to issues still show (external links).
  const onDevice = useSharedDeviceMode();
  return useQuery({
    queryKey: ["github-integration", projectId],
    queryFn: () => getGithubIntegration(projectId),
    enabled: !!projectId && !onDevice,
  });
}

export default useGetGithubIntegration;
