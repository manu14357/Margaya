import { useQuery } from "@tanstack/react-query";
import { getCompanyProfile } from "@/fetchers/company-profile/company-profile";

export const companyProfileKey = (workspaceId: string) => [
  "company-profile",
  workspaceId,
];

/** How the company signs its documents. */
export function useCompanyProfile(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: companyProfileKey(workspaceId),
    queryFn: () => getCompanyProfile(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}
