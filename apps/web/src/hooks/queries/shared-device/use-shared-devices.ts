import { useQuery } from "@tanstack/react-query";
import {
  getSharedDeviceLockScreen,
  getSharedDevicePin,
  listSharedDevices,
} from "@/fetchers/shared-device/shared-devices";

export const sharedDeviceKeys = {
  all: ["shared-devices"] as const,
  workspace: (workspaceId: string) =>
    ["shared-devices", "workspace", workspaceId] as const,
  pin: ["shared-devices", "pin"] as const,
  lockScreen: ["shared-devices", "lock-screen"] as const,
};

/** A workspace's shared-device settings and devices (admins). */
export function useSharedDevices(workspaceId: string | undefined) {
  return useQuery({
    queryKey: sharedDeviceKeys.workspace(workspaceId ?? ""),
    queryFn: () => listSharedDevices(workspaceId ?? ""),
    enabled: Boolean(workspaceId),
  });
}

/** Whether the signed-in person set a PIN and a badge. */
export function useSharedDevicePin() {
  return useQuery({
    queryKey: sharedDeviceKeys.pin,
    queryFn: getSharedDevicePin,
  });
}

/** The lock screen of the device this browser is. */
export function useSharedDeviceLockScreen() {
  return useQuery({
    queryKey: sharedDeviceKeys.lockScreen,
    queryFn: getSharedDeviceLockScreen,
    retry: false,
    // People set PINs from their own devices; a lock screen left open
    // picks them up.
    refetchInterval: 60_000,
  });
}
