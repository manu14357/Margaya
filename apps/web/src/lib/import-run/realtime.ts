import type { QueryClient } from "@tanstack/react-query";
import i18n from "i18next";
import { getImportRun } from "@/fetchers/import-run/import-run";
import { cycleQueryKeys } from "@/hooks/queries/cycle/cycle-query-keys";
import { importRunQueryKeys } from "@/hooks/queries/import-run/import-run-query-keys";
import { moduleQueryKeys } from "@/hooks/queries/module/module-query-keys";
import { pageQueryKeys } from "@/hooks/queries/page/page-query-keys";
import { toast } from "@/lib/toast";

// IMPORT_UPDATED arrives on the user socket of the person who started an
// import, in every session they have open: on progress and when it ends.
// Each one refreshes the run. A real import that ends also refreshes what
// it wrote, and gets one toast in the tab that started it, unless a dialog
// in that tab is showing the run already.

type ImportMessage = {
  type?: string;
  projectId?: string | null;
  runId?: string | null;
  kind?: string | null;
  dryRun?: boolean | null;
  status?: string | null;
};

export type ImportNotifier = {
  completed: (runId: string) => void;
  failed: (runId: string) => void;
};

const startedHere = new Set<string>();
const watched = new Set<string>();

/** Called by the start mutations: this tab may toast when the run ends. */
export function rememberStartedImport(runId: string) {
  startedHere.add(runId);
}

/** A dialog shows this run itself; returns how to stop watching. */
export function watchImportRun(runId: string) {
  watched.add(runId);
  return () => {
    watched.delete(runId);
  };
}

function refreshImported(
  queryClient: Pick<QueryClient, "invalidateQueries">,
  projectId: string,
  kind: string | null | undefined,
) {
  if (kind === "pages") {
    void queryClient.invalidateQueries({
      queryKey: pageQueryKeys.list(projectId),
    });
    return;
  }
  for (const queryKey of [
    ["tasks", projectId],
    ["project", projectId],
    ["labels"],
    cycleQueryKeys.all(projectId),
    moduleQueryKeys.all(projectId),
  ]) {
    void queryClient.invalidateQueries({ queryKey });
  }
}

/** Returns a handler that reports whether it handled the message type. */
export function createImportRunMessageHandler(notify: ImportNotifier) {
  // A reconnect or a duplicate broadcast must not toast twice.
  const notified = new Set<string>();

  return (
    queryClient: Pick<QueryClient, "invalidateQueries">,
    message: ImportMessage,
  ): boolean => {
    if (message.type !== "IMPORT_UPDATED") return false;
    const { runId, projectId, status } = message;
    if (!runId) return true;
    void queryClient.invalidateQueries({
      queryKey: importRunQueryKeys.detail(runId),
    });
    if (status !== "completed" && status !== "failed") return true;
    if (projectId) {
      void queryClient.invalidateQueries({
        queryKey: importRunQueryKeys.list(projectId),
      });
    }
    if (message.dryRun !== false) return true;
    // A failed import may have written part of its work.
    if (projectId) refreshImported(queryClient, projectId, message.kind);
    if (!startedHere.has(runId) || watched.has(runId)) return true;
    if (notified.has(runId)) return true;
    notified.add(runId);
    startedHere.delete(runId);
    if (status === "completed") notify.completed(runId);
    else notify.failed(runId);
    return true;
  };
}

const toastNotifier: ImportNotifier = {
  completed: () => {
    toast.success(i18n.t("settings:tasksImportExport.runs.toast.completed"));
  },
  failed: (runId) => {
    void getImportRun(runId)
      .catch(() => null)
      .then((run) => {
        toast.error(
          i18n.t("settings:tasksImportExport.runs.toast.failed", {
            reason:
              run?.error ||
              i18n.t("settings:tasksImportExport.runs.failedUnknown"),
          }),
        );
      });
  },
};

export const handleImportRunUserMessage =
  createImportRunMessageHandler(toastNotifier);
