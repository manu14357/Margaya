import { useMutation, useQueryClient } from "@tanstack/react-query";
import { startGithubImport } from "@/fetchers/import-run/import-run";
import { importRunQueryKeys } from "@/hooks/queries/import-run/import-run-query-keys";
import { rememberStartedImport } from "@/lib/import-run/realtime";

/** Starts a GitHub issue import (or its dry run) and seeds the run's query. */
export function useStartGithubImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: startGithubImport,
    onSuccess: (run) => {
      rememberStartedImport(run.id);
      queryClient.setQueryData(importRunQueryKeys.detail(run.id), run);
      void queryClient.invalidateQueries({
        queryKey: importRunQueryKeys.list(run.projectId),
      });
    },
  });
}

export default useStartGithubImport;
