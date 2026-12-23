import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type CreateTaskFromRecordInput,
  createTaskFromRecord,
  exportRecordList,
  linkRecordTask,
  type RecordRef,
  unlinkRecordTask,
} from "@/fetchers/app-record/app-record";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { saveFile } from "@/lib/save-file";

function useInvalidateRecord(ref: RecordRef) {
  const queryClient = useQueryClient();
  return (taskId?: string) => {
    void queryClient.invalidateQueries({
      queryKey: appRecordKeys.record(ref.recordType, ref.recordId),
    });
    if (taskId) {
      void queryClient.invalidateQueries({
        queryKey: appRecordKeys.task(taskId),
      });
    }
  };
}

export function useLinkRecordTask(ref: RecordRef) {
  const invalidate = useInvalidateRecord(ref);
  return useMutation({
    mutationFn: (taskId: string) => linkRecordTask(ref, taskId),
    onSuccess: (_result, taskId) => invalidate(taskId),
  });
}

export function useUnlinkRecordTask(ref: RecordRef) {
  const invalidate = useInvalidateRecord(ref);
  return useMutation({
    mutationFn: (taskId: string) => unlinkRecordTask(ref, taskId),
    onSuccess: (_result, taskId) => invalidate(taskId),
  });
}

export function useCreateTaskFromRecord(ref: RecordRef) {
  const invalidate = useInvalidateRecord(ref);
  return useMutation({
    mutationFn: (input: CreateTaskFromRecordInput) =>
      createTaskFromRecord(ref, input),
    // A new task changes the project's board and lists.
    meta: { refreshTaskQueries: true },
    onSuccess: (task) => invalidate(task.taskId),
  });
}

export function useExportRecordList() {
  return useMutation({
    mutationFn: async (input: {
      workspaceId: string;
      recordType: string;
      query?: Record<string, string>;
    }) => {
      const file = await exportRecordList(
        input.workspaceId,
        input.recordType,
        input.query,
      );
      saveFile(file.blob, file.fileName);
      return { fileName: file.fileName, truncated: file.truncated };
    },
  });
}
