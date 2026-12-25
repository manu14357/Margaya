import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

// Typed wrappers over the search and Today commands in
// src-tauri/src/search_window.rs and today_window.rs (camelCase serde).

export type SearchItem = {
  kind: string;
  id: string;
  title: string;
  key: string | null;
  context: string | null;
  path: string;
};

export type SearchGroup = {
  serverId: string;
  serverLabel: string;
  workspaceId: string;
  workspaceName: string;
  sections: { kind: string; items: SearchItem[] }[];
};

export type SearchOutcome = {
  groups: SearchGroup[];
  /** Labels of signed-in servers that couldn't be searched. */
  unavailable: string[];
};

export type TodayTask = {
  serverId: string;
  serverLabel: string;
  workspaceId: string;
  workspaceName: string;
  id: string;
  projectId: string;
  projectName: string | null;
  key: string | null;
  title: string;
  dueDate: string | null;
  overdue: boolean;
  priority: string | null;
  path: string;
};

export type TodayOutcome = { tasks: TodayTask[]; unavailable: string[] };

/** The person's own work in the manufacturing modules (work_items.rs). */
export type WorkItem = {
  serverId: string;
  serverLabel: string;
  workspaceId: string;
  workspaceName: string;
  id: string;
  kind: "operation" | "serviceJob" | "maintenanceOrder";
  /** The task behind a job or order. */
  taskId: string | null;
  number: string;
  title: string;
  detail: string | null;
  place: string | null;
  dueDate: string | null;
  late: boolean;
  /** Since when the person's own timer runs on it. */
  runningSince: string | null;
  path: string;
};

/** A running timer (timer_window.rs). */
export type RunningTimer = {
  serverId: string;
  serverLabel: string;
  workspaceId: string;
  id: string;
  number: string | null;
  title: string;
  detail: string | null;
  startedAt: string;
  /** A task's timer stops here; an operation's only opens. */
  canStop: boolean;
  path: string;
};

export const timerApi = {
  list: () =>
    invoke<{ timers: RunningTimer[]; unavailable: string[] }>("timers"),
  stop: (serverId: string, id: string) =>
    invoke<void>("timer_stop", { serverId, id }),
  open: (serverId: string, path: string) =>
    invoke<void>("timer_open", { serverId, path }),
  close: () => invoke<void>("close_timer"),
};

export const searchApi = {
  /**
   * Search `searchId`. Aborting `signal` stops it in the core, which drops
   * its requests to the servers; a newer search stops it too.
   */
  query: (query: string, searchId: number, signal?: AbortSignal) => {
    const cancel = () => {
      invoke<void>("search_cancel", { searchId }).catch(() => undefined);
    };
    signal?.addEventListener("abort", cancel, { once: true });
    return invoke<SearchOutcome>("search_query", { query, searchId }).finally(
      () => signal?.removeEventListener("abort", cancel),
    );
  },
  recent: () => invoke<SearchOutcome>("search_recent"),
  open: (serverId: string, path: string) =>
    invoke<void>("search_open", { serverId, path }),
  close: () => invoke<void>("close_search"),
};

export const todayApi = {
  tasks: () => invoke<TodayOutcome>("today_tasks"),
  work: () => invoke<{ items: WorkItem[] }>("today_work"),
  complete: (serverId: string, taskId: string, projectId: string) =>
    invoke<void>("today_complete", { serverId, taskId, projectId }),
  open: (serverId: string, path: string) =>
    invoke<void>("today_open", { serverId, path }),
  close: () => invoke<void>("close_today"),
};

/** The Rust core showed the window again. */
export function onShown(
  event: "search-shown" | "today-refresh" | "timer-shown",
  handler: () => void,
): Promise<UnlistenFn> {
  return listen(event, () => handler());
}

/** The Rust core hid the window. */
export function onHidden(
  event: "today-hidden" | "timer-hidden",
  handler: () => void,
): Promise<UnlistenFn> {
  return listen(event, () => handler());
}
