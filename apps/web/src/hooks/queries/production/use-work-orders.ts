import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import {
  getMadeParts,
  getProductionSettings,
  getStatusColumns,
  getTaskOrder,
  getWorkOrder,
  listReasons,
  listWorkOrders,
  type ReasonKind,
  type WorkOrderQuery,
} from "@/fetchers/production/work-orders";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { useSharedDeviceMode } from "@/lib/shared-device";

// Every key starts with ["production", workspaceId], the prefix a production
// hint refreshes.
export const workOrderKeys = {
  all: (workspaceId: string) => ["production", workspaceId] as const,
  order: (workspaceId: string, orderId: string) =>
    ["production", workspaceId, "order", orderId] as const,
  settings: (workspaceId: string) =>
    ["production", workspaceId, "settings"] as const,
  columns: (workspaceId: string, projectId: string) =>
    ["production", workspaceId, "status-columns", projectId] as const,
  reasons: (workspaceId: string) =>
    ["production", workspaceId, "reasons"] as const,
};

export const WORK_ORDERS_PAGE = 50;

type ListFilter = Omit<WorkOrderQuery, "limit" | "offset">;

/** The list, a page at a time. */
export function useWorkOrderList(workspaceId: string, filter: ListFilter) {
  return useInfiniteQuery({
    queryKey: [...workOrderKeys.all(workspaceId), "orders", filter],
    queryFn: ({ pageParam }) =>
      listWorkOrders(workspaceId, {
        ...filter,
        limit: String(WORK_ORDERS_PAGE),
        offset: String(pageParam),
      } as WorkOrderQuery),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const shown = pages.reduce((sum, page) => sum + page.orders.length, 0);
      return last.orders.length > 0 && shown < last.total ? shown : undefined;
    },
    enabled: Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

/** One short list: a picker, or the orders of an item. */
export function useWorkOrderOptions(
  workspaceId: string,
  filter: ListFilter,
  { limit = 25, enabled = true }: { limit?: number; enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: [
      ...workOrderKeys.all(workspaceId),
      "order-options",
      filter,
      limit,
    ],
    queryFn: () =>
      listWorkOrders(workspaceId, {
        ...filter,
        limit: String(limit),
      } as WorkOrderQuery),
    enabled: Boolean(workspaceId) && enabled,
    placeholderData: keepPreviousData,
  });
}

export function useWorkOrder(workspaceId: string, orderId: string | null) {
  return useQuery({
    queryKey: workOrderKeys.order(workspaceId, orderId ?? ""),
    queryFn: () => getWorkOrder({ workspaceId, orderId: orderId ?? "" }),
    enabled: Boolean(workspaceId && orderId),
  });
}

/** Production is on, this person may see its orders, and it isn't a kiosk. */
export function useSeesWorkOrders(workspaceId: string) {
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const { canReadWorkOrders } = useWorkspacePermission();
  const onDevice = useSharedDeviceMode();
  return isEnabled("production") && canReadWorkOrders() && !onDevice;
}

/** The task's work order; null without one. Off while Production is. */
export function useTaskOrder(workspaceId: string, taskId: string) {
  const enabled = useSeesWorkOrders(workspaceId);
  return useQuery({
    queryKey: [...workOrderKeys.all(workspaceId), "task-order", taskId],
    queryFn: () => getTaskOrder(workspaceId, taskId),
    enabled: enabled && Boolean(taskId),
  });
}

/** The parts an order needs that are made here. */
export function useMadeParts(
  workspaceId: string,
  orderId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [...workOrderKeys.order(workspaceId, orderId), "made-parts"],
    queryFn: () => getMadeParts({ workspaceId, orderId }),
    enabled,
  });
}

export function useProductionSettings(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: workOrderKeys.settings(workspaceId),
    queryFn: () => getProductionSettings(workspaceId),
    enabled: Boolean(workspaceId) && enabled,
  });
}

export function useStatusColumns(
  workspaceId: string,
  projectId: string | null,
) {
  return useQuery({
    queryKey: workOrderKeys.columns(workspaceId, projectId ?? ""),
    queryFn: () => getStatusColumns(workspaceId, projectId ?? ""),
    enabled: Boolean(workspaceId && projectId),
  });
}

/** Scrap, rework and downtime reasons; all of them without a kind. */
export function useProductionReasons(
  workspaceId: string,
  kind?: ReasonKind,
  enabled = true,
) {
  return useQuery({
    queryKey: [...workOrderKeys.reasons(workspaceId), kind ?? "all"],
    queryFn: () => listReasons(workspaceId, kind),
    enabled: Boolean(workspaceId) && enabled,
  });
}
