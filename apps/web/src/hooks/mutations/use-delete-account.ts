import { useMutation } from "@tanstack/react-query";
import { authClient } from "@/lib/auth-client";
import { notifyDesktopSignedOut } from "@/lib/desktop";
import { clearOfflineDocs } from "@/lib/offline-docs/offline-doc";
import { clearOfflineTasks } from "@/lib/offline-tasks/runtime";

export const SESSION_TOO_OLD = "SESSION_TOO_OLD";

function useDeleteAccount() {
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await authClient.deleteUser();

      if (error) {
        if (error.code === "SESSION_EXPIRED") {
          throw new Error(SESSION_TOO_OLD);
        }

        throw new Error(error.message || "Failed to delete account");
      }

      // The account and its sessions are gone: so is the desktop sign-in,
      // and the offline copies of its pages, boards and tasks.
      void clearOfflineDocs();
      void clearOfflineTasks();
      notifyDesktopSignedOut();
      return data;
    },
  });
}

export default useDeleteAccount;
