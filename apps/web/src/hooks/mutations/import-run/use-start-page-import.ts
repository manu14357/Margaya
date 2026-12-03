import { useMutation, useQueryClient } from "@tanstack/react-query";
import { startPageImport } from "@/fetchers/import-run/import-run";
import { importRunQueryKeys } from "@/hooks/queries/import-run/import-run-query-keys";
import { rememberStartedImport } from "@/lib/import-run/realtime";

/** Starts a page import (or its dry run) and seeds the run's query. */
export function useStartPageImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: startPageImport,
    onSuccess: (run) => {
      rememberStartedImport(run.id);
      queryClient.setQueryData(importRunQueryKeys.detail(run.id), run);
      void queryClient.invalidateQueries({
        queryKey: importRunQueryKeys.list(run.projectId),
      });
    },
  });
}

export default useStartPageImport;
