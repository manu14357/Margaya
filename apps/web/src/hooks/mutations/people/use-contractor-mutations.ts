import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  addTaskContractor,
  type ContractorChanges,
  type ContractorInput,
  type ContractorSkillInput,
  createContractor,
  deleteContractor,
  removeContractorSkill,
  removeTaskContractor,
  setContractorSkill,
  updateContractor,
} from "@/fetchers/people/contractors";

// Other screens hear about changes through PEOPLE_CHANGED; this tab
// refreshes itself.
function useRefresh(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    void queryClient.invalidateQueries({ queryKey: ["people", workspaceId] });
}

export function useCreateContractor(workspaceId: string) {
  return useMutation({
    mutationFn: (input: ContractorInput) =>
      createContractor(workspaceId, input),
    onSuccess: useRefresh(workspaceId),
  });
}

export function useContractorMutations(
  workspaceId: string,
  contractorId: string,
) {
  const onSuccess = useRefresh(workspaceId);
  return {
    update: useMutation({
      mutationFn: (input: ContractorChanges) =>
        updateContractor(workspaceId, contractorId, input),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: () => deleteContractor(workspaceId, contractorId),
      onSuccess,
    }),
    setSkill: useMutation({
      mutationFn: (input: ContractorSkillInput) =>
        setContractorSkill(workspaceId, contractorId, input),
      onSuccess,
    }),
    removeSkill: useMutation({
      mutationFn: (skillId: string) =>
        removeContractorSkill(workspaceId, contractorId, skillId),
      onSuccess,
    }),
  };
}

export function useTaskContractorMutations(
  workspaceId: string,
  taskId: string,
) {
  const onSuccess = useRefresh(workspaceId);
  return {
    add: useMutation({
      mutationFn: (contractorId: string) =>
        addTaskContractor(workspaceId, taskId, contractorId),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (contractorId: string) =>
        removeTaskContractor(workspaceId, taskId, contractorId),
      onSuccess,
    }),
  };
}
