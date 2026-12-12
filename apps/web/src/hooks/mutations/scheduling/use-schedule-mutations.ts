import { useMutation, useQueryClient } from "@tanstack/react-query";
import { updateWorkOrder } from "@/fetchers/production/work-orders";
import {
  type Assignment,
  type CreateAssignment,
  copyStaffing,
  createAssignment,
  type Deadline,
  deleteAssignment,
  getWhatIf,
  publishPlan,
  runPlan,
  type SchedulePlan,
  type StaffingBoard,
  type UpdateAssignment,
  type UpdatePlanOperation,
  updateAssignment,
  updatePlanOperation,
  updatePlanOrder,
} from "@/fetchers/scheduling/schedule";
import { scheduleKeys } from "@/hooks/queries/scheduling/use-schedule";

/** What planners change about the plan itself. */
export function usePlanMutations(workspaceId: string) {
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: scheduleKeys.all(workspaceId) });
  const production = () =>
    queryClient.invalidateQueries({ queryKey: ["production", workspaceId] });
  const plans = [...scheduleKeys.all(workspaceId), "plan"];

  /** Shows an order's new date at once; a refusal puts the old one back. */
  const patchOrder = async (
    orderId: string,
    patch: Partial<SchedulePlan["orders"][number]>,
  ) => {
    await queryClient.cancelQueries({ queryKey: plans });
    const before = queryClient.getQueriesData<SchedulePlan>({
      queryKey: plans,
    });
    queryClient.setQueriesData<SchedulePlan>(
      { queryKey: plans },
      (plan) =>
        plan && {
          ...plan,
          orders: plan.orders.map((order) =>
            order.id === orderId ? { ...order, ...patch } : order,
          ),
        },
    );
    return () => {
      for (const [key, data] of before) queryClient.setQueryData(key, data);
    };
  };

  return {
    run: useMutation({
      mutationFn: () => runPlan(workspaceId),
      onSettled: refresh,
    }),
    publish: useMutation({
      mutationFn: (workCenterIds?: string[]) =>
        publishPlan(workspaceId, workCenterIds),
      onSettled: () => Promise.all([refresh(), production()]),
    }),
    operation: useMutation({
      mutationFn: ({
        operationId,
        ...input
      }: UpdatePlanOperation & { operationId: string }) =>
        updatePlanOperation(workspaceId, operationId, input),
      onSettled: refresh,
    }),
    deadline: useMutation({
      mutationFn: ({
        orderId,
        deadline,
      }: {
        orderId: string;
        deadline: Deadline;
      }) => updatePlanOrder(workspaceId, orderId, { deadline }),
      onMutate: ({ orderId, deadline }) => patchOrder(orderId, { deadline }),
      onError: (_error, _input, undo) => undo?.(),
      onSettled: refresh,
    }),
    dueDate: useMutation({
      mutationFn: ({
        orderId,
        dueDate,
      }: {
        orderId: string;
        dueDate: string | null;
      }) => updateWorkOrder({ workspaceId, orderId }, { dueDate }),
      onMutate: ({ orderId, dueDate }) => patchOrder(orderId, { dueDate }),
      onError: (_error, _input, undo) => undo?.(),
      onSettled: () => Promise.all([refresh(), production()]),
    }),
    whatIf: useMutation({
      mutationFn: (orderId: string) => getWhatIf(workspaceId, orderId),
    }),
  };
}

/** Who stands where. Changes show at once and come back on a refusal. */
export function useStaffingMutations(workspaceId: string) {
  const queryClient = useQueryClient();
  const key = scheduleKeys.staffing(workspaceId);
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: scheduleKeys.all(workspaceId) });

  const patch = async (change: (rows: Assignment[]) => Assignment[]) => {
    await queryClient.cancelQueries({ queryKey: key });
    const before = queryClient.getQueriesData<StaffingBoard>({ queryKey: key });
    queryClient.setQueriesData<StaffingBoard>(
      { queryKey: key },
      (board) => board && { ...board, assignments: change(board.assignments) },
    );
    return () => {
      for (const [at, data] of before) queryClient.setQueryData(at, data);
    };
  };

  return {
    create: useMutation({
      mutationFn: (input: CreateAssignment) =>
        createAssignment(workspaceId, input),
      onSettled: refresh,
    }),
    update: useMutation({
      mutationFn: ({ id, ...input }: UpdateAssignment & { id: string }) =>
        updateAssignment(workspaceId, id, input),
      onMutate: ({ id, acknowledgedWarnings: _, ...input }) =>
        patch((rows) =>
          rows.map((row) => (row.id === id ? { ...row, ...input } : row)),
        ),
      onError: (_error, _input, undo) => undo?.(),
      onSettled: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) => deleteAssignment(workspaceId, id),
      onMutate: (id) => patch((rows) => rows.filter((row) => row.id !== id)),
      onError: (_error, _input, undo) => undo?.(),
      onSettled: refresh,
    }),
    copy: useMutation({
      mutationFn: (input: Parameters<typeof copyStaffing>[1]) =>
        copyStaffing(workspaceId, input),
      onSettled: refresh,
    }),
  };
}
