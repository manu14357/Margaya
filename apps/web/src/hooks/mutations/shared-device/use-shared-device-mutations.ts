import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createSharedDeviceSetupLink,
  enrollSharedDevice,
  removeSharedDeviceBadge,
  removeSharedDevicePin,
  revokeSharedDevice,
  type SharedDevicePinStatus,
  setSharedDeviceBadge,
  setSharedDevicePin,
  updateSharedDevice,
  updateSharedDeviceSettings,
} from "@/fetchers/shared-device/shared-devices";
import { sharedDeviceKeys } from "@/hooks/queries/shared-device/use-shared-devices";

// Device lists and PINs are settings no other client shows live, so a
// refetch of the caller's own copy is the whole cache story.

function useInvalidateDevices() {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: sharedDeviceKeys.all });
}

export function useUpdateSharedDeviceSettings() {
  const invalidate = useInvalidateDevices();
  return useMutation({
    mutationFn: updateSharedDeviceSettings,
    meta: { refreshTaskQueries: false },
    onSettled: () => invalidate(),
  });
}

export function useEnrollSharedDevice() {
  const invalidate = useInvalidateDevices();
  return useMutation({
    mutationFn: enrollSharedDevice,
    meta: { refreshTaskQueries: false },
    onSuccess: () => invalidate(),
  });
}

export function useUpdateSharedDevice() {
  const invalidate = useInvalidateDevices();
  return useMutation({
    mutationFn: updateSharedDevice,
    meta: { refreshTaskQueries: false },
    onSuccess: () => invalidate(),
  });
}

export function useCreateSharedDeviceSetupLink() {
  const invalidate = useInvalidateDevices();
  return useMutation({
    mutationFn: createSharedDeviceSetupLink,
    meta: { refreshTaskQueries: false },
    onSuccess: () => invalidate(),
  });
}

export function useRevokeSharedDevice() {
  const invalidate = useInvalidateDevices();
  return useMutation({
    mutationFn: revokeSharedDevice,
    meta: { refreshTaskQueries: false },
    onSuccess: () => invalidate(),
  });
}

function usePinMutation<T>(
  mutationFn: (input: T) => Promise<SharedDevicePinStatus>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    meta: { refreshTaskQueries: false },
    onSuccess: (status) => {
      queryClient.setQueryData(sharedDeviceKeys.pin, status);
    },
  });
}

export function useSetSharedDevicePin() {
  return usePinMutation(setSharedDevicePin);
}

export function useRemoveSharedDevicePin() {
  return usePinMutation<void>(() => removeSharedDevicePin());
}

export function useSetSharedDeviceBadge() {
  return usePinMutation(setSharedDeviceBadge);
}

export function useRemoveSharedDeviceBadge() {
  return usePinMutation<void>(() => removeSharedDeviceBadge());
}
