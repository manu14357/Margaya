import { addressLines, loadCompanyProfile } from "../company-profile/service";
import type { Executor } from "../inventory/catalog";

/** Who the supplier is dealing with, as the company signs its documents. */
export async function publicCompany(executor: Executor, workspaceId: string) {
  const profile = await loadCompanyProfile(executor, workspaceId);
  return {
    name: profile.displayName,
    address: addressLines(profile),
    phone: profile.phone,
    email: profile.email,
    website: profile.website,
  };
}
export type PublicCompany = Awaited<ReturnType<typeof publicCompany>>;
