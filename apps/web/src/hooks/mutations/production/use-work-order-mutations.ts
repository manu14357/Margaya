import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type AddOperationInput,
  addOrderOperation,
  type CreateOrderInput,
  type CreateSeriesInput,
  copyOrderMethod,
  createOrderSeries,
  createReason,
  createWorkOrder,
  type DuplicateOrderInput,
  deleteReason,
  deleteWorkOrder,
  duplicateWorkOrder,
  moveWorkOrder,
  type OrderRef,
  type ProductionSettings,
  type ReasonKind,
  releaseWorkOrders,
  removeOrderOperation,
  type SendBackInput,
  type StatusAction,
  type StatusColumnsInput,
  type StatusInput,
  saveOrderMethod,
  sendBackPieces,
  sortOrderOperations,
  type UpdateOperationInput,
  type UpdateOrderInput,
  type UpdateReasonInput,
  type UpdateSettingsInput,
  updateOrderOperation,
  updateProductionSettings,
  updateReason,
  updateStatusColumns,
  updateWorkOrder,
} from "@/fetchers/production/work-orders";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { itemMethodKeys } from "@/hooks/queries/item-method/use-item-methods";
import { workOrderKeys } from "@/hooks/queries/production/use-work-orders";

const WORK_ORDER_RECORD = "work_order";

/** An order moves its task, and some moves write stock: refresh all three. */
function useChanged(workspaceId: string) {
  const queryClient = useQueryClient();
  return (orderId?: string) => {
    for (const queryKey of [
      workOrderKeys.all(workspaceId),
      ["inventory", workspaceId],
      ["lots", workspaceId],
      ["tasks"],
      ["task"],
      ...(orderId ? [appRecordKeys.history(WORK_ORDER_RECORD, orderId)] : []),
    ]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  };
}

/** Creating orders and releasing several at once, from the list. */
export function useWorkOrderListMutations(workspaceId: string) {
  const changed = useChanged(workspaceId);
  const onSettled = () => changed();
  return {
    create: useMutation({
      mutationFn: (input: CreateOrderInput) =>
        createWorkOrder(workspaceId, input),
      onSettled,
    }),
    createSeries: useMutation({
      mutationFn: (input: CreateSeriesInput) =>
        createOrderSeries(workspaceId, input),
      onSettled,
    }),
    release: useMutation({
      mutationFn: (input: {
        orderIds: string[];
        acknowledgedWarnings?: string[];
      }) =>
        releaseWorkOrders(
          workspaceId,
          input.orderIds,
          input.acknowledgedWarnings,
        ),
      onSettled,
    }),
  };
}

/** Everything people do on one order's page. */
export function useWorkOrderMutations({ workspaceId, orderId }: OrderRef) {
  const changed = useChanged(workspaceId);
  const queryClient = useQueryClient();
  const param = { workspaceId, orderId };
  // Also after a refusal: someone else may have moved the order on.
  const onSettled = () => changed(orderId);
  return {
    update: useMutation({
      mutationFn: (input: UpdateOrderInput) => updateWorkOrder(param, input),
      onSettled,
    }),
    move: useMutation({
      mutationFn: ({
        action,
        input,
      }: {
        action: StatusAction;
        input: StatusInput;
      }) => moveWorkOrder(param, action, input),
      onSettled,
    }),
    remove: useMutation({
      mutationFn: (task: "keep" | "trash") => deleteWorkOrder(param, task),
    }),
    duplicate: useMutation({
      mutationFn: (input: DuplicateOrderInput) =>
        duplicateWorkOrder(param, input),
      onSettled,
    }),
    copyMethod: useMutation({
      mutationFn: () => copyOrderMethod(param),
      onSettled,
    }),
    saveMethod: useMutation({
      mutationFn: (acknowledgedWarnings?: string[]) =>
        saveOrderMethod(param, acknowledgedWarnings),
      onSettled: () => {
        onSettled();
        void queryClient.invalidateQueries({
          queryKey: itemMethodKeys.all(workspaceId),
        });
      },
    }),
    addOperation: useMutation({
      mutationFn: (input: AddOperationInput) => addOrderOperation(param, input),
      onSettled,
    }),
    updateOperation: useMutation({
      mutationFn: ({
        id,
        input,
      }: {
        id: string;
        input: UpdateOperationInput;
      }) => updateOrderOperation(param.workspaceId, id, input),
      onSettled,
    }),
    removeOperation: useMutation({
      mutationFn: (id: string) => removeOrderOperation(param.workspaceId, id),
      onSettled,
    }),
    sortOperations: useMutation({
      mutationFn: (ids: string[]) => sortOrderOperations(param, ids),
      onSettled,
    }),
    sendBack: useMutation({
      mutationFn: ({ id, input }: { id: string; input: SendBackInput }) =>
        sendBackPieces(param.workspaceId, id, input),
      onSettled,
    }),
  };
}

/** The Settings tab: the rules, the columns and the reasons. */
export function useProductionSettingsMutations(workspaceId: string) {
  const changed = useChanged(workspaceId);
  const queryClient = useQueryClient();
  const onSettled = () => changed();
  const settingsKey = workOrderKeys.settings(workspaceId);
  return {
    save: useMutation({
      mutationFn: (input: UpdateSettingsInput) =>
        updateProductionSettings(workspaceId, input),
      // A switch that only turns once the server answered gets pressed twice.
      onMutate: async (input) => {
        await queryClient.cancelQueries({ queryKey: settingsKey });
        const before =
          queryClient.getQueryData<ProductionSettings>(settingsKey);
        if (before) {
          queryClient.setQueryData(settingsKey, { ...before, ...input });
        }
        return { before };
      },
      onError: (_error, _input, context) => {
        if (context?.before) {
          queryClient.setQueryData(settingsKey, context.before);
        }
      },
      onSettled,
    }),
    saveColumns: useMutation({
      mutationFn: ({
        projectId,
        columns,
      }: { projectId: string } & StatusColumnsInput) =>
        updateStatusColumns(workspaceId, projectId, { columns }),
      onSettled,
    }),
    addReason: useMutation({
      mutationFn: (input: { kind: ReasonKind; name: string }) =>
        createReason(workspaceId, input),
      onSettled,
    }),
    updateReason: useMutation({
      mutationFn: ({ id, input }: { id: string; input: UpdateReasonInput }) =>
        updateReason(workspaceId, id, input),
      onSettled,
    }),
    deleteReason: useMutation({
      mutationFn: (id: string) => deleteReason(workspaceId, id),
      onSettled,
    }),
  };
}
