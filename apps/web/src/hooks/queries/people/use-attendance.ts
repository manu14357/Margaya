import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  type AttendanceQuery,
  getAttendance,
  getAttendanceHistory,
  getAttendanceNow,
  getAttendanceWeek,
  getClock,
  type WeekQuery,
} from "@/fetchers/people/attendance";

/** Who is in changes without anybody here doing anything: a shift runs out. */
const NOW_REFRESH_MS = 60_000;

// Every key starts with ["people", workspaceId], the prefix a people hint
// refreshes.
export const attendanceKeys = {
  all: (workspaceId: string) => ["people", workspaceId, "attendance"] as const,
  clock: (workspaceId: string) =>
    ["people", workspaceId, "attendance", "clock"] as const,
};

export function useClock(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: attendanceKeys.clock(workspaceId),
    queryFn: () => getClock(workspaceId),
    enabled: Boolean(workspaceId) && enabled,
  });
}

export function useAttendanceNow(workspaceId: string, departmentId?: string) {
  return useQuery({
    queryKey: [...attendanceKeys.all(workspaceId), "now", departmentId ?? ""],
    queryFn: () => getAttendanceNow(workspaceId, departmentId),
    placeholderData: keepPreviousData,
    refetchInterval: NOW_REFRESH_MS,
  });
}

export function useAttendance(
  workspaceId: string,
  query: AttendanceQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: [...attendanceKeys.all(workspaceId), "list", query],
    queryFn: () => getAttendance(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useAttendanceWeek(workspaceId: string, query: WeekQuery) {
  return useQuery({
    queryKey: [...attendanceKeys.all(workspaceId), "week", query],
    queryFn: () => getAttendanceWeek(workspaceId, query),
    placeholderData: keepPreviousData,
  });
}

export function useAttendanceHistory(
  workspaceId: string,
  attendanceId: string | null,
) {
  return useQuery({
    queryKey: [...attendanceKeys.all(workspaceId), "history", attendanceId],
    queryFn: () => getAttendanceHistory(workspaceId, attendanceId ?? ""),
    enabled: attendanceId !== null,
  });
}
