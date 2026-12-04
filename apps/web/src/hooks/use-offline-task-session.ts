import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import useAuth from "@/components/providers/auth-provider/hooks/use-auth";
import {
  startOfflineTasks,
  stopOfflineTasks,
} from "@/lib/offline-tasks/runtime";
import {
  isSharedDeviceBrowser,
  useSharedDeviceMode,
} from "@/lib/shared-device";

/**
 * Starts offline task work (kept projects, the outbox) for the signed-in
 * person, mounted once by the app shell. A shared device gets none: its
 * sessions switch people, and the next person must never see or send the
 * last one's offline work.
 */
export function useOfflineTaskSession() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const onDevice = useSharedDeviceMode();
  const userId = user?.id ?? null;

  useEffect(() => {
    if (!userId) return;
    void startOfflineTasks({
      userId,
      queryClient,
      sharedDevice: onDevice || isSharedDeviceBrowser(),
    });
  }, [onDevice, queryClient, userId]);

  useEffect(() => () => stopOfflineTasks(), []);
}
