import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type AdoptInput,
  adoptLocations,
  type CreateKanbanInput,
  type CreateLocationInput,
  createKanban,
  createLocation,
  createStorageType,
  deleteKanban,
  deleteLocation,
  deleteStorageType,
  importOpeningStock,
  type OpeningImportInput,
  renameStorageType,
  requestRefill,
  type StockSettingsInput,
  type UpdateKanbanInput,
  type UpdateLocationInput,
  updateKanban,
  updateLocation,
  updateStockSettings,
} from "@/fetchers/inventory/stock";

// Writes of the stock screens. They refresh everything under the module's
// prefix: a change here shows on the list, the item, the location and the
// pickers. Errors stay with the caller, which words them.

function useRefresh(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: ["inventory", workspaceId] });
}

export function useUpdateStockSettings(workspaceId: string, itemId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: { siteId: string; patch: StockSettingsInput }) =>
      updateStockSettings(workspaceId, itemId, input.siteId, input.patch),
    onSuccess: refresh,
  });
}

export function useImportOpeningStock(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: OpeningImportInput) =>
      importOpeningStock(workspaceId, input),
    onSuccess: (report) => {
      if (report.committed) void refresh();
    },
  });
}

/** Locations live in the asset register too, so its lists refresh as well. */
function useLocationRefresh(workspaceId: string) {
  const queryClient = useQueryClient();
  const refresh = useRefresh(workspaceId);
  return () => {
    void queryClient.invalidateQueries({ queryKey: ["assets"] });
    return refresh();
  };
}

export function useCreateLocation(workspaceId: string) {
  const refresh = useLocationRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: CreateLocationInput) =>
      createLocation(workspaceId, input),
    onSuccess: refresh,
  });
}

export function useUpdateLocation(workspaceId: string) {
  const refresh = useLocationRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: { binId: string; patch: UpdateLocationInput }) =>
      updateLocation(workspaceId, input.binId, input.patch),
    onSuccess: refresh,
  });
}

export function useDeleteLocation(workspaceId: string) {
  const queryClient = useQueryClient();
  const refresh = useLocationRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: { binId: string; keepInRegister: boolean }) =>
      deleteLocation(workspaceId, input.binId, input.keepInRegister),
    onSuccess: (_result, { binId }) => {
      // Its page is still open for a moment: asking again would answer 404.
      queryClient.removeQueries({
        queryKey: ["inventory", workspaceId, "location", binId],
      });
      return refresh();
    },
  });
}

export function useAdoptLocations(workspaceId: string) {
  const refresh = useLocationRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: AdoptInput) => adoptLocations(workspaceId, input),
    onSuccess: refresh,
  });
}

export function useSaveKanban(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (
      input:
        | { id: null; card: CreateKanbanInput }
        | { id: string; patch: UpdateKanbanInput },
    ) =>
      input.id === null
        ? createKanban(workspaceId, input.card)
        : updateKanban(workspaceId, input.id, input.patch),
    onSuccess: refresh,
  });
}

export function useDeleteKanban(workspaceId: string) {
  const queryClient = useQueryClient();
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (id: string) => deleteKanban(workspaceId, id),
    onSuccess: (_result, id) => {
      queryClient.removeQueries({
        queryKey: ["inventory", workspaceId, "kanban-card", id],
      });
      return refresh();
    },
  });
}

export function useRequestRefill(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: { id: string; key: string }) =>
      requestRefill(workspaceId, input.id, input.key),
    onSuccess: refresh,
  });
}

/** The list of storage types; a rename reaches locations and rules too. */
export function useStorageTypeActions(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return {
    create: useMutation({
      mutationFn: (name: string) => createStorageType(workspaceId, name),
      onSuccess: refresh,
    }),
    rename: useMutation({
      mutationFn: (input: { typeId: string; name: string }) =>
        renameStorageType(workspaceId, input.typeId, input.name),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (typeId: string) => deleteStorageType(workspaceId, typeId),
      onSuccess: refresh,
    }),
  };
}
