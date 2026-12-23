import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  deleteHoliday,
  type HolidayList,
  putHoliday,
  type ScheduleSettings,
  type SiteCalendarInput,
  updateScheduleSettings,
  updateSiteCalendar,
  updateWorkspaceHours,
  type WorkingCalendars,
  type WorkspaceHoursInput,
} from "@/fetchers/scheduling/calendars";
import { calendarKeys } from "@/hooks/queries/scheduling/use-calendars";
import { scheduleKeys } from "@/hooks/queries/scheduling/use-schedule";
import { workspaceSettingsQueryKey } from "@/hooks/queries/workspace/use-workspace-settings";

/** Hours, days off and the rules of the plan. Each answer is the new state. */
export function useCalendarMutations(workspaceId: string) {
  const queryClient = useQueryClient();
  // The workspace's own settings page shows the same days and holidays.
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: scheduleKeys.all(workspaceId),
      }),
      queryClient.invalidateQueries({
        queryKey: workspaceSettingsQueryKey(workspaceId),
      }),
    ]);
  const calendars = {
    onSuccess: (data: WorkingCalendars) =>
      queryClient.setQueryData(calendarKeys.calendars(workspaceId), data),
    onSettled: refresh,
  };
  const holidays = {
    onSuccess: (data: HolidayList) =>
      queryClient.setQueryData(calendarKeys.holidays(workspaceId), data),
    onSettled: refresh,
  };
  return {
    workspaceHours: useMutation({
      mutationFn: (input: WorkspaceHoursInput) =>
        updateWorkspaceHours(workspaceId, input),
      ...calendars,
    }),
    siteCalendar: useMutation({
      mutationFn: ({
        siteId,
        ...input
      }: SiteCalendarInput & { siteId: string }) =>
        updateSiteCalendar(workspaceId, siteId, input),
      ...calendars,
    }),
    putHoliday: useMutation({
      mutationFn: (input: {
        day: string;
        name: string;
        siteId: string | null;
      }) => putHoliday(workspaceId, input),
      ...holidays,
    }),
    deleteHoliday: useMutation({
      mutationFn: (input: { day: string; siteId: string | null }) =>
        deleteHoliday(workspaceId, input),
      ...holidays,
    }),
    settings: useMutation({
      mutationFn: (input: Partial<ScheduleSettings>) =>
        updateScheduleSettings(workspaceId, input),
      onSuccess: (data) =>
        queryClient.setQueryData(calendarKeys.settings(workspaceId), data),
      onSettled: refresh,
    }),
  };
}
