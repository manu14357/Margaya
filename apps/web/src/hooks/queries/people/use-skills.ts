import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  getExpiringSkills,
  getOperationSkills,
  getPersonSkills,
  getSkill,
  getSkillMatrix,
  getSkillPeople,
  listSkills,
  type MatrixQuery,
} from "@/fetchers/people/skills";

export const skillKeys = {
  all: (workspaceId: string) => ["people", workspaceId, "skills"] as const,
};

export function useSkills(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: [...skillKeys.all(workspaceId), "list"],
    queryFn: () => listSkills(workspaceId),
    enabled,
  });
}

export function useSkill(workspaceId: string, skillId: string) {
  return useQuery({
    queryKey: [...skillKeys.all(workspaceId), "one", skillId],
    queryFn: () => getSkill(workspaceId, skillId),
  });
}

export function useSkillPeople(workspaceId: string, skillId: string) {
  return useQuery({
    queryKey: [...skillKeys.all(workspaceId), "people", skillId],
    queryFn: () => getSkillPeople(workspaceId, skillId),
  });
}

export function usePersonSkills(
  workspaceId: string,
  userId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: [...skillKeys.all(workspaceId), "person", userId],
    queryFn: () => getPersonSkills(workspaceId, userId),
    enabled,
  });
}

export function useExpiringSkills(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: [...skillKeys.all(workspaceId), "expiring"],
    queryFn: () => getExpiringSkills(workspaceId),
    enabled,
  });
}

export function useSkillMatrix(workspaceId: string, query: MatrixQuery) {
  return useQuery({
    queryKey: [...skillKeys.all(workspaceId), "matrix", query],
    queryFn: () => getSkillMatrix(workspaceId, query),
    placeholderData: keepPreviousData,
  });
}

export function useOperationSkills(
  workspaceId: string,
  operationId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: [...skillKeys.all(workspaceId), "operation", operationId],
    queryFn: () => getOperationSkills(workspaceId, operationId),
    enabled,
  });
}
