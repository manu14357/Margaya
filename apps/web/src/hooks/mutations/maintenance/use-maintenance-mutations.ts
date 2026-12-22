import {
  hashKey,
  type QueryKey,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import {
  type CreateFailureModeInput,
  type CreateOrderInput,
  type CreatePlanInput,
  type CreateProcessInput,
  type CreateWorkCenterInput,
  createFailureMode,
  createFloorRequest,
  createOrder,
  createPlan,
  createProcess,
  createWorkCenter,
  deleteFailureMode,
  deleteOrder,
  deletePlan,
  deleteProcess,
  deleteWorkCenter,
  exportWorkCenters,
  type FloorRequestInput,
  generatePlanNow,
  importWorkCenters,
  setWorkCenterActive,
  type UpdateFailureModeInput,
  type UpdateOrderInput,
  type UpdatePlanInput,
  type UpdateProcessInput,
  type UpdateSettingsInput,
  type UpdateWorkCenterInput,
  updateFailureMode,
  updateMaintenanceSettings,
  updateOrder,
  updatePlan,
  updateProcess,
  updateWorkCenter,
} from "@/fetchers/maintenance/maintenance";
import { maintenanceKeys } from "@/hooks/queries/maintenance/use-maintenance";
import { maintenancePartKeys } from "@/hooks/queries/maintenance/use-maintenance-parts";
import { saveFile } from "@/lib/save-file";

// Every maintenance write refreshes the whole maintenance cache: orders move
// down states and KPIs, plans create orders, deletes free work centers.
// Orders are tasks too: those writes opt into the debounced task refresh.
const TASKS = { refreshTaskQueries: true } as const;

function useRefresh() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: maintenanceKeys.all });
}

// After a delete the record's own page is still open until it navigates:
// asking for the deleted record again would only answer 404, so its queries
// are marked stale and not asked again here.
function useRefreshWithout() {
  const queryClient = useQueryClient();
  return (gone: QueryKey[]) => {
    for (const queryKey of gone) {
      void queryClient.invalidateQueries({ queryKey, refetchType: "none" });
    }
    const hashes = new Set(gone.map((key) => hashKey(key)));
    return queryClient.invalidateQueries({
      queryKey: maintenanceKeys.all,
      predicate: (query) => !hashes.has(query.queryHash),
    });
  };
}

export function useCreateWorkCenter(workspaceId: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: CreateWorkCenterInput) =>
      createWorkCenter(workspaceId, input),
    onSuccess: refresh,
  });
}

export function useUpdateWorkCenter() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: { id: string; json: UpdateWorkCenterInput }) =>
      updateWorkCenter(input.id, input.json),
    onSuccess: refresh,
  });
}

export function useSetWorkCenterActive() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: { id: string; active: boolean }) =>
      setWorkCenterActive(input.id, input.active),
    onSuccess: refresh,
  });
}

export function useDeleteWorkCenter() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => deleteWorkCenter(id),
    onSuccess: refresh,
  });
}

export function useImportWorkCenters(workspaceId: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: { csv: string; dryRun: boolean }) =>
      importWorkCenters(workspaceId, input.csv, input.dryRun),
    onSuccess: (_data, input) => (input.dryRun ? undefined : refresh()),
  });
}

export function useExportWorkCenters() {
  return useMutation({
    mutationFn: async (workspaceId: string) => {
      const file = await exportWorkCenters(workspaceId);
      saveFile(file.blob, file.fileName);
      return file.fileName;
    },
  });
}

export function useCreateProcess(workspaceId: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: CreateProcessInput) =>
      createProcess(workspaceId, input),
    onSuccess: refresh,
  });
}

export function useUpdateProcess() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: { id: string; json: UpdateProcessInput }) =>
      updateProcess(input.id, input.json),
    onSuccess: refresh,
  });
}

export function useDeleteProcess() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => deleteProcess(id),
    onSuccess: refresh,
  });
}

export function useCreateFailureMode(workspaceId: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: CreateFailureModeInput) =>
      createFailureMode(workspaceId, input),
    onSuccess: refresh,
  });
}

export function useUpdateFailureMode() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: { id: string; json: UpdateFailureModeInput }) =>
      updateFailureMode(input.id, input.json),
    onSuccess: refresh,
  });
}

export function useDeleteFailureMode() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => deleteFailureMode(id),
    onSuccess: refresh,
  });
}

export function useUpdateMaintenanceSettings(workspaceId: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: UpdateSettingsInput) =>
      updateMaintenanceSettings(workspaceId, input),
    onSuccess: refresh,
  });
}

export function useCreateOrder() {
  const refresh = useRefresh();
  return useMutation({
    meta: TASKS,
    mutationFn: (input: CreateOrderInput) => createOrder(input),
    onSuccess: refresh,
  });
}

export function useCreateFloorRequest(workspaceId: string) {
  const refresh = useRefresh();
  return useMutation({
    meta: TASKS,
    mutationFn: (input: FloorRequestInput) =>
      createFloorRequest(workspaceId, input),
    onSuccess: refresh,
  });
}

export function useUpdateOrder() {
  const refresh = useRefresh();
  return useMutation({
    meta: TASKS,
    mutationFn: (input: { id: string; json: UpdateOrderInput }) =>
      updateOrder(input.id, input.json),
    onSuccess: refresh,
  });
}

export function useDeleteOrder() {
  const forget = useRefreshWithout();
  return useMutation({
    meta: TASKS,
    mutationFn: (id: string) => deleteOrder(id),
    onSuccess: (_, id) =>
      forget([
        maintenanceKeys.order(id),
        maintenancePartKeys.list({ kind: "order", id }),
      ]),
  });
}

export function useCreatePlan(workspaceId: string) {
  const refresh = useRefresh();
  return useMutation({
    meta: TASKS,
    mutationFn: (input: CreatePlanInput) => createPlan(workspaceId, input),
    onSuccess: refresh,
  });
}

export function useUpdatePlan() {
  const refresh = useRefresh();
  return useMutation({
    meta: TASKS,
    mutationFn: (input: { id: string; json: UpdatePlanInput }) =>
      updatePlan(input.id, input.json),
    onSuccess: refresh,
  });
}

export function useDeletePlan() {
  const forget = useRefreshWithout();
  return useMutation({
    mutationFn: (id: string) => deletePlan(id),
    onSuccess: (_, id) => forget([maintenanceKeys.plan(id)]),
  });
}

export function useGeneratePlanNow() {
  const refresh = useRefresh();
  return useMutation({
    meta: TASKS,
    mutationFn: (id: string) => generatePlanNow(id),
    onSuccess: refresh,
  });
}
