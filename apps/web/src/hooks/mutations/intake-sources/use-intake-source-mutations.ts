import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createIntakeFormPreset,
  deleteIntakeFormPreset,
  type IntakeEmailSettings,
  type IntakeEmailSettingsPatch,
  type IntakeFormPresetInput,
  type IntakeFormPresetPatch,
  type IntakeFormSettings,
  type IntakeFormSettingsPatch,
  type PublicIntakeFormSubmission,
  rotateIntakeEmailAddress,
  rotateIntakeFormLink,
  submitPublicIntakeForm,
  submitPublicIntakeFormWithFiles,
  testIntakeEmailMailbox,
  updateIntakeEmailSettings,
  updateIntakeFormPreset,
  updateIntakeFormSettings,
} from "@/fetchers/intake-sources/intake-sources";
import { intakeSourceKeys } from "@/hooks/queries/intake-sources/use-intake-sources";

// None of these change tasks; the answers replace the cached settings.
const meta = { refreshTaskQueries: false };

export function useIntakeEmailMutations(projectId: string) {
  const queryClient = useQueryClient();
  const onSuccess = (settings: IntakeEmailSettings) =>
    queryClient.setQueryData(intakeSourceKeys.email(projectId), settings);

  const update = useMutation({
    mutationFn: (patch: IntakeEmailSettingsPatch) =>
      updateIntakeEmailSettings(projectId, patch),
    onSuccess,
    meta,
  });
  const rotate = useMutation({
    mutationFn: () => rotateIntakeEmailAddress(projectId),
    onSuccess,
    meta,
  });
  const test = useMutation({
    mutationFn: () => testIntakeEmailMailbox(projectId),
    meta,
  });
  return { update, rotate, test };
}

export function useIntakeFormMutations(projectId: string) {
  const queryClient = useQueryClient();
  const onSuccess = (settings: IntakeFormSettings) =>
    queryClient.setQueryData(intakeSourceKeys.form(projectId), settings);

  const update = useMutation({
    mutationFn: (patch: IntakeFormSettingsPatch) =>
      updateIntakeFormSettings(projectId, patch),
    onSuccess,
    meta,
  });
  const rotate = useMutation({
    mutationFn: () => rotateIntakeFormLink(projectId),
    onSuccess: (settings: IntakeFormSettings) => {
      onSuccess(settings);
      // Prefilled links carry the form's token: they changed too.
      void queryClient.invalidateQueries({
        queryKey: intakeSourceKeys.presets(projectId),
      });
    },
    meta,
  });
  return { update, rotate };
}

export function useSubmitPublicIntakeForm(token: string) {
  return useMutation({
    mutationFn: ({
      submission,
      files = [],
    }: {
      submission: PublicIntakeFormSubmission;
      files?: File[];
    }) =>
      files.length > 0
        ? submitPublicIntakeFormWithFiles(token, submission, files)
        : submitPublicIntakeForm(token, submission),
    meta,
  });
}

/** Prefilled form links; each change refetches the list. */
export function useIntakeFormPresetMutations(projectId: string) {
  const queryClient = useQueryClient();
  const onSuccess = () =>
    queryClient.invalidateQueries({
      queryKey: intakeSourceKeys.presets(projectId),
    });

  const create = useMutation({
    mutationFn: (input: IntakeFormPresetInput) =>
      createIntakeFormPreset(projectId, input),
    onSuccess,
    meta,
  });
  const update = useMutation({
    mutationFn: ({ id, ...patch }: IntakeFormPresetPatch & { id: string }) =>
      updateIntakeFormPreset(projectId, id, patch),
    onSuccess,
    meta,
  });
  const remove = useMutation({
    mutationFn: (presetId: string) =>
      deleteIntakeFormPreset(projectId, presetId),
    onSuccess,
    meta,
  });
  return { create, update, remove };
}
