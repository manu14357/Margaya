import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  type AddCostInput,
  addOrderCost,
  getDashboard,
  getOrderCost,
  getRecord,
  listRecords,
  listWorkInProgress,
  priceOrder,
  removeOrderCost,
  saveRecord,
  signRecord,
} from "@/fetchers/production/costs";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";

// Every key starts with ["production", workspaceId], the prefix a production
// hint refreshes.
const keys = {
  cost: (workspaceId: string, orderId: string) =>
    ["production", workspaceId, "order-cost", orderId] as const,
  records: (workspaceId: string, orderId: string) =>
    ["production", workspaceId, "order-records", orderId] as const,
  dashboard: (workspaceId: string) =>
    ["production", workspaceId, "dashboard"] as const,
};

/** Amounts: call it only for people with cost:read. */
export function useOrderCost(workspaceId: string, orderId: string) {
  return useQuery({
    queryKey: keys.cost(workspaceId, orderId),
    queryFn: () => getOrderCost({ workspaceId, orderId }),
  });
}

export function useOrderRecords(workspaceId: string, orderId: string) {
  return useQuery({
    queryKey: keys.records(workspaceId, orderId),
    queryFn: () => listRecords({ workspaceId, orderId }),
  });
}

/** A saved version; null reads nothing. */
export function useOrderRecord(
  workspaceId: string,
  orderId: string,
  version: number | null,
) {
  return useQuery({
    queryKey: [...keys.records(workspaceId, orderId), version],
    queryFn: () => getRecord({ workspaceId, orderId }, version ?? 0),
    enabled: version !== null,
  });
}

export function useProductionDashboard(workspaceId: string, days: number) {
  return useQuery({
    queryKey: [...keys.dashboard(workspaceId), days],
    queryFn: () => getDashboard(workspaceId, days),
    placeholderData: keepPreviousData,
  });
}

export function useWorkInProgress(workspaceId: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: [...keys.dashboard(workspaceId), "work-in-progress"],
    queryFn: ({ pageParam }) => listWorkInProgress(workspaceId, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      last.more
        ? pages.reduce((sum, page) => sum + page.orders.length, 0)
        : undefined,
    enabled,
  });
}

/** Costs by hand and the production record of one order. */
export function useCostMutations(workspaceId: string, orderId: string) {
  const queryClient = useQueryClient();
  const param = { workspaceId, orderId };
  // Also after a refusal: someone else may have moved the order on.
  const onSettled = () => {
    void queryClient.invalidateQueries({
      queryKey: ["production", workspaceId],
    });
    void queryClient.invalidateQueries({
      queryKey: appRecordKeys.history("work_order", orderId),
    });
  };
  return {
    add: useMutation({
      mutationFn: (input: AddCostInput) => addOrderCost(param, input),
      onSettled,
    }),
    remove: useMutation({
      mutationFn: (costId: string) => removeOrderCost(param, costId),
      onSettled,
    }),
    price: useMutation({ mutationFn: () => priceOrder(param), onSettled }),
    save: useMutation({
      mutationFn: (input: Parameters<typeof saveRecord>[1]) =>
        saveRecord(param, input),
      onSettled,
    }),
    sign: useMutation({
      mutationFn: (input: { version: number; step: "review" | "confirm" }) =>
        signRecord(param, input.version, input.step),
      onSettled,
    }),
  };
}
