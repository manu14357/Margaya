import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { isRefreshFailed, mayChangeRefreshFailed } from "@/lib/failed-refresh";
import { useOfflineTasks } from "@/lib/offline-tasks/runtime";

/** Whether something on screen could not be refreshed. */
function useRefreshFailed(): boolean {
  const cache = useQueryClient().getQueryCache();
  const failed = useRef(false);
  const subscribe = useCallback(
    (onChange: () => void) => {
      // Only queries that failed are looked at again: the cache reports
      // every load, and a page can hold hundreds.
      const known = new Set(cache.getAll().filter(isRefreshFailed));
      const update = () => {
        const next = [...known].some(isRefreshFailed);
        if (next === failed.current) return;
        failed.current = next;
        onChange();
      };
      update();
      return cache.subscribe((event) => {
        if (!mayChangeRefreshFailed(event)) return;
        const { query } = event;
        if (event.type !== "removed" && query.state.error !== null) {
          known.add(query);
        } else if (!known.delete(query)) {
          return;
        }
        update();
      });
    },
    [cache],
  );
  return useSyncExternalStore(subscribe, () => failed.current);
}

/**
 * Shown under the page's banners while something on screen is older than it
 * should be because a refresh failed. The page keeps what it has. While the
 * server can't be reached at all, the offline note says it instead.
 */
export function FailedRefreshNote() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const failed = useRefreshFailed();
  const { enabled, online } = useOfflineTasks();
  const [retrying, setRetrying] = useState(false);

  if (!failed || (enabled && !online)) return null;

  const retry = async () => {
    setRetrying(true);
    await queryClient.refetchQueries({ predicate: isRefreshFailed });
    setRetrying(false);
  };

  return (
    <div className="shrink-0 px-3 pt-3 print:hidden">
      <div
        role="status"
        data-slot="failed-refresh-note"
        className="flex items-center gap-x-3 rounded-lg border border-warning/40 bg-warning/8 px-3 py-1.5"
      >
        <p className="min-w-0 flex-1 text-sm">
          <span className="font-medium">
            {t("common:states.refreshFailed.title")}
          </span>{" "}
          <span className="text-muted-foreground">
            {t("common:states.refreshFailed.description")}
          </span>
        </p>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0 pointer-coarse:h-11"
          loading={retrying}
          onClick={() => void retry()}
        >
          <RefreshCw aria-hidden />
          {t("common:states.refreshFailed.retry")}
        </Button>
      </div>
    </div>
  );
}
