import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  importFailureModes,
  importGauges,
  type RecordImportInput,
} from "@/fetchers/module-help/module-import";
import { moduleSetupKeys } from "@/hooks/queries/module-help/use-module-setup";

export type ModuleImportKind = "gauges" | "failureModes";

const APP_OF: Record<ModuleImportKind, "quality" | "maintenance"> = {
  gauges: "quality",
  failureModes: "maintenance",
};

/**
 * Runs a module CSV import (dry run or commit). A commit refreshes the
 * module's queries (they start with its key) and its setup checklist.
 */
export function useModuleImport(workspaceId: string, kind: ModuleImportKind) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: RecordImportInput) =>
      kind === "gauges"
        ? importGauges(workspaceId, input)
        : importFailureModes(workspaceId, input),
    onSuccess: async (report) => {
      if (!report.committed) return;
      const appKey = APP_OF[kind];
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [appKey] }),
        queryClient.invalidateQueries({
          queryKey: moduleSetupKeys.one(workspaceId, appKey),
        }),
      ]);
    },
  });
}
