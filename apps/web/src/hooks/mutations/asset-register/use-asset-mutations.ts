import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type CreateAssetInput,
  createAsset,
  createAssetReportLinks,
  deleteAsset,
  exportAssets,
  importAssets,
  setTaskAssets,
  type UpdateAssetInput,
  updateAsset,
} from "@/fetchers/asset-register/asset-register";
import { assetKeys } from "@/hooks/queries/asset-register/use-assets";
import { saveFile } from "@/lib/save-file";

export function useCreateAsset() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateAssetInput) => createAsset(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: assetKeys.all }),
  });
}

export function useUpdateAsset() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; json: UpdateAssetInput }) =>
      updateAsset(input.id, input.json),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: assetKeys.all }),
  });
}

export function useDeleteAsset() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteAsset(id),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: assetKeys.detail(id) });
      return queryClient.invalidateQueries({ queryKey: assetKeys.all });
    },
    // Board groups and filters by asset change with it.
    meta: { refreshTaskQueries: true },
  });
}

/** Replaces a task's linked assets and locations. */
export function useSetTaskAssets(taskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (assetIds: string[]) => setTaskAssets(taskId, assetIds),
    onSuccess: (items) => {
      queryClient.setQueryData(assetKeys.task(taskId), items);
      void queryClient.invalidateQueries({ queryKey: ["activities", taskId] });
      return queryClient.invalidateQueries({
        queryKey: assetKeys.all,
        predicate: (query) => query.queryKey[1] !== "task",
      });
    },
    meta: { refreshTaskQueries: true },
  });
}

export function useImportAssets(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { csv: string; dryRun: boolean }) =>
      importAssets(workspaceId, input.csv, input.dryRun),
    onSuccess: (result) => {
      if (result.applied) {
        return queryClient.invalidateQueries({ queryKey: assetKeys.all });
      }
    },
  });
}

export function useExportAssets() {
  return useMutation({
    mutationFn: async (workspaceId: string) => {
      const file = await exportAssets(workspaceId);
      saveFile(file.blob, file.fileName);
      return file.fileName;
    },
  });
}

export function useCreateAssetReportLinks() {
  return useMutation({
    mutationFn: (input: { projectId: string; assetIds: string[] }) =>
      createAssetReportLinks(input.projectId, input.assetIds),
  });
}
