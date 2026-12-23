import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type CreateAbsenceInput,
  createAbsence,
  type DepartmentInput,
  deleteAbsence,
  deleteDepartment,
  deletePersonField,
  deleteShift,
  importPeople,
  type PeopleSettingsInput,
  type PersonFieldInput,
  type ShiftInput,
  saveDepartment,
  savePersonField,
  saveShift,
  setWorkCenterShifts,
  type UpdateAbsenceInput,
  type UpdatePersonInput,
  updateAbsence,
  updatePeopleSettings,
  updatePerson,
} from "@/fetchers/people/people";
import { moduleSetupKeys } from "@/hooks/queries/module-help/use-module-setup";

/** After a change of people data: every People screen and its checklist. */
function useRefresh(workspaceId: string) {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ["people", workspaceId] });
    void queryClient.invalidateQueries({
      queryKey: moduleSetupKeys.one(workspaceId, "people"),
    });
  };
}

export function useUpdatePerson(workspaceId: string, userId: string) {
  return useMutation({
    mutationFn: (input: UpdatePersonInput) =>
      updatePerson(workspaceId, userId, input),
    onSuccess: useRefresh(workspaceId),
  });
}

export function useImportPeople(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: { csv: string; dryRun: boolean }) =>
      importPeople(workspaceId, input),
    onSuccess: (report) => {
      if (report.committed) refresh();
    },
  });
}

export function useAbsenceMutations(workspaceId: string) {
  const onSuccess = useRefresh(workspaceId);
  return {
    create: useMutation({
      mutationFn: (input: CreateAbsenceInput) =>
        createAbsence(workspaceId, input),
      onSuccess,
    }),
    update: useMutation({
      mutationFn: ({ id, ...input }: UpdateAbsenceInput & { id: string }) =>
        updateAbsence(workspaceId, id, input),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (id: string) => deleteAbsence(workspaceId, id),
      onSuccess,
    }),
  };
}

/** What the Settings tab changes. */
export function usePeopleSetupMutations(workspaceId: string) {
  const onSuccess = useRefresh(workspaceId);
  return {
    settings: useMutation({
      mutationFn: (input: PeopleSettingsInput) =>
        updatePeopleSettings(workspaceId, input),
      onSuccess,
    }),
    saveDepartment: useMutation({
      mutationFn: ({ id, ...input }: DepartmentInput & { id: string | null }) =>
        saveDepartment(workspaceId, id, input),
      onSuccess,
    }),
    deleteDepartment: useMutation({
      mutationFn: (id: string) => deleteDepartment(workspaceId, id),
      onSuccess,
    }),
    saveField: useMutation({
      mutationFn: ({
        id,
        ...input
      }: PersonFieldInput & { id: string | null }) =>
        savePersonField(workspaceId, id, input),
      onSuccess,
    }),
    deleteField: useMutation({
      mutationFn: (id: string) => deletePersonField(workspaceId, id),
      onSuccess,
    }),
    saveShift: useMutation({
      mutationFn: ({
        id,
        ...input
      }: Partial<ShiftInput> & { id: string | null }) =>
        saveShift(workspaceId, id, input),
      onSuccess,
    }),
    deleteShift: useMutation({
      mutationFn: (id: string) => deleteShift(workspaceId, id),
      onSuccess,
    }),
    setWorkCenterShifts: useMutation({
      mutationFn: (input: { workCenterId: string; shiftIds: string[] }) =>
        setWorkCenterShifts(workspaceId, input.workCenterId, input.shiftIds),
      onSuccess,
    }),
  };
}
