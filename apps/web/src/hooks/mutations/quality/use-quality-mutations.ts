import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import {
  type ActionInput,
  addAction,
  addLine,
  addLink,
  type CalibrationInput,
  type CarryOutInput,
  type CreateFromInspectionInput,
  type CreateIssueInput,
  carryOutLine,
  closeIssue,
  createIssue,
  createIssueFromInspection,
  createIssueTemplate,
  createIssueType,
  type DispositionInput,
  deleteIssue,
  deleteIssueTemplate,
  deleteLine,
  holdIssueLots,
  type IssueAction,
  type IssueDetail,
  type IssueTemplateInput,
  type LineInput,
  type LinkInput,
  type ReopenInput,
  recordCalibration,
  removeAction,
  removeGauge,
  removeLink,
  reopenIssue,
  type StartChangeRequestInput,
  setDisposition,
  setReworkDone,
  splitLine,
  startIssueChangeRequest,
  type UpdateIssueInput,
  type UpdateQualitySettingsInput,
  type UpsertGaugeInput,
  updateAction,
  updateIssue,
  updateIssueTemplate,
  updateIssueType,
  updateLine,
  updateQualitySettings,
  upsertGauge,
} from "@/fetchers/quality/quality";
import type { SignatureInput } from "@/fetchers/signature/signature";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { changeRequestKeys } from "@/hooks/queries/change-request/use-change-requests";
import { documentKeys } from "@/hooks/queries/inventory/use-documents";
import { qualityKeys } from "@/hooks/queries/quality/use-quality";

const ISSUE_RECORD = "quality_issue";
const GAUGE_RECORD = "gauge";

/** After any NCR write: the fresh detail, the lists and its history. */
function issueWritten(
  queryClient: QueryClient,
  workspaceId: string,
  issue: IssueDetail,
) {
  queryClient.setQueryData(qualityKeys.issue(workspaceId, issue.id), issue);
  void queryClient.invalidateQueries({
    queryKey: appRecordKeys.record(ISSUE_RECORD, issue.id),
  });
  void queryClient.invalidateQueries({
    queryKey: ["activities", issue.task.id],
  });
  return queryClient.invalidateQueries({
    queryKey: qualityKeys.all(workspaceId),
    predicate: (query) =>
      !(query.queryKey[2] === "issue" && query.queryKey[3] === issue.id),
  });
}

/** A mutation on one NCR that answers the NCR. */
function useIssueMutation<V>(
  workspaceId: string,
  issueId: string,
  run: (variables: V) => Promise<IssueDetail>,
  // Closing, reopening and new actions move or create tasks.
  touchesTasks = false,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ["quality", workspaceId, "issue", issueId],
    mutationFn: run,
    onSuccess: (issue) => issueWritten(queryClient, workspaceId, issue),
    ...(touchesTasks ? { meta: { refreshTaskQueries: true } } : {}),
  });
}

export function useUpdateQualitySettings(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateQualitySettingsInput) =>
      updateQualitySettings(workspaceId, body),
    onSuccess: (settings) => {
      queryClient.setQueryData(qualityKeys.settings(workspaceId), settings);
      return queryClient.invalidateQueries({
        queryKey: qualityKeys.all(workspaceId),
      });
    },
  });
}

export function useCreateIssueType(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => createIssueType(workspaceId, name),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: qualityKeys.all(workspaceId) }),
  });
}

export function useSaveIssueTemplate(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id?: string; body: IssueTemplateInput }) =>
      input.id
        ? updateIssueTemplate(workspaceId, input.id, input.body)
        : createIssueTemplate(workspaceId, input.body),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: qualityKeys.all(workspaceId) }),
  });
}

export function useDeleteIssueTemplate(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (templateId: string) =>
      deleteIssueTemplate(workspaceId, templateId),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: qualityKeys.all(workspaceId) }),
  });
}

export function useUpdateIssueType(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      typeId: string;
      name?: string;
      archived?: boolean;
    }) =>
      updateIssueType(input.typeId, {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.archived !== undefined ? { archived: input.archived } : {}),
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: qualityKeys.all(workspaceId) }),
  });
}

export function useCreateIssue(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateIssueInput) => createIssue(workspaceId, body),
    onSuccess: (issue) => issueWritten(queryClient, workspaceId, issue),
    meta: { refreshTaskQueries: true },
  });
}

export function useCreateIssueFromInspection(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateFromInspectionInput) =>
      createIssueFromInspection(workspaceId, body),
    onSuccess: ({ issue }) => issueWritten(queryClient, workspaceId, issue),
    meta: { refreshTaskQueries: true },
  });
}

export function useUpdateIssue(workspaceId: string, issueId: string) {
  return useIssueMutation(workspaceId, issueId, (body: UpdateIssueInput) =>
    updateIssue(issueId, body),
  );
}

export function useDeleteIssue(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (issueId: string) => deleteIssue(issueId),
    onSuccess: (_data, issueId) => {
      queryClient.removeQueries({
        queryKey: qualityKeys.issue(workspaceId, issueId),
      });
      return queryClient.invalidateQueries({
        queryKey: qualityKeys.all(workspaceId),
      });
    },
  });
}

/**
 * Closing runs the shared preflight: pass the acknowledged codes, and the
 * signature when the workspace asks one.
 */
export function useCloseIssue(workspaceId: string, issueId: string) {
  return useIssueMutation(
    workspaceId,
    issueId,
    (input: { acknowledgedWarnings: string[]; signature?: SignatureInput }) =>
      closeIssue(issueId, input.acknowledgedWarnings, input.signature),
    true,
  );
}

export function useReopenIssue(workspaceId: string, issueId: string) {
  return useIssueMutation(
    workspaceId,
    issueId,
    (body: ReopenInput) => reopenIssue(issueId, body),
    true,
  );
}

export function useAddLine(workspaceId: string, issueId: string) {
  return useIssueMutation(workspaceId, issueId, (body: LineInput) =>
    addLine(issueId, body),
  );
}

export function useUpdateLine(workspaceId: string, issueId: string) {
  return useIssueMutation(
    workspaceId,
    issueId,
    (input: { lineId: string; body: Partial<LineInput> }) =>
      updateLine(issueId, input.lineId, input.body),
  );
}

export function useDeleteLine(workspaceId: string, issueId: string) {
  return useIssueMutation(workspaceId, issueId, (lineId: string) =>
    deleteLine(issueId, lineId),
  );
}

export function useSplitLine(workspaceId: string, issueId: string) {
  return useIssueMutation(
    workspaceId,
    issueId,
    (input: { lineId: string; quantity: number; note?: string | null }) =>
      splitLine(issueId, input.lineId, {
        quantity: input.quantity,
        note: input.note,
      }),
  );
}

export function useSetDisposition(workspaceId: string, issueId: string) {
  return useIssueMutation(
    workspaceId,
    issueId,
    (input: { lineId: string; body: DispositionInput }) =>
      setDisposition(issueId, input.lineId, input.body),
  );
}

export function useSetReworkDone(workspaceId: string, issueId: string) {
  return useIssueMutation(
    workspaceId,
    issueId,
    (input: { lineId: string; done: boolean }) =>
      setReworkDone(issueId, input.lineId, input.done),
  );
}

/** Carries a line out in stock; stock screens refresh too. */
export function useCarryOutLine(workspaceId: string, issueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ["quality", workspaceId, "issue", issueId],
    mutationFn: (input: { lineId: string; body: CarryOutInput }) =>
      carryOutLine(issueId, input.lineId, input.body),
    onSuccess: (issue) => {
      void queryClient.invalidateQueries({
        queryKey: documentKeys.all(workspaceId),
      });
      return issueWritten(queryClient, workspaceId, issue);
    },
  });
}

export function useStartChangeRequest(workspaceId: string, issueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ["quality", workspaceId, "issue", issueId],
    mutationFn: (body: StartChangeRequestInput) =>
      startIssueChangeRequest(issueId, body),
    // A new task opens in the Engineering changes project.
    meta: { refreshTaskQueries: true },
    onSuccess: (result) => {
      void queryClient.invalidateQueries({
        queryKey: changeRequestKeys.all(workspaceId),
      });
      void queryClient.invalidateQueries({
        queryKey: appRecordKeys.tasks(ISSUE_RECORD, issueId),
      });
      return issueWritten(queryClient, workspaceId, result.issue);
    },
  });
}

export function useHoldIssueLots(workspaceId: string, issueId: string) {
  return useIssueMutation(workspaceId, issueId, () => holdIssueLots(issueId));
}

export function useAddLink(workspaceId: string, issueId: string) {
  return useIssueMutation(workspaceId, issueId, (body: LinkInput) =>
    addLink(issueId, body),
  );
}

export function useRemoveLink(workspaceId: string, issueId: string) {
  return useIssueMutation(workspaceId, issueId, (linkId: string) =>
    removeLink(issueId, linkId),
  );
}

export function useAddAction(workspaceId: string, issueId: string) {
  return useIssueMutation(
    workspaceId,
    issueId,
    (body: ActionInput) => addAction(issueId, body),
    true,
  );
}

export function useUpdateAction(workspaceId: string, issueId: string) {
  return useIssueMutation(
    workspaceId,
    issueId,
    (input: { taskId: string; kind: IssueAction["kind"] }) =>
      updateAction(issueId, input.taskId, input.kind),
  );
}

export function useRemoveAction(workspaceId: string, issueId: string) {
  return useIssueMutation(workspaceId, issueId, (taskId: string) =>
    removeAction(issueId, taskId),
  );
}

function useGaugeWrite<V>(
  workspaceId: string,
  registerItemId: string,
  run: (variables: V) => Promise<unknown>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: appRecordKeys.record(GAUGE_RECORD, registerItemId),
      });
      return queryClient.invalidateQueries({
        queryKey: qualityKeys.all(workspaceId),
      });
    },
  });
}

export function useUpsertGauge(workspaceId: string, registerItemId: string) {
  return useGaugeWrite(workspaceId, registerItemId, (body: UpsertGaugeInput) =>
    upsertGauge(registerItemId, body),
  );
}

export function useRemoveGauge(workspaceId: string, registerItemId: string) {
  return useGaugeWrite(workspaceId, registerItemId, () =>
    removeGauge(registerItemId),
  );
}

export function useRecordCalibration(
  workspaceId: string,
  registerItemId: string,
) {
  return useGaugeWrite(workspaceId, registerItemId, (body: CalibrationInput) =>
    recordCalibration(registerItemId, body),
  );
}

/** Makes a register asset a gauge, from a picker (the asset varies). */
export function useMakeGauge(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      registerItemId,
      ...body
    }: { registerItemId: string } & UpsertGaugeInput) =>
      upsertGauge(registerItemId, body),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: qualityKeys.all(workspaceId) }),
  });
}
