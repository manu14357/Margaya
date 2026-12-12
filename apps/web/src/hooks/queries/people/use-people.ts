import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import {
  type AbsenceQuery,
  getPeopleSettings,
  getPerson,
  listAbsences,
  listDepartments,
  listPeople,
  listPersonFields,
  listShifts,
  listWorkCenterShifts,
  type PeopleQuery,
} from "@/fetchers/people/people";

// Every key starts with ["people", workspaceId], the prefix a people hint
// refreshes.
export const peopleKeys = {
  all: (workspaceId: string) => ["people", workspaceId] as const,
};

export function usePeople(
  workspaceId: string,
  query: PeopleQuery,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: [...peopleKeys.all(workspaceId), "list", query],
    queryFn: ({ pageParam }) => listPeople(workspaceId, query, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function usePerson(workspaceId: string, userId: string) {
  return useQuery({
    queryKey: [...peopleKeys.all(workspaceId), "person", userId],
    queryFn: () => getPerson(workspaceId, userId),
    enabled: Boolean(userId),
  });
}

export function useDepartments(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: [...peopleKeys.all(workspaceId), "departments"],
    queryFn: () => listDepartments(workspaceId),
    enabled,
  });
}

export function usePersonFields(workspaceId: string) {
  return useQuery({
    queryKey: [...peopleKeys.all(workspaceId), "fields"],
    queryFn: () => listPersonFields(workspaceId),
  });
}

export function useShifts(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: [...peopleKeys.all(workspaceId), "shifts"],
    queryFn: () => listShifts(workspaceId),
    enabled,
  });
}

export function useWorkCenterShifts(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: [...peopleKeys.all(workspaceId), "work-center-shifts"],
    queryFn: () => listWorkCenterShifts(workspaceId),
    enabled,
  });
}

export function useAbsences(
  workspaceId: string,
  query: AbsenceQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: [...peopleKeys.all(workspaceId), "absences", query],
    queryFn: () => listAbsences(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function usePeopleSettings(workspaceId: string) {
  return useQuery({
    queryKey: [...peopleKeys.all(workspaceId), "settings"],
    queryFn: () => getPeopleSettings(workspaceId),
  });
}

/** The caller's own people, as a short list to pick from. */
export function useMyTeam(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: [...peopleKeys.all(workspaceId), "team"],
    queryFn: async () =>
      (await listPeople(workspaceId, { team: "true" }, undefined, 100)).people,
    enabled,
  });
}
