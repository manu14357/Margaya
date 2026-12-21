import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  type DocumentListQuery,
  type DocumentsInForceQuery,
  getDocument,
  getRevisionText,
  listDocuments,
  listDocumentsInForce,
} from "@/fetchers/quality/documents";

// Under ["quality", workspaceId], so the QUALITY_CHANGED hint and every
// Quality mutation refresh them with one prefix.
export const documentKeys = {
  all: (workspaceId: string) => ["quality", workspaceId, "documents"] as const,
  list: (workspaceId: string, query: DocumentListQuery) =>
    ["quality", workspaceId, "documents", "list", query] as const,
  inForce: (workspaceId: string, query: DocumentsInForceQuery) =>
    ["quality", workspaceId, "documents", "in-force", query] as const,
  detail: (workspaceId: string, documentId: string) =>
    ["quality", workspaceId, "documents", "detail", documentId] as const,
  text: (workspaceId: string, documentId: string, revisionId: string) =>
    [
      ...documentKeys.detail(workspaceId, documentId),
      "text",
      revisionId,
    ] as const,
};

export function useDocuments(
  workspaceId: string,
  query: DocumentListQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: documentKeys.list(workspaceId, query),
    queryFn: () => listDocuments(workspaceId, query),
    enabled: enabled && Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

/** The documents in force where work happens (documents-in-force.tsx). */
export function useDocumentsInForce(
  workspaceId: string,
  query: DocumentsInForceQuery,
  enabled: boolean,
) {
  return useQuery({
    queryKey: documentKeys.inForce(workspaceId, query),
    queryFn: () => listDocumentsInForce(workspaceId, query),
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useDocument(workspaceId: string, documentId: string) {
  return useQuery({
    queryKey: documentKeys.detail(workspaceId, documentId),
    queryFn: () => getDocument(documentId),
    enabled: Boolean(workspaceId && documentId),
  });
}

export function useRevisionText(
  workspaceId: string,
  documentId: string,
  revisionId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: documentKeys.text(workspaceId, documentId, revisionId),
    queryFn: () => getRevisionText(documentId, revisionId),
    enabled,
  });
}
