import { useMutation, useQueryClient } from "@tanstack/react-query";
import setIntakeReporterNote from "@/fetchers/intake/set-intake-reporter-note";
import { intakeQueryKeys } from "@/hooks/queries/intake/intake-query-keys";
import {
  applyIntakeItemToLists,
  invalidateIntakeQueries,
} from "./invalidate-intake-queries";

/** Saves the note for a request-form reporter; it sends no email. */
export function useSetIntakeReporterNote() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) =>
      setIntakeReporterNote(id, note),
    onSuccess: (item) => {
      queryClient.setQueryData(intakeQueryKeys.item(item.id), item);
      applyIntakeItemToLists(queryClient, item);
      invalidateIntakeQueries(queryClient, {
        projectId: item.projectId,
        taskId: item.taskId,
      });
    },
  });
}
