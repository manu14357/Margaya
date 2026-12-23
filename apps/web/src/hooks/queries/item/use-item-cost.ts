import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  clearItemCost,
  getItemCost,
  setItemCost,
} from "@/fetchers/item/item-cost";

// Under the items key, so a live change of the item reads the cost again.
const costKey = (workspaceId: string, itemId: string) =>
  ["items", workspaceId, "cost", itemId] as const;

export function useItemCost(workspaceId: string, itemId: string) {
  return useQuery({
    queryKey: costKey(workspaceId, itemId),
    queryFn: () => getItemCost(itemId),
  });
}

export function useSetItemCost(workspaceId: string, itemId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { unitCost: string; locked: boolean }) =>
      setItemCost(itemId, input),
    onSuccess: (cost) =>
      queryClient.setQueryData(costKey(workspaceId, itemId), cost),
  });
}

export function useClearItemCost(workspaceId: string, itemId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => clearItemCost(itemId),
    onSuccess: (cost) =>
      queryClient.setQueryData(costKey(workspaceId, itemId), cost),
  });
}
