import { windowId } from "@margaya/libs";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import authorizeDesktopSignIn from "@/fetchers/desktop/authorize-desktop-sign-in";
import { getApiUrl } from "@/fetchers/get-api-url";
import { agentKeys } from "@/hooks/queries/ai/use-agents";
import { floorOperatorKeys } from "@/hooks/queries/floor-operator/floor-operator-keys";
import { taskDraftQueryKeys } from "@/hooks/queries/task-draft/task-draft-query-keys";
import { userPreferencesQueryKey } from "@/hooks/use-preferences-sync";
import { handleAgentUserMessage } from "@/lib/ai/agent-realtime";
import { authClient } from "@/lib/auth-client";
import { linkDesktopSession } from "@/lib/desktop";
import { handleFeedbackUserMessage } from "@/lib/feedback-realtime";
import { handleHomeUserMessage } from "@/lib/home-realtime";
import { handleImportRunUserMessage } from "@/lib/import-run/realtime";
import {
  playForNotification,
  syncDesktopSoundMute,
} from "@/lib/notification-sound/notify";
import { installAudioUnlock } from "@/lib/notification-sound/player";
import { onWake, reconnectDelay } from "@/lib/realtime-reconnect";
import {
  SESSION_ENDED_CLOSE_CODE,
  stillSignedIn,
} from "@/lib/realtime-session";
import { handleRecordUserMessage } from "@/lib/record-files/realtime";
import { onSignOut } from "@/lib/sign-out";
import { handleTaskExportUserMessage } from "@/lib/task-export/realtime";
import { invalidateTaskQueries } from "@/lib/task-query/cache";
import {
  type AuthStoreRefresh,
  handleWorkspaceUserMessage,
} from "@/lib/workspace-realtime";

// Better Auth's session and organization stores refetch when their signal
// atoms are notified (the same calls its own client makes after an update).
const authStoreRefresh: AuthStoreRefresh = {
  session: () => authClient.$store.notify("$sessionSignal"),
  workspaces: () => {
    authClient.$store.notify("$listOrg");
    authClient.$store.notify("$activeOrgSignal");
  },
};

export function getUserWsUrl() {
  const base = getApiUrl("ws");
  const wsBase = base.replace(/^http/, "ws");
  return `${wsBase}/user?windowId=${encodeURIComponent(windowId)}`;
}

const WS_PING_INTERVAL_MS = 30_000;

/**
 * Maintains a user-scoped WebSocket connection for receiving user-targeted
 * real-time events (e.g. NOTIFICATION_CREATED). Invalidates TanStack Query
 * caches as needed, so no polling is required.
 */
export function useUserWebSocket() {
  const queryClient = useQueryClient();
  const { data: session } = authClient.useSession();
  useEffect(() => {
    if (!session?.user?.id) return;
    const userId: string = session.user.id;
    // Audio may only start after a click or key press on the page.
    installAudioUnlock();
    // The desktop app plays the sound with its own notifications.
    const stopMuteSync = syncDesktopSoundMute();
    // Signed in inside a desktop window: sign the app in too, or it shows no
    // notifications and no badge (a no-op in a browser or once it is).
    void linkDesktopSession(authorizeDesktopSignIn);

    // A previous session's delayed socket events must not control this session.
    let disposed = false;
    let activeSocket: WebSocket | null = null;
    let retries = 0;
    // A dropped socket missed messages: catch up when it opens again.
    let dropped = false;
    let retryTimeout: ReturnType<typeof setTimeout> | null = null;
    let pingInterval: ReturnType<typeof setInterval> | null = null;

    function clearPing() {
      if (pingInterval !== null) {
        clearInterval(pingInterval);
        pingInterval = null;
      }
    }

    function connect() {
      if (disposed) return;
      retryTimeout = null;
      const url = getUserWsUrl();
      const ws = new WebSocket(url);
      activeSocket = ws;

      ws.onopen = () => {
        if (disposed || activeSocket !== ws) return;
        retries = 0;
        if (dropped) {
          dropped = false;
          // Notifications, agent runs, drafts, members and more may have
          // changed meanwhile; only queries on screen refetch.
          void queryClient.invalidateQueries();
        }
        clearPing();
        pingInterval = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping" }));
          }
        }, WS_PING_INTERVAL_MS);
      };

      ws.onmessage = (event) => {
        if (disposed || activeSocket !== ws) return;
        try {
          const message = JSON.parse(event.data as string) as {
            type?: string;
            workspaceId?: string;
            userId?: string;
            projectId?: string;
            taskId?: string;
            notificationType?: string | null;
            reply?: boolean;
            needsInput?: boolean;
            quiet?: boolean;
            originWindowId?: string | null;
          };
          // New rows, and state changed elsewhere (another tab, a snooze
          // ending): the inbox pages, counts and the dropdown refetch.
          if (
            message.type === "NOTIFICATION_CREATED" ||
            message.type === "NOTIFICATIONS_UPDATED"
          ) {
            queryClient.invalidateQueries({ queryKey: ["notifications"] });
          }
          // Only live arrivals sound: a reconnect's catch-up refetches
          // silently.
          if (message.type === "NOTIFICATION_CREATED") {
            void playForNotification(message);
          }
          // My preferences changed on another tab or device (focus mode,
          // quiet hours, theme...): fetch them; the sync applies them.
          if (
            message.type === "PREFERENCES_UPDATED" &&
            message.originWindowId !== windowId
          ) {
            queryClient.invalidateQueries({
              queryKey: userPreferencesQueryKey,
            });
          }
          if (message.type === "SUBSCRIPTION_UPDATED") {
            if (message.taskId) {
              queryClient.invalidateQueries({
                queryKey: ["task-subscription", message.taskId],
              });
            }
            // Subscribed views and "Your work" follow my subscriptions.
            void invalidateTaskQueries(queryClient);
          }
          // My access to a restricted project changed: project lists,
          // favourites, recents and task queries refetch.
          if (message.type === "PROJECT_ACCESS_CHANGED") {
            for (const queryKey of [
              ["projects"],
              ["favorites"],
              ["recent-visits"],
              ["project-access"],
              ["project-rights"],
              ["project-audience"],
            ]) {
              queryClient.invalidateQueries({ queryKey });
            }
            void invalidateTaskQueries(queryClient);
            // A board that stopped polling because the project was out of
            // reach loads again once I may see it; healthy boards stay put.
            if (message.projectId) {
              queryClient.invalidateQueries({
                queryKey: ["tasks", message.projectId],
                exact: true,
                predicate: (query) => query.state.status === "error",
              });
            }
          }
          if (message.type === "FAVORITES_UPDATED") {
            queryClient.invalidateQueries({
              queryKey: message.workspaceId
                ? ["favorites", message.workspaceId]
                : ["favorites"],
            });
          }
          // My drafts changed (here or in another tab): lists, the sidebar
          // count and an open draft refresh.
          if (message.type === "DRAFTS_UPDATED") {
            queryClient.invalidateQueries({
              queryKey: message.workspaceId
                ? taskDraftQueryKeys.workspace(message.workspaceId)
                : taskDraftQueryKeys.all(),
            });
          }
          // Someone joined, left or changed role, or an agent was added or
          // removed: member lists, pickers, @mentions and my own role refetch.
          if (message.type === "WORKSPACE_MEMBERS_UPDATED") {
            for (const queryKey of [
              ["workspace-users"],
              ["active-workspace-users"],
              ["workspace-member"],
              ["workspace", "full"],
              // My role and permissions: one request answers both.
              ["workspace-capabilities"],
              ["project-rights"],
              ["project-audience"],
              agentKeys.all,
              // Floor operators are members too (Shared devices settings).
              floorOperatorKeys.all,
            ]) {
              queryClient.invalidateQueries({ queryKey });
            }
          }
          // Stickies, quick links and Home widgets; this tab's own echo is
          // skipped.
          handleHomeUserMessage(queryClient, message, windowId);
          // My exports: the history refreshes; ready or failed ones toast.
          handleTaskExportUserMessage(queryClient, message);
          // My imports: the run refreshes; a finished one refreshes what it
          // wrote and toasts in the tab that started it.
          handleImportRunUserMessage(queryClient, message);
          // Agent runs and approvals (Agent Desk, approval cards).
          handleAgentUserMessage(queryClient, message);
          // Instance admins: the Feedback page's summary and list.
          handleFeedbackUserMessage(queryClient, message);
          // Files, fields, tags and comments on app records.
          handleRecordUserMessage(queryClient, message);
          // Shared workspace data: profiles, the workspace, projects,
          // labels, workspace views, favorites and recents.
          handleWorkspaceUserMessage(queryClient, message, {
            currentUserId: userId,
            refresh: authStoreRefresh,
          });
        } catch {
          // Ignore malformed messages
        }
      };

      ws.onclose = (event) => {
        if (disposed || activeSocket !== ws) return;
        clearPing();
        activeSocket = null;
        dropped = true;
        const reconnect = () => {
          if (disposed) return;
          retryTimeout = setTimeout(connect, reconnectDelay(retries));
          retries += 1;
        };
        // The session this socket opened with ended: reconnect only if this
        // tab is still signed in (a signed-out tab goes to the sign-in page).
        if (event.code === SESSION_ENDED_CLOSE_CODE) {
          void stillSignedIn().then((signedIn) => {
            if (signedIn) reconnect();
          });
          return;
        }
        reconnect();
      };
    }

    function dispose() {
      disposed = true;
      clearPing();
      if (retryTimeout !== null) {
        clearTimeout(retryTimeout);
      }
      activeSocket?.close();
    }

    // Close before the session ends, so no reconnect races the sign-out.
    const stopOnSignOut = onSignOut(dispose);
    // Back in view or online: reconnect now rather than after the backoff.
    const stopWake = onWake(() => {
      if (disposed || retryTimeout === null) return;
      clearTimeout(retryTimeout);
      connect();
    });
    connect();

    return () => {
      stopMuteSync();
      stopWake();
      stopOnSignOut();
      dispose();
    };
  }, [session?.user?.id, queryClient]);
}
