import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type AddressInput,
  type ContactInput,
  type CreateCustomerInput,
  type CustomerDetail,
  type CustomerStatusInput,
  changeCustomerStatus,
  createCustomer,
  deleteAddress,
  deleteContact,
  deleteCustomer,
  type ImportCustomersInput,
  importCustomers,
  type PartNumberInput,
  removePartNumber,
  type ShareFileInput,
  saveAddress,
  saveContact,
  setPartNumber,
  shareFile,
  type UpdateCustomerInput,
  unshareFile,
  updateCustomer,
} from "@/fetchers/customers/customers";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { customerKeys } from "@/hooks/queries/customers/use-customers";

const CUSTOMER_RECORD = "customer";

/** After a write: the lists, this customer's page and its history. */
function useAfterWrite(workspaceId: string) {
  const queryClient = useQueryClient();
  return (customerId?: string, detail?: CustomerDetail) => {
    if (customerId && detail) {
      queryClient.setQueryData(
        customerKeys.one(workspaceId, customerId),
        detail,
      );
    }
    if (customerId) {
      void queryClient.invalidateQueries({
        queryKey: appRecordKeys.record(CUSTOMER_RECORD, customerId),
      });
    }
    return queryClient.invalidateQueries({
      queryKey: customerKeys.all(workspaceId),
    });
  };
}

export function useCreateCustomer(workspaceId: string) {
  const after = useAfterWrite(workspaceId);
  return useMutation({
    mutationFn: (input: CreateCustomerInput) =>
      createCustomer(workspaceId, input),
    onSuccess: (detail) => void after(detail.id, detail),
  });
}

export function useUpdateCustomer(workspaceId: string, customerId: string) {
  const after = useAfterWrite(workspaceId);
  return useMutation({
    mutationFn: (input: UpdateCustomerInput) =>
      updateCustomer({ workspaceId, customerId }, input),
    onSuccess: (detail) => void after(customerId, detail),
  });
}

export function useCustomerStatus(workspaceId: string, customerId: string) {
  const after = useAfterWrite(workspaceId);
  return useMutation({
    mutationFn: (input: CustomerStatusInput) =>
      changeCustomerStatus({ workspaceId, customerId }, input),
    onSuccess: (detail) => void after(customerId, detail),
  });
}

export function useDeleteCustomer(workspaceId: string, customerId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => deleteCustomer({ workspaceId, customerId }),
    onSuccess: () => {
      queryClient.removeQueries({
        queryKey: customerKeys.one(workspaceId, customerId),
      });
      void queryClient.invalidateQueries({
        queryKey: [...customerKeys.all(workspaceId), "list"],
      });
    },
  });
}

export function useImportCustomers(workspaceId: string) {
  const after = useAfterWrite(workspaceId);
  return useMutation({
    mutationFn: (input: ImportCustomersInput) =>
      importCustomers(workspaceId, input),
    onSuccess: (report) => {
      if (report.committed) void after();
    },
  });
}

/** Contacts and addresses: add (no id), change and remove. */
export function useCustomerParts(workspaceId: string, customerId: string) {
  const after = useAfterWrite(workspaceId);
  const ref = { workspaceId, customerId };
  const onSuccess = () => after(customerId);
  return {
    saveContact: useMutation({
      mutationFn: ({ id, input }: { id?: string; input: ContactInput }) =>
        saveContact({ ...ref, contactId: id }, input),
      onSuccess,
    }),
    deleteContact: useMutation({
      mutationFn: (contactId: string) => deleteContact({ ...ref, contactId }),
      onSuccess,
    }),
    saveAddress: useMutation({
      mutationFn: ({ id, input }: { id?: string; input: AddressInput }) =>
        saveAddress({ ...ref, addressId: id }, input),
      onSuccess,
    }),
    deleteAddress: useMutation({
      mutationFn: (addressId: string) => deleteAddress({ ...ref, addressId }),
      onSuccess,
    }),
  };
}

/** A customer's own number for one of your items. */
export function usePartNumberMutations(workspaceId: string) {
  const after = useAfterWrite(workspaceId);
  type Ref = { customerId: string; itemId: string };
  const onSuccess = (_: unknown, { customerId }: Ref) => after(customerId);
  return {
    set: useMutation({
      mutationFn: ({ input, ...ref }: Ref & { input: PartNumberInput }) =>
        setPartNumber({ workspaceId, ...ref }, input),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (ref: Ref) => removePartNumber({ workspaceId, ...ref }),
      onSuccess,
    }),
  };
}

/** Lets the customer see a file, or takes it back. */
export function useFileSharing(workspaceId: string) {
  const after = useAfterWrite(workspaceId);
  return {
    share: useMutation({
      mutationFn: (input: ShareFileInput) => shareFile(workspaceId, input),
      onSuccess: (_, { customerId }) => after(customerId),
    }),
    unshare: useMutation({
      mutationFn: ({ id }: { id: string; customerId: string }) =>
        unshareFile(workspaceId, id),
      onSuccess: (_, { customerId }) => after(customerId),
    }),
  };
}
