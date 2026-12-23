import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  changePortalAccount,
  getSupplierPortalSettings,
  invitePortalContact,
  listPortalAccounts,
  type PortalAccountAction,
  resendPortalInvite,
  updateSupplierPortalSettings,
} from "@/fetchers/purchasing/supplier-portal";

// Under ["purchasing", workspaceId]: the PURCHASING_CHANGED hint of a portal
// account or the switch refetches these on every open screen.

export const supplierPortalKeys = {
  all: (workspaceId: string) => ["purchasing", workspaceId, "supplier-portal"],
  settings: (workspaceId: string) => [
    ...supplierPortalKeys.all(workspaceId),
    "settings",
  ],
  accounts: (workspaceId: string, supplierId: string) => [
    ...supplierPortalKeys.all(workspaceId),
    "accounts",
    supplierId,
  ],
};

export function useSupplierPortalSettings(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: supplierPortalKeys.settings(workspaceId),
    queryFn: () => getSupplierPortalSettings(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}

export function usePortalAccounts(
  workspaceId: string,
  supplierId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: supplierPortalKeys.accounts(workspaceId, supplierId),
    queryFn: () => listPortalAccounts(workspaceId, supplierId),
    enabled: enabled && Boolean(workspaceId && supplierId),
  });
}

function useRefresh(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      queryKey: supplierPortalKeys.all(workspaceId),
    });
}

export function useUpdateSupplierPortalSettings(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: { enabled: boolean }) =>
      updateSupplierPortalSettings(workspaceId, input),
    onSuccess: refresh,
  });
}

export function usePortalAccountMutations(
  workspaceId: string,
  supplierId: string,
) {
  const refresh = useRefresh(workspaceId);
  const invite = useMutation({
    mutationFn: (contactId: string) =>
      invitePortalContact(workspaceId, supplierId, contactId),
    onSuccess: refresh,
  });
  const resend = useMutation({
    mutationFn: (accountId: string) =>
      resendPortalInvite(workspaceId, accountId),
    onSuccess: refresh,
  });
  const change = useMutation({
    mutationFn: (input: { accountId: string; action: PortalAccountAction }) =>
      changePortalAccount(workspaceId, input.accountId, input.action),
    onSuccess: refresh,
  });
  return { invite, resend, change };
}
