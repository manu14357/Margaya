import { useQuery } from "@tanstack/react-query";
import getTimeEntriesByTaskId from "@/fetchers/time-entry/get-time-entries";

/**
 * The task's time entries. Pass `enabled: false` while the project does not
 * track time: the API answers 403 then, so asking only fails.
 */
function useGetTimeEntriesByTaskId(
  taskId: string,
  { enabled = true }: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: ["time-entries", taskId],
    queryFn: () => getTimeEntriesByTaskId(taskId),
    enabled: !!taskId && enabled,
  });
}

export default useGetTimeEntriesByTaskId;
