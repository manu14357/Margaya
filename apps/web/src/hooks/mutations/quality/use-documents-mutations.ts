import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type ApproveInput,
  acknowledgeDocument,
  approveRevision,
  type CopyDocumentInput,
  type CreateDocumentInput,
  copyDocument,
  createDocument,
  type DocumentDetail,
  type DocumentLinkInput,
  deleteDocument,
  deleteRevision,
  linkDocument,
  type RetireInput,
  retireDocument,
  reviewDocument,
  sendBackRevision,
  setDocumentReaders,
  startRevision,
  submitRevision,
  type UpdateDocumentInput,
  type UpdateRevisionInput,
  unlinkDocument,
  updateDocument,
  updateRevision,
} from "@/fetchers/quality/documents";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { documentKeys } from "@/hooks/queries/quality/use-documents";

const RECORD = "controlled_document";

/** A write on one document that answers the document. */
function useDocumentMutation<V>(
  workspaceId: string,
  documentId: string,
  run: (variables: V) => Promise<DocumentDetail>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ["quality", workspaceId, "documents", documentId],
    mutationFn: run,
    onSuccess: (detail) => {
      queryClient.setQueryData(
        documentKeys.detail(workspaceId, documentId),
        detail,
      );
      void queryClient.invalidateQueries({
        queryKey: appRecordKeys.record(RECORD, documentId),
      });
      void queryClient.invalidateQueries({
        queryKey: ["signatures", workspaceId, "record", RECORD, documentId],
      });
      return queryClient.invalidateQueries({
        queryKey: ["quality", workspaceId, "documents", "list"],
      });
    },
  });
}

export function useCreateDocument(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateDocumentInput) =>
      createDocument(workspaceId, body),
    onSuccess: (detail) => {
      queryClient.setQueryData(
        documentKeys.detail(workspaceId, detail.id),
        detail,
      );
      return queryClient.invalidateQueries({
        queryKey: documentKeys.all(workspaceId),
      });
    },
  });
}

export function useCopyDocument(workspaceId: string, documentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CopyDocumentInput) => copyDocument(documentId, body),
    onSuccess: (detail) => {
      queryClient.setQueryData(
        documentKeys.detail(workspaceId, detail.id),
        detail,
      );
      return queryClient.invalidateQueries({
        queryKey: documentKeys.all(workspaceId),
      });
    },
  });
}

export function useDeleteDocument(workspaceId: string, documentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => deleteDocument(documentId),
    onSuccess: () => {
      queryClient.removeQueries({
        queryKey: documentKeys.detail(workspaceId, documentId),
      });
      return queryClient.invalidateQueries({
        queryKey: documentKeys.all(workspaceId),
      });
    },
  });
}

export const useUpdateDocument = (workspaceId: string, documentId: string) =>
  useDocumentMutation(workspaceId, documentId, (body: UpdateDocumentInput) =>
    updateDocument(documentId, body),
  );

export const useStartRevision = (workspaceId: string, documentId: string) =>
  useDocumentMutation(workspaceId, documentId, () => startRevision(documentId));

export const useUpdateRevision = (workspaceId: string, documentId: string) =>
  useDocumentMutation(
    workspaceId,
    documentId,
    ({ revisionId, ...body }: UpdateRevisionInput & { revisionId: string }) =>
      updateRevision(documentId, revisionId, body),
  );

export const useDeleteRevision = (workspaceId: string, documentId: string) =>
  useDocumentMutation(workspaceId, documentId, (revisionId: string) =>
    deleteRevision(documentId, revisionId),
  );

export const useSubmitRevision = (workspaceId: string, documentId: string) =>
  useDocumentMutation(workspaceId, documentId, (revisionId: string) =>
    submitRevision(documentId, revisionId),
  );

export const useSendBackRevision = (workspaceId: string, documentId: string) =>
  useDocumentMutation(
    workspaceId,
    documentId,
    ({ revisionId, note }: { revisionId: string; note: string }) =>
      sendBackRevision(documentId, revisionId, note),
  );

export const useApproveRevision = (workspaceId: string, documentId: string) =>
  useDocumentMutation(
    workspaceId,
    documentId,
    ({ revisionId, ...body }: ApproveInput & { revisionId: string }) =>
      approveRevision(documentId, revisionId, body),
  );

export const useReviewDocument = (workspaceId: string, documentId: string) =>
  useDocumentMutation(workspaceId, documentId, (note: string | null) =>
    reviewDocument(documentId, note),
  );

export const useRetireDocument = (workspaceId: string, documentId: string) =>
  useDocumentMutation(workspaceId, documentId, (body: RetireInput) =>
    retireDocument(documentId, body),
  );

export const useSetDocumentReaders = (
  workspaceId: string,
  documentId: string,
) =>
  useDocumentMutation(workspaceId, documentId, (userIds: string[]) =>
    setDocumentReaders(documentId, userIds),
  );

export const useAcknowledgeDocument = (
  workspaceId: string,
  documentId: string,
) =>
  useDocumentMutation(workspaceId, documentId, (revisionId: string) =>
    acknowledgeDocument(documentId, revisionId),
  );

export const useLinkDocument = (workspaceId: string, documentId: string) =>
  useDocumentMutation(workspaceId, documentId, (body: DocumentLinkInput) =>
    linkDocument(documentId, body),
  );

export const useUnlinkDocument = (workspaceId: string, documentId: string) =>
  useDocumentMutation(workspaceId, documentId, (linkId: string) =>
    unlinkDocument(documentId, linkId),
  );
