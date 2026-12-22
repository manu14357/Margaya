import { useQuery } from "@tanstack/react-query";
import getTaskAttachments from "@/fetchers/task-attachment/get-task-attachments";

export const taskAttachmentsQueryKey = (taskId: string) =>
  ["task-attachments", taskId] as const;

/** How often a 3D file being read is asked about, beside its live hint. */
const MODEL_POLL_MS = 5000;

/** Files attached through the task's Attachments panel, newest first. */
function useGetTaskAttachments(taskId: string) {
  return useQuery({
    queryKey: taskAttachmentsQueryKey(taskId),
    queryFn: () => getTaskAttachments(taskId),
    enabled: Boolean(taskId),
    refetchInterval: (query) =>
      query.state.data?.some(
        ({ model }) =>
          model?.status === "queued" || model?.status === "running",
      )
        ? MODEL_POLL_MS
        : false,
  });
}

export default useGetTaskAttachments;
