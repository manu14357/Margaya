import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  type CourseQuery,
  getCourse,
  getMyCourse,
  getMyTraining,
  getPersonTraining,
  getRoster,
  listAssignments,
  listCourses,
} from "@/fetchers/training/training";

// Every key starts with ["training", workspaceId], so one invalidation (a
// mutation or the realtime hint) refreshes the whole app.
export const trainingKeys = {
  all: (workspaceId: string) => ["training", workspaceId] as const,
  course: (workspaceId: string, courseId: string) =>
    ["training", workspaceId, "course", courseId] as const,
};

export function useCourses(
  workspaceId: string,
  query: CourseQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: [...trainingKeys.all(workspaceId), "courses", query],
    queryFn: () => listCourses(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useCourse(workspaceId: string, courseId: string) {
  return useQuery({
    queryKey: trainingKeys.course(workspaceId, courseId),
    queryFn: () => getCourse({ workspaceId, courseId }),
  });
}

export function useCourseAssignments(
  workspaceId: string,
  courseId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: [...trainingKeys.all(workspaceId), "assignments", courseId],
    queryFn: () => listAssignments({ workspaceId, courseId }),
    enabled,
  });
}

export function useRoster(
  workspaceId: string,
  assignmentId: string | null,
  enabled = true,
) {
  return useQuery({
    queryKey: [...trainingKeys.all(workspaceId), "roster", assignmentId],
    queryFn: () =>
      getRoster({ workspaceId, assignmentId: assignmentId as string }),
    enabled: enabled && Boolean(assignmentId),
  });
}

export function useMyTraining(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: [...trainingKeys.all(workspaceId), "my"],
    queryFn: () => getMyTraining(workspaceId),
    enabled,
  });
}

export function useMyCourse(workspaceId: string, assignmentId: string) {
  return useQuery({
    queryKey: [...trainingKeys.all(workspaceId), "my", assignmentId],
    queryFn: () => getMyCourse({ workspaceId, assignmentId }),
  });
}

export function usePersonTraining(
  workspaceId: string,
  userId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: [...trainingKeys.all(workspaceId), "person", userId],
    queryFn: () => getPersonTraining({ workspaceId, userId }),
    enabled,
  });
}
