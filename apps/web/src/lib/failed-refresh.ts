import type { Query, QueryCacheNotifyEvent } from "@tanstack/react-query";
import { isFinalError } from "@/lib/http-error";

// A refresh in the background can fail while older data is on screen. The
// page then keeps showing what it has, and one note in the app shell says so
// (components/common/failed-refresh-note.tsx). Without this every list would
// swap its rows for an error box, and an open form would lose its text.

/**
 * Called when a query failed: with data on screen it stays a success, and
 * only `error` tells that the refresh did not come through. A record that is
 * gone or closed to the reader stays an error, as does "load more", which
 * says so in its own place, and a query that asks for it with
 * `meta: { showsRefreshErrors: true }` because it has its own note.
 */
export function keepShownData(query: Query, error: unknown): void {
  if (
    query.state.data === undefined ||
    query.state.fetchMeta?.fetchMore ||
    query.meta?.showsRefreshErrors ||
    isFinalError(error)
  ) {
    return;
  }
  query.setState({ status: "success" });
}

/** On screen, with data its last refresh could not renew. */
export function isRefreshFailed(query: Query): boolean {
  return (
    query.state.status === "success" &&
    query.state.error !== null &&
    query.state.data !== undefined &&
    query.isActive()
  );
}

/** Whether what happened can change the answer of `isRefreshFailed`. */
export function mayChangeRefreshFailed(event: QueryCacheNotifyEvent): boolean {
  if (event.type === "updated") {
    return event.action.type !== "failed" && event.action.type !== "invalidate";
  }
  return (
    event.type === "observerAdded" ||
    event.type === "observerRemoved" ||
    event.type === "removed"
  );
}
