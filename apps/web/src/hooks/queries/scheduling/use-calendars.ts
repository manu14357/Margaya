import { useQuery } from "@tanstack/react-query";
import {
  getCalendars,
  getHolidays,
  getScheduleSettings,
} from "@/fetchers/scheduling/calendars";

// Under ["scheduling", workspaceId], the prefix a schedule hint refreshes.
export const calendarKeys = {
  calendars: (workspaceId: string) =>
    ["scheduling", workspaceId, "calendars"] as const,
  holidays: (workspaceId: string) =>
    ["scheduling", workspaceId, "holidays"] as const,
  settings: (workspaceId: string) =>
    ["scheduling", workspaceId, "settings"] as const,
};

export function useCalendars(workspaceId: string) {
  return useQuery({
    queryKey: calendarKeys.calendars(workspaceId),
    queryFn: () => getCalendars(workspaceId),
    enabled: Boolean(workspaceId),
  });
}

export function useHolidays(workspaceId: string) {
  return useQuery({
    queryKey: calendarKeys.holidays(workspaceId),
    queryFn: () => getHolidays(workspaceId),
    enabled: Boolean(workspaceId),
  });
}

export function useScheduleSettings(workspaceId: string) {
  return useQuery({
    queryKey: calendarKeys.settings(workspaceId),
    queryFn: () => getScheduleSettings(workspaceId),
    enabled: Boolean(workspaceId),
  });
}
