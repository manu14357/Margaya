import { useMutation, useQueryClient } from "@tanstack/react-query";
import { startJiraExportImport } from "@/fetchers/import-run/import-run";
import { importRunQueryKeys } from "@/hooks/queries/import-run/import-run-query-keys";
import { rememberStartedImport } from "@/lib/import-run/realtime";

/** Starts an import of a JSON or XML export (or its dry run). */
export function useStartJiraExportImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: startJiraExportImport,
    onSuccess: (run) => {
      rememberStartedImport(run.id);
      queryClient.setQueryData(importRunQueryKeys.detail(run.id), run);
      void queryClient.invalidateQueries({
        queryKey: importRunQueryKeys.list(run.projectId),
      });
    },
  });
}

export default useStartJiraExportImport;
