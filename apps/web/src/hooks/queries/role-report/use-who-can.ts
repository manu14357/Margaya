import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getWhoCanReport } from "@/fetchers/role-report/who-can";

export const whoCanKeys = {
  all: (workspaceId: string) => ["who-can", workspaceId] as const,
  permission: (workspaceId: string, permission: string) =>
    [...whoCanKeys.all(workspaceId), permission] as const,
};

/** The "who can do X" report; idle until a permission is picked. */
export function useWhoCan(workspaceId: string, permission: string | null) {
  return useQuery({
    queryKey: whoCanKeys.permission(workspaceId, permission ?? ""),
    queryFn: () => getWhoCanReport(workspaceId, permission ?? ""),
    enabled: Boolean(workspaceId && permission),
    placeholderData: keepPreviousData,
  });
}
