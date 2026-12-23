import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import {
  type Acknowledged,
  activateItemMethod,
  type CopyItemMethodInput,
  type CreateItemMethodInput,
  copyItemMethod,
  createItemMethod,
  deleteItemMethod,
  type ItemMethodDetail,
  importItemMethodRows,
  type RunRollupInput,
  runItemCostRollup,
} from "@/fetchers/item-method/item-method";
import { itemMethodKeys } from "@/hooks/queries/item-method/use-item-methods";

// Writes to make methods. Every line, operation, step, tool and parameter
// write answers with the method's fresh detail, which goes straight into the
// cache; the lists, the exploded BOM and where-used refetch. Version changes
// (create, copy, activate, delete) can touch other items too (activation
// repoints parent lines), so they refresh every Items screen of the
// workspace. The API's socket hint does the same for other tabs.

function refreshMethodViews(queryClient: QueryClient, workspaceId: string) {
  const root = itemMethodKeys.all(workspaceId);
  for (const part of ["list", "bom", "used-in", "rollups"] as const) {
    void queryClient.invalidateQueries({ queryKey: [...root, part] });
  }
}

function refreshItems(queryClient: QueryClient, workspaceId: string) {
  void queryClient.invalidateQueries({ queryKey: ["items", workspaceId] });
}

/**
 * Runs one write that answers with the method detail:
 *   write.mutateAsync(() => addItemMethodLine(methodId, input))
 * Wrap it in usePreflight to handle warnings to acknowledge.
 */
export function useItemMethodWrite(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (send: () => Promise<ItemMethodDetail>) => send(),
    onSuccess: (detail) => {
      queryClient.setQueryData(
        itemMethodKeys.detail(workspaceId, detail.method.id),
        detail,
      );
      refreshMethodViews(queryClient, workspaceId);
    },
  });
}

/** A CSV import into a method; a written one refetches the method. */
export function useImportItemMethodRows(
  workspaceId: string,
  methodId: string,
  kind: "lines" | "operations",
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { csv: string; dryRun: boolean }) =>
      importItemMethodRows(methodId, kind, input),
    onSuccess: (report) => {
      if (!report.committed) return;
      void queryClient.invalidateQueries({
        queryKey: itemMethodKeys.detail(workspaceId, methodId),
      });
      refreshMethodViews(queryClient, workspaceId);
    },
  });
}

export function useCreateItemMethod(workspaceId: string, itemId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateItemMethodInput) =>
      createItemMethod(itemId, input),
    onSuccess: (detail) => {
      queryClient.setQueryData(
        itemMethodKeys.detail(workspaceId, detail.method.id),
        detail,
      );
      refreshItems(queryClient, workspaceId);
    },
  });
}

export function useCopyItemMethod(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      methodId,
      input,
    }: {
      methodId: string;
      input: CopyItemMethodInput;
    }) => copyItemMethod(methodId, input),
    onSuccess: (detail) => {
      queryClient.setQueryData(
        itemMethodKeys.detail(workspaceId, detail.method.id),
        detail,
      );
      refreshItems(queryClient, workspaceId);
    },
  });
}

export function useActivateItemMethod(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      methodId,
      acknowledgedWarnings,
    }: {
      methodId: string;
      acknowledgedWarnings?: Acknowledged;
    }) => activateItemMethod(methodId, acknowledgedWarnings),
    onSuccess: () => refreshItems(queryClient, workspaceId),
  });
}

export function useDeleteItemMethod(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      methodId,
      acknowledgedWarnings,
    }: {
      methodId: string;
      acknowledgedWarnings?: Acknowledged;
    }) => deleteItemMethod(methodId, acknowledgedWarnings),
    onSuccess: (_result, { methodId }) => {
      queryClient.removeQueries({
        queryKey: itemMethodKeys.detail(workspaceId, methodId),
      });
      refreshItems(queryClient, workspaceId);
    },
  });
}

export function useRunItemCostRollup(workspaceId: string, itemId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: RunRollupInput) => runItemCostRollup(itemId, input),
    onSuccess: (rollup) => {
      queryClient.setQueryData(
        itemMethodKeys.rollup(workspaceId, rollup.id),
        rollup,
      );
      void queryClient.invalidateQueries({
        queryKey: itemMethodKeys.rollups(workspaceId, itemId),
      });
    },
  });
}
