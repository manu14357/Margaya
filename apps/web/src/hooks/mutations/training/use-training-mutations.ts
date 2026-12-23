import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type AssignInput,
  type AssignmentUpdate,
  assignCourse,
  type CompletionInput,
  type CourseInput,
  type CourseStatus,
  type CourseUpdate,
  createCourse,
  deleteAssignment,
  deleteCourse,
  markRead,
  type QuestionsInput,
  recordCompletion,
  removeCompletion,
  saveQuestions,
  setCourseStatus,
  submitAttempt,
  updateAssignment,
  updateCourse,
} from "@/fetchers/training/training";
import { trainingKeys } from "@/hooks/queries/training/use-training";

// A pass or a removed completion can grant or take back a skill, so People
// refreshes too.
function useRefresh(workspaceId: string) {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ["training", workspaceId] });
    void queryClient.invalidateQueries({ queryKey: ["people", workspaceId] });
  };
}

export function useCreateCourse(workspaceId: string) {
  return useMutation({
    mutationFn: (input: CourseInput) => createCourse(workspaceId, input),
    onSuccess: useRefresh(workspaceId),
  });
}

export function useCourseMutations(workspaceId: string, courseId: string) {
  const queryClient = useQueryClient();
  const onSuccess = useRefresh(workspaceId);
  const param = { workspaceId, courseId };
  return {
    update: useMutation({
      mutationFn: (input: CourseUpdate) => updateCourse(param, input),
      // The page shows the answer at once: the next change starts from it.
      onSuccess: (course) => {
        queryClient.setQueryData(
          trainingKeys.course(workspaceId, courseId),
          course,
        );
        onSuccess();
      },
    }),
    status: useMutation({
      mutationFn: (status: CourseStatus) => setCourseStatus(param, status),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: () => deleteCourse(param),
      onSuccess,
    }),
    questions: useMutation({
      mutationFn: (input: QuestionsInput) => saveQuestions(param, input),
      onSuccess,
    }),
    assign: useMutation({
      mutationFn: (input: AssignInput) => assignCourse(param, input),
      onSuccess,
    }),
  };
}

export function useAssignmentMutations(workspaceId: string) {
  const onSuccess = useRefresh(workspaceId);
  const ref = (assignmentId: string) => ({ workspaceId, assignmentId });
  return {
    update: useMutation({
      mutationFn: ({
        assignmentId,
        ...input
      }: AssignmentUpdate & { assignmentId: string }) =>
        updateAssignment(ref(assignmentId), input),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (assignmentId: string) => deleteAssignment(ref(assignmentId)),
      onSuccess,
    }),
    complete: useMutation({
      mutationFn: ({
        assignmentId,
        ...input
      }: CompletionInput & { assignmentId: string }) =>
        recordCompletion(ref(assignmentId), input),
      onSuccess,
    }),
    uncomplete: useMutation({
      mutationFn: (completionId: string) =>
        removeCompletion({ workspaceId, completionId }),
      onSuccess,
    }),
  };
}

export function useLearnerMutations(workspaceId: string, assignmentId: string) {
  const onSuccess = useRefresh(workspaceId);
  const param = { workspaceId, assignmentId };
  return {
    attempt: useMutation({
      mutationFn: (answers: Record<string, string[]>) =>
        submitAttempt(param, answers),
      onSuccess,
    }),
    read: useMutation({
      mutationFn: () => markRead(param),
      onSuccess,
    }),
  };
}
