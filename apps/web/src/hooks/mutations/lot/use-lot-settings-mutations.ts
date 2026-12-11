import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type ItemLotSettings,
  type SaveLotPropertiesInput,
  saveLotProperties,
  type UpdateItemLotSettingsInput,
  type UpdateLotSettingsInput,
  updateItemLotSettings,
  updateLotSettings,
} from "@/fetchers/lot/settings";
import { lotSettingsKeys } from "@/hooks/queries/lot/use-lot-settings";

// Errors stay with the caller, which shows them by the field.

export function useUpdateLotSettings(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateLotSettingsInput) =>
      updateLotSettings(workspaceId, input),
    onSuccess: (settings) => {
      queryClient.setQueryData(lotSettingsKeys.settings(workspaceId), settings);
      void queryClient.invalidateQueries({ queryKey: ["lots", workspaceId] });
    },
  });
}

export function useItemLotSettingsActions(workspaceId: string, itemId: string) {
  const queryClient = useQueryClient();
  const saved = (settings: ItemLotSettings) => {
    queryClient.setQueryData(
      lotSettingsKeys.item(workspaceId, itemId),
      settings,
    );
    // What forms ask for a new lot of this item.
    void queryClient.invalidateQueries({
      queryKey: ["lots", workspaceId, "item-lots", itemId],
    });
  };
  return {
    update: useMutation({
      mutationFn: (input: UpdateItemLotSettingsInput) =>
        updateItemLotSettings(workspaceId, itemId, input),
      onSuccess: saved,
    }),
    saveProperties: useMutation({
      mutationFn: (input: SaveLotPropertiesInput) =>
        saveLotProperties(workspaceId, itemId, input),
      onSuccess: saved,
    }),
  };
}
