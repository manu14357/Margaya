import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createFloorOperator,
  removeFloorOperator,
  resetFloorOperatorPin,
  setFloorOperatorActive,
  updateFloorOperator,
} from "@/fetchers/floor-operator/floor-operators";
import { floorOperatorKeys } from "@/hooks/queries/floor-operator/floor-operator-keys";

// Operators are workspace members: this tab refreshes the operator list and
// the member lists itself; other tabs and admins hear it through the user
// socket's WORKSPACE_MEMBERS_UPDATED hint.

function useInvalidateOperators() {
  const queryClient = useQueryClient();
  return () => {
    for (const queryKey of [
      floorOperatorKeys.all,
      ["workspace-users"],
      ["active-workspace-users"],
      ["workspace-member"],
      // The lock screen list of a device left open in this browser.
      ["shared-devices"],
    ]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  };
}

function useOperatorMutation<TInput, TResult>(
  mutationFn: (input: TInput) => Promise<TResult>,
) {
  const invalidate = useInvalidateOperators();
  return useMutation({
    mutationFn,
    meta: { refreshTaskQueries: false },
    onSuccess: () => invalidate(),
  });
}

export function useCreateFloorOperator() {
  return useOperatorMutation(createFloorOperator);
}

export function useUpdateFloorOperator() {
  return useOperatorMutation(updateFloorOperator);
}

export function useResetFloorOperatorPin() {
  return useOperatorMutation(resetFloorOperatorPin);
}

export function useSetFloorOperatorActive() {
  return useOperatorMutation(setFloorOperatorActive);
}

export function useRemoveFloorOperator() {
  return useOperatorMutation(removeFloorOperator);
}
