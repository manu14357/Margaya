import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  getTimeWeek,
  getTimeWeeks,
  getWaitingWeeks,
  type WeeksQuery,
} from "@/fetchers/people/time-weeks";

export const timeWeekKeys = {
  all: (workspaceId: string) => ["people", workspaceId, "weeks"] as const,
};

export function useTimeWeek(
  workspaceId: string,
  userId: string | undefined,
  weekStart: string,
) {
  return useQuery({
    queryKey: [...timeWeekKeys.all(workspaceId), userId, weekStart],
    queryFn: () => getTimeWeek(workspaceId, userId ?? "", weekStart),
    enabled: Boolean(userId),
  });
}

export function useTimeWeeks(workspaceId: string, query: WeeksQuery) {
  return useQuery({
    queryKey: [...timeWeekKeys.all(workspaceId), "list", query],
    queryFn: () => getTimeWeeks(workspaceId, query),
    placeholderData: keepPreviousData,
  });
}

export function useWaitingWeeks(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: [...timeWeekKeys.all(workspaceId), "waiting"],
    queryFn: () => getWaitingWeeks(workspaceId),
    enabled,
  });
}
