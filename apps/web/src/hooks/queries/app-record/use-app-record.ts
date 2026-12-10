import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  getRecordHistory,
  listRecordTasks,
  listTaskRecords,
  type RecordRef,
} from "@/fetchers/app-record/app-record";

// One prefix per record, so a link, unlink or new task refreshes its panel
// and history with one invalidation; one per task for its linked records.
export const appRecordKeys = {
  all: ["app-record"] as const,
  record: (recordType: string, recordId: string) =>
    ["app-record", "record", recordType, recordId] as const,
  tasks: (recordType: string, recordId: string) =>
    ["app-record", "record", recordType, recordId, "tasks"] as const,
  history: (recordType: string, recordId: string) =>
    ["app-record", "record", recordType, recordId, "history"] as const,
  task: (taskId: string) => ["app-record", "task", taskId] as const,
};

export function useRecordTasks(ref: RecordRef, enabled = true) {
  return useQuery({
    queryKey: appRecordKeys.tasks(ref.recordType, ref.recordId),
    queryFn: () => listRecordTasks(ref),
    enabled:
      enabled && Boolean(ref.workspaceId && ref.recordType && ref.recordId),
  });
}

export function useRecordHistory(ref: RecordRef, enabled = true) {
  return useInfiniteQuery({
    queryKey: appRecordKeys.history(ref.recordType, ref.recordId),
    queryFn: ({ pageParam }) => getRecordHistory(ref, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled:
      enabled && Boolean(ref.workspaceId && ref.recordType && ref.recordId),
  });
}

export function useTaskRecords(
  workspaceId: string | undefined,
  taskId: string | undefined,
  enabled = true,
) {
  return useQuery({
    queryKey: appRecordKeys.task(taskId ?? ""),
    queryFn: () => listTaskRecords(workspaceId ?? "", taskId ?? ""),
    enabled: enabled && Boolean(workspaceId && taskId),
  });
}
