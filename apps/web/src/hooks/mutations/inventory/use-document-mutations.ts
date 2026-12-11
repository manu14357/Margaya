import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type AdjustStockInput,
  addDocumentLines,
  adjustStock,
  type CloseTransitInput,
  type CorrectLineInput,
  type CreateDocumentInput,
  type CreateReasonInput,
  closeTransit,
  correctLine,
  createDocument,
  createReason,
  createStorageRule,
  deleteDocument,
  deleteDocumentLine,
  deleteReason,
  deleteStorageRule,
  finishTransfer,
  type InspectLineInput,
  inspectLine,
  type LineInput,
  openLineIssue,
  type PickLineInput,
  type PostDocumentInput,
  type PutAwayInput,
  pickLine,
  postDocument,
  putAway,
  type ReceiveTransferInput,
  receiveTransfer,
  type StockDocument,
  type StorageRuleInput,
  startLineInspection,
  submitDocument,
  type UpdateDocumentInput,
  type UpdateLineInput,
  type UpdateReasonInput,
  type UpdateSettingsInput,
  type UpdateSiteSettingsInput,
  type UpdateStorageRuleInput,
  undoLine,
  updateDocument,
  updateDocumentLine,
  updateInventorySettings,
  updateReason,
  updateSiteSettings,
  updateStorageRule,
  type VoidDocumentInput,
  voidDocument,
  withdrawDocument,
} from "@/fetchers/inventory/documents";
import { documentKeys } from "@/hooks/queries/inventory/use-documents";

// A write answers with the whole document, which goes straight into the
// cache; the rest of the Inventory screens (stock, movements) refresh.
// Errors stay with the caller: many are questions (PreflightDialog).

function useRefresh(workspaceId: string) {
  const queryClient = useQueryClient();
  return (document?: StockDocument) => {
    if (document) {
      queryClient.setQueryData(
        documentKeys.document(workspaceId, document.id),
        document,
      );
    }
    void queryClient.invalidateQueries({ queryKey: ["lots", workspaceId] });
    return queryClient.invalidateQueries({
      queryKey: documentKeys.all(workspaceId),
    });
  };
}

export function useCreateDocument(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: CreateDocumentInput) =>
      createDocument(workspaceId, input),
    onSuccess: (document) => {
      void refresh(document);
    },
  });
}

export function useDeleteDocument(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (documentId: string) => deleteDocument(workspaceId, documentId),
    onSuccess: (_, documentId) => {
      // The open page would ask for the deleted document again.
      queryClient.removeQueries({
        queryKey: documentKeys.document(workspaceId, documentId),
      });
      void queryClient.invalidateQueries({
        queryKey: documentKeys.all(workspaceId),
      });
    },
  });
}

/** Everything that changes one document. */
export function useDocumentActions(workspaceId: string, documentId: string) {
  const refresh = useRefresh(workspaceId);
  const onSuccess = (document: StockDocument) => {
    void refresh(document);
  };
  const line = (lineId: string) => ({ workspaceId, documentId, lineId });
  return {
    update: useMutation({
      mutationFn: (input: UpdateDocumentInput) =>
        updateDocument(workspaceId, documentId, input),
      onSuccess,
    }),
    addLines: useMutation({
      mutationFn: (lines: LineInput[]) =>
        addDocumentLines(workspaceId, documentId, lines),
      onSuccess,
    }),
    updateLine: useMutation({
      mutationFn: ({
        lineId,
        ...input
      }: UpdateLineInput & { lineId: string }) =>
        updateDocumentLine(line(lineId), input),
      onSuccess,
    }),
    removeLine: useMutation({
      mutationFn: (lineId: string) => deleteDocumentLine(line(lineId)),
      onSuccess,
    }),
    post: useMutation({
      mutationFn: (input: PostDocumentInput) =>
        postDocument(workspaceId, documentId, input),
      onSuccess,
    }),
    submit: useMutation({
      mutationFn: (acknowledgedWarnings: string[]) =>
        submitDocument(workspaceId, documentId, acknowledgedWarnings),
      onSuccess,
    }),
    withdraw: useMutation({
      mutationFn: () => withdrawDocument(workspaceId, documentId),
      onSuccess,
    }),
    voidIt: useMutation({
      mutationFn: (input: VoidDocumentInput) =>
        voidDocument(workspaceId, documentId, input),
      onSuccess,
    }),
    finish: useMutation({
      mutationFn: () => finishTransfer(workspaceId, documentId),
      onSuccess,
    }),
    receive: useMutation({
      mutationFn: (input: ReceiveTransferInput) =>
        receiveTransfer(workspaceId, documentId, input),
      onSuccess,
    }),
    closeTransit: useMutation({
      mutationFn: (input: CloseTransitInput) =>
        closeTransit(workspaceId, documentId, input),
      onSuccess,
    }),
    putAway: useMutation({
      mutationFn: (input: PutAwayInput) =>
        putAway(workspaceId, documentId, input),
      onSuccess,
    }),
    correct: useMutation({
      mutationFn: ({
        lineId,
        ...input
      }: CorrectLineInput & { lineId: string }) =>
        correctLine(line(lineId), input),
      onSuccess,
    }),
    pick: useMutation({
      mutationFn: ({ lineId, ...input }: PickLineInput & { lineId: string }) =>
        pickLine(line(lineId), input),
      onSuccess,
    }),
    undo: useMutation({
      mutationFn: (lineId: string) => undoLine(line(lineId)),
      onSuccess,
    }),
    inspect: useMutation({
      mutationFn: ({
        lineId,
        ...input
      }: InspectLineInput & { lineId: string }) =>
        inspectLine(line(lineId), input),
      onSuccess,
    }),
    startInspection: useMutation({
      mutationFn: (lineId: string) => startLineInspection(line(lineId)),
      onSuccess,
    }),
    openIssue: useMutation({
      mutationFn: (input: { lineId: string; projectId?: string }) =>
        openLineIssue(line(input.lineId), input.projectId),
      onSuccess: () => {
        void refresh();
      },
    }),
  };
}

/** Adds, takes away or sets a quantity in one place, in one step. */
export function useAdjustStock(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: AdjustStockInput) => adjustStock(workspaceId, input),
    onSuccess: () => {
      void refresh();
    },
  });
}

// --- settings -----------------------------------------------------------------

export function useInventorySettingsActions(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  const onSuccess = () => {
    void refresh();
  };
  return {
    update: useMutation({
      mutationFn: (input: UpdateSettingsInput) =>
        updateInventorySettings(workspaceId, input),
      onSuccess,
    }),
    updateSite: useMutation({
      mutationFn: ({
        siteId,
        ...input
      }: UpdateSiteSettingsInput & { siteId: string }) =>
        updateSiteSettings(workspaceId, siteId, input),
      onSuccess,
    }),
    createReason: useMutation({
      mutationFn: (input: CreateReasonInput) =>
        createReason(workspaceId, input),
      onSuccess,
    }),
    updateReason: useMutation({
      mutationFn: ({
        reasonId,
        ...input
      }: UpdateReasonInput & { reasonId: string }) =>
        updateReason(workspaceId, reasonId, input),
      onSuccess,
    }),
    deleteReason: useMutation({
      mutationFn: (reasonId: string) => deleteReason(workspaceId, reasonId),
      onSuccess,
    }),
    createRule: useMutation({
      mutationFn: (input: StorageRuleInput) =>
        createStorageRule(workspaceId, input),
      onSuccess,
    }),
    updateRule: useMutation({
      mutationFn: ({
        ruleId,
        ...input
      }: UpdateStorageRuleInput & { ruleId: string }) =>
        updateStorageRule(workspaceId, ruleId, input),
      onSuccess,
    }),
    deleteRule: useMutation({
      mutationFn: (ruleId: string) => deleteStorageRule(workspaceId, ruleId),
      onSuccess,
    }),
  };
}
