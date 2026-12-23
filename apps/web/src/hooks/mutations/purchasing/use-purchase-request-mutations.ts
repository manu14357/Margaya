import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type CreatePurchaseRequestInput,
  createOrderFromRequest,
  createPurchaseRequest,
  type OrderFromRequestInput,
  setUpPurchaseRequests,
  type UpdatePurchasingSettingsInput,
  updatePurchasingSettings,
} from "@/fetchers/purchasing/requests";
import { purchasingSettingsKey } from "@/hooks/queries/purchasing/use-purchase-requests";

/** Everything Purchasing shows can follow from these, so all of it refetches. */
function usePurchasingChanged(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: ["purchasing", workspaceId] });
}

export function useUpdatePurchasingSettings(workspaceId: string) {
  const queryClient = useQueryClient();
  const changed = usePurchasingChanged(workspaceId);
  return useMutation({
    mutationFn: (input: UpdatePurchasingSettingsInput) =>
      updatePurchasingSettings(workspaceId, input),
    onSuccess: (settings) => {
      queryClient.setQueryData(purchasingSettingsKey(workspaceId), settings);
      void changed();
    },
  });
}

export function useSetUpPurchaseRequests(workspaceId: string) {
  const queryClient = useQueryClient();
  const changed = usePurchasingChanged(workspaceId);
  return useMutation({
    mutationFn: () => setUpPurchaseRequests(workspaceId),
    onSuccess: () => {
      // The new project also shows in the sidebar.
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      return changed();
    },
  });
}

export function useCreatePurchaseRequest(workspaceId: string) {
  const changed = usePurchasingChanged(workspaceId);
  return useMutation({
    mutationFn: (input: CreatePurchaseRequestInput) =>
      createPurchaseRequest(workspaceId, input),
    onSuccess: () => void changed(),
  });
}

export function useOrderFromRequest(workspaceId: string) {
  const changed = usePurchasingChanged(workspaceId);
  return useMutation({
    mutationFn: ({
      taskId,
      input,
    }: {
      taskId: string;
      input: OrderFromRequestInput;
    }) => createOrderFromRequest(workspaceId, taskId, input),
    // Refused because someone was first: the list then shows their order.
    onSettled: () => void changed(),
  });
}
