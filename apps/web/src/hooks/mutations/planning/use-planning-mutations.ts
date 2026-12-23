import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  applyPlanningActions,
  clearDemandForecast,
  convertPlannedOrders,
  decidePlanningActions,
  deletePlannedOrder,
  importDemandForecast,
  saveDemandForecast,
  startPlanningRun,
  type UpdateItemPlanning,
  type UpdatePlannedOrder,
  type UpdatePlanningSettings,
  updateItemPlanning,
  updatePlannedOrder,
  updatePlanningSettings,
} from "@/fetchers/planning/planning";
import { planningKeys } from "@/hooks/queries/planning/use-planning";

/** Every planning change; real orders made from suggestions refresh their apps too. */
export function usePlanningMutations(workspaceId: string) {
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: planningKeys.all(workspaceId) });
  const orders = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["production", workspaceId] }),
      queryClient.invalidateQueries({ queryKey: ["purchasing", workspaceId] }),
    ]);
  return {
    run: useMutation({
      mutationFn: () => startPlanningRun(workspaceId),
      onSettled: refresh,
    }),
    apply: useMutation({
      mutationFn: (ids: string[]) => applyPlanningActions(workspaceId, ids),
      onSettled: () => Promise.all([refresh(), orders()]),
    }),
    decide: useMutation({
      mutationFn: ({
        ids,
        decision,
      }: {
        ids: string[];
        decision: "dismissed" | "reopened";
      }) => decidePlanningActions(workspaceId, ids, decision),
      onSettled: refresh,
    }),
    updatePlanned: useMutation({
      mutationFn: ({ id, ...body }: UpdatePlannedOrder & { id: string }) =>
        updatePlannedOrder(workspaceId, id, body),
      onSettled: refresh,
    }),
    deletePlanned: useMutation({
      mutationFn: (id: string) => deletePlannedOrder(workspaceId, id),
      onSettled: refresh,
    }),
    convert: useMutation({
      mutationFn: (ids: string[]) => convertPlannedOrders(workspaceId, ids),
      onSettled: () => Promise.all([refresh(), orders()]),
    }),
    saveForecast: useMutation({
      mutationFn: (input: {
        itemId: string;
        siteId: string;
        cells: { week: string; quantity: string }[];
      }) =>
        saveDemandForecast(
          workspaceId,
          input.itemId,
          input.siteId,
          input.cells,
        ),
      onSettled: refresh,
    }),
    clearForecast: useMutation({
      mutationFn: (input: { itemId: string; siteId: string }) =>
        clearDemandForecast(workspaceId, input.itemId, input.siteId),
      onSettled: refresh,
    }),
    importForecast: useMutation({
      mutationFn: (csv: string) => importDemandForecast(workspaceId, csv),
      onSettled: refresh,
    }),
    settings: useMutation({
      mutationFn: (body: UpdatePlanningSettings) =>
        updatePlanningSettings(workspaceId, body),
      onSettled: refresh,
    }),
    itemPlanning: useMutation({
      mutationFn: (input: {
        itemId: string;
        siteId: string;
        body: UpdateItemPlanning;
      }) =>
        updateItemPlanning(workspaceId, input.itemId, input.siteId, input.body),
      onSettled: refresh,
    }),
  };
}
