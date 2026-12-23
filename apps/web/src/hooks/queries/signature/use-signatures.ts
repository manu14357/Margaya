import { useQuery } from "@tanstack/react-query";
import {
  getMySignatureImage,
  getSignatureSettings,
  listRecordSignatures,
} from "@/fetchers/signature/signature";

// ["signatures", workspaceId, …] refetches on the SIGNATURES_CHANGED and
// SIGNATURE_SETTINGS_UPDATED hints (lib/workspace-realtime.ts).
export const signatureKeys = {
  all: (workspaceId: string) => ["signatures", workspaceId] as const,
  settings: (workspaceId: string) =>
    ["signatures", workspaceId, "settings"] as const,
  record: (workspaceId: string, recordType: string, recordId: string) =>
    ["signatures", workspaceId, "record", recordType, recordId] as const,
  myImage: () => ["signature-image", "me"] as const,
};

export function useSignatureSettings(workspaceId: string | undefined) {
  return useQuery({
    queryKey: signatureKeys.settings(workspaceId ?? ""),
    queryFn: () => getSignatureSettings(workspaceId ?? ""),
    enabled: Boolean(workspaceId),
    staleTime: 60_000,
  });
}

export function useRecordSignatures(
  workspaceId: string,
  recordType: string,
  recordId: string,
) {
  return useQuery({
    queryKey: signatureKeys.record(workspaceId, recordType, recordId),
    queryFn: () => listRecordSignatures(workspaceId, recordType, recordId),
    enabled: Boolean(workspaceId && recordId),
  });
}

export function useMySignatureImage() {
  return useQuery({
    queryKey: signatureKeys.myImage(),
    queryFn: getMySignatureImage,
  });
}
