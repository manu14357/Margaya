import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type SaveCompanyProfileInput,
  saveCompanyProfile,
} from "@/fetchers/company-profile/company-profile";
import { companyProfileKey } from "@/hooks/queries/company-profile/use-company-profile";

export function useSaveCompanyProfile(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveCompanyProfileInput) =>
      saveCompanyProfile(workspaceId, input),
    onSuccess: (profile) =>
      queryClient.setQueryData(companyProfileKey(workspaceId), profile),
  });
}
