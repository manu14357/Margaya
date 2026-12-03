import { useQuery } from "@tanstack/react-query";
import { getImportRun } from "@/fetchers/import-run/import-run";
import { importRunQueryKeys } from "./import-run-query-keys";

const RUNNING_POLL_MS = 2_000;

/**
 * One import the user started. IMPORT_UPDATED on the user socket refreshes
 * it; it also polls every 2 s while it runs, in case the socket is down.
 */
export function useImportRun(id: string | null) {
  return useQuery({
    queryKey: importRunQueryKeys.detail(id ?? ""),
    queryFn: () => getImportRun(id ?? ""),
    enabled: Boolean(id),
    refetchInterval: (query) =>
      query.state.data?.status === "running" ? RUNNING_POLL_MS : false,
  });
}

export default useImportRun;
