import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  approveTimeWeek,
  approveTimeWeeks,
  correctWeekEntry,
  returnTimeWeek,
  submitTimeWeek,
  withdrawTimeWeek,
} from "@/fetchers/people/time-weeks";
import { invalidateTimeEntries } from "@/hooks/mutations/time-entry/invalidate-time-entries";

export function useTimeWeekMutations(workspaceId: string) {
  const queryClient = useQueryClient();
  const onSuccess = () => {
    void queryClient.invalidateQueries({ queryKey: ["people", workspaceId] });
    // Time on a task says whether its week is signed.
    void queryClient.invalidateQueries({ queryKey: ["time-entries"] });
  };
  return {
    submit: useMutation({
      mutationFn: (input: { weekStart: string; note: string | null }) =>
        submitTimeWeek(workspaceId, input),
      onSuccess,
    }),
    withdraw: useMutation({
      mutationFn: (weekId: string) => withdrawTimeWeek({ workspaceId, weekId }),
      onSuccess,
    }),
    approve: useMutation({
      mutationFn: (weekId: string) => approveTimeWeek({ workspaceId, weekId }),
      onSuccess,
    }),
    approveAll: useMutation({
      mutationFn: (weekIds: string[]) => approveTimeWeeks(workspaceId, weekIds),
      onSuccess,
    }),
    giveBack: useMutation({
      mutationFn: (input: {
        weekId: string;
        status: "submitted" | "approved";
        reason: string;
      }) =>
        returnTimeWeek(
          { workspaceId, weekId: input.weekId },
          input.status,
          input.reason,
        ),
      onSuccess,
    }),
    correct: useMutation({
      mutationFn: (input: {
        timeEntryId: string;
        taskId: string;
        seconds: number;
        reason: string;
      }) =>
        correctWeekEntry(
          { workspaceId, timeEntryId: input.timeEntryId },
          { seconds: input.seconds, reason: input.reason },
        ),
      onSuccess: (_, { taskId }) => {
        onSuccess();
        invalidateTimeEntries(queryClient, [taskId]);
      },
    }),
  };
}
