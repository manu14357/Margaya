import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  deleteMySignatureImage,
  saveSignatureSettings,
  uploadMySignatureImage,
} from "@/fetchers/signature/signature";
import { signatureKeys } from "@/hooks/queries/signature/use-signatures";

export function useSaveSignatureSettings(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (kinds: string[]) => saveSignatureSettings(workspaceId, kinds),
    onSuccess: (data) =>
      queryClient.setQueryData(signatureKeys.settings(workspaceId), data),
  });
}

export function useUploadMySignatureImage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: uploadMySignatureImage,
    onSuccess: (data) => {
      queryClient.setQueryData(signatureKeys.myImage(), data);
      void queryClient.invalidateQueries({
        queryKey: ["signature-image", "file"],
      });
    },
  });
}

export function useDeleteMySignatureImage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteMySignatureImage,
    onSuccess: (data) => {
      queryClient.setQueryData(signatureKeys.myImage(), data);
      void queryClient.invalidateQueries({
        queryKey: ["signature-image", "file"],
      });
    },
  });
}
