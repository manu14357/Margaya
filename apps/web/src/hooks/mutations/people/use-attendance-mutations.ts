import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type AddHoursInput,
  addHours,
  type ClockInput,
  type CorrectHoursInput,
  clockIn,
  clockOut,
  correctHours,
  restoreHours,
  reviewHours,
  voidHours,
} from "@/fetchers/people/attendance";
import { attendanceKeys } from "@/hooks/queries/people/use-attendance";

/** Clocks the person in or out; the answer is how their clock stands. */
export function useClockMutation(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ to, ...input }: ClockInput & { to: "in" | "out" }) =>
      to === "in" ? clockIn(workspaceId, input) : clockOut(workspaceId, input),
    onSuccess: async (clock) => {
      await queryClient.cancelQueries({
        queryKey: attendanceKeys.clock(workspaceId),
      });
      queryClient.setQueryData(attendanceKeys.clock(workspaceId), clock);
    },
    // Also after a refusal: the clock on the screen was out of date.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["people", workspaceId] }),
  });
}

export function useAttendanceMutations(workspaceId: string) {
  const queryClient = useQueryClient();
  const onSuccess = () =>
    void queryClient.invalidateQueries({ queryKey: ["people", workspaceId] });
  return {
    add: useMutation({
      mutationFn: (input: AddHoursInput) => addHours(workspaceId, input),
      onSuccess,
    }),
    correct: useMutation({
      mutationFn: ({ id, ...input }: CorrectHoursInput & { id: string }) =>
        correctHours(workspaceId, id, input),
      onSuccess,
    }),
    setVoided: useMutation({
      mutationFn: (input: { id: string; voided: boolean; reason: string }) =>
        (input.voided ? voidHours : restoreHours)(
          workspaceId,
          input.id,
          input.reason,
        ),
      onSuccess,
    }),
    review: useMutation({
      mutationFn: (ids: string[]) => reviewHours(workspaceId, ids),
      onSuccess,
    }),
  };
}
