import { useQuery } from "@tanstack/react-query";
import { listImportRuns } from "@/fetchers/import-run/import-run";
import { importRunQueryKeys } from "./import-run-query-keys";

/** The user's last imports into a project, newest first. */
export function useImportRuns(
  projectId: string,
  { enabled = true }: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: importRunQueryKeys.list(projectId),
    queryFn: () => listImportRuns(projectId),
    enabled: Boolean(projectId) && enabled,
  });
}

export default useImportRuns;
