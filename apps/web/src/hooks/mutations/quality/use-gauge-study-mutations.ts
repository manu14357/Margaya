import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type CreateGaugeStudyInput,
  createGaugeStudy,
  deleteGaugeStudy,
  type GaugeStudy,
  type UpdateGaugeStudyInput,
  updateGaugeStudy,
} from "@/fetchers/quality/gauge-studies";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { gaugeStudyKeys } from "@/hooks/queries/quality/use-gauge-studies";

function useRefresh(workspaceId: string, registerItemId: string) {
  const queryClient = useQueryClient();
  return (study?: GaugeStudy) => {
    if (study) {
      queryClient.setQueryData(
        gaugeStudyKeys.one(workspaceId, study.id),
        study,
      );
    }
    void queryClient.invalidateQueries({
      queryKey: gaugeStudyKeys.list(workspaceId, registerItemId),
    });
    // The gauge's history gains a line.
    void queryClient.invalidateQueries({
      queryKey: appRecordKeys.history("gauge", registerItemId),
    });
  };
}

export function useCreateGaugeStudy(
  workspaceId: string,
  registerItemId: string,
) {
  const refresh = useRefresh(workspaceId, registerItemId);
  return useMutation({
    mutationFn: (body: CreateGaugeStudyInput) =>
      createGaugeStudy(registerItemId, body),
    onSuccess: (study) => refresh(study),
  });
}

export function useUpdateGaugeStudy(
  workspaceId: string,
  registerItemId: string,
  studyId: string,
) {
  const refresh = useRefresh(workspaceId, registerItemId);
  return useMutation({
    mutationFn: (body: UpdateGaugeStudyInput) =>
      updateGaugeStudy(registerItemId, studyId, body),
    onSuccess: (study) => refresh(study),
  });
}

export function useDeleteGaugeStudy(
  workspaceId: string,
  registerItemId: string,
) {
  const queryClient = useQueryClient();
  const refresh = useRefresh(workspaceId, registerItemId);
  return useMutation({
    mutationFn: (studyId: string) => deleteGaugeStudy(registerItemId, studyId),
    onSuccess: (_, studyId) => {
      // The open page still reads it; drop it without asking again.
      queryClient.removeQueries({
        queryKey: gaugeStudyKeys.one(workspaceId, studyId),
      });
      refresh();
    },
  });
}
