import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type AddSupplierItemInput,
  addSupplierItem,
  type ContactInput,
  type CreateSupplierInput,
  changeSupplierStatus,
  createSupplier,
  deleteContact,
  deleteLocation,
  deleteSupplier,
  exportSupplierItems,
  type ImportSupplierItemsInput,
  type ImportSuppliersInput,
  importSupplierItems,
  importSuppliers,
  type LocationInput,
  removeSupplierItem,
  type SupplierDetail,
  type SupplierPriceInput,
  type SupplierStatusInput,
  saveContact,
  saveLocation,
  setSupplierItemPrices,
  type UpdateSupplierInput,
  type UpdateSupplierItemInput,
  updateSupplier,
  updateSupplierItem,
} from "@/fetchers/purchasing/suppliers";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { supplierKeys } from "@/hooks/queries/purchasing/use-suppliers";

const SUPPLIER_RECORD = "supplier";

/** After a write: the lists, this supplier's page and its history. */
function useAfterWrite(workspaceId: string) {
  const queryClient = useQueryClient();
  return (supplierId?: string, detail?: SupplierDetail) => {
    if (supplierId && detail) {
      queryClient.setQueryData(
        supplierKeys.one(workspaceId, supplierId),
        detail,
      );
    }
    if (supplierId) {
      void queryClient.invalidateQueries({
        queryKey: appRecordKeys.record(SUPPLIER_RECORD, supplierId),
      });
    }
    return queryClient.invalidateQueries({
      queryKey: supplierKeys.all(workspaceId),
    });
  };
}

export function useCreateSupplier(workspaceId: string) {
  const after = useAfterWrite(workspaceId);
  return useMutation({
    mutationFn: (input: CreateSupplierInput) =>
      createSupplier(workspaceId, input),
    onSuccess: (detail) => void after(detail.id, detail),
  });
}

export function useUpdateSupplier(workspaceId: string, supplierId: string) {
  const after = useAfterWrite(workspaceId);
  return useMutation({
    mutationFn: (input: UpdateSupplierInput) =>
      updateSupplier(workspaceId, supplierId, input),
    onSuccess: (detail) => void after(supplierId, detail),
  });
}

export function useSupplierStatus(workspaceId: string, supplierId: string) {
  const after = useAfterWrite(workspaceId);
  return useMutation({
    mutationFn: (input: SupplierStatusInput) =>
      changeSupplierStatus(workspaceId, supplierId, input),
    onSuccess: (detail) => void after(supplierId, detail),
    // Someone else moved it first: show where it is now.
    onError: () => void after(supplierId),
  });
}

export function useDeleteSupplier(workspaceId: string, supplierId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => deleteSupplier(workspaceId, supplierId),
    onSuccess: () => {
      queryClient.removeQueries({
        queryKey: supplierKeys.one(workspaceId, supplierId),
      });
      void queryClient.invalidateQueries({
        queryKey: [...supplierKeys.all(workspaceId), "list"],
      });
    },
  });
}

export function useImportSuppliers(workspaceId: string) {
  const after = useAfterWrite(workspaceId);
  return useMutation({
    mutationFn: (input: ImportSuppliersInput) =>
      importSuppliers(workspaceId, input),
    onSuccess: (report) => {
      if (report.committed) void after();
    },
  });
}

/** Contacts and addresses: add (no id), change and remove. */
export function useSupplierParts(workspaceId: string, supplierId: string) {
  const after = useAfterWrite(workspaceId);
  const ref = { workspaceId, supplierId };
  const onSuccess = () => after(supplierId);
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
    saveLocation: useMutation({
      mutationFn: ({ id, input }: { id?: string; input: LocationInput }) =>
        saveLocation({ ...ref, locationId: id }, input),
      onSuccess,
    }),
    deleteLocation: useMutation({
      mutationFn: (locationId: string) =>
        deleteLocation({ ...ref, locationId }),
      onSuccess,
    }),
  };
}

/** What a supplier sells, and at which prices. */
export function useSupplierItemMutations(workspaceId: string) {
  const after = useAfterWrite(workspaceId);
  type Ref = { supplierId: string };
  type ItemRef = Ref & { supplierItemId: string };
  const onSuccess = (_: unknown, { supplierId }: Ref) => after(supplierId);
  return {
    add: useMutation({
      mutationFn: ({
        supplierId,
        input,
      }: Ref & { input: AddSupplierItemInput }) =>
        addSupplierItem({ workspaceId, supplierId }, input),
      onSuccess,
    }),
    update: useMutation({
      mutationFn: ({
        supplierId,
        supplierItemId,
        input,
      }: ItemRef & { input: UpdateSupplierItemInput }) =>
        updateSupplierItem({ workspaceId, supplierId, supplierItemId }, input),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: ({ supplierId, supplierItemId }: ItemRef) =>
        removeSupplierItem({ workspaceId, supplierId, supplierItemId }),
      onSuccess,
    }),
    setPrices: useMutation({
      mutationFn: ({
        supplierId,
        supplierItemId,
        prices,
      }: ItemRef & { prices: SupplierPriceInput[] }) =>
        setSupplierItemPrices(
          { workspaceId, supplierId, supplierItemId },
          prices,
        ),
      onSuccess,
    }),
  };
}

/** Adds and changes many of a supplier's items and prices at once. */
export function useImportSupplierItems(
  workspaceId: string,
  supplierId: string,
) {
  const after = useAfterWrite(workspaceId);
  return useMutation({
    mutationFn: (input: ImportSupplierItemsInput) =>
      importSupplierItems({ workspaceId, supplierId }, input),
    onSuccess: (report) => {
      if (report.committed) void after(supplierId);
    },
  });
}

/** Downloads the supplier's price list as CSV. */
export function useExportSupplierItems(workspaceId: string) {
  return useMutation({
    mutationFn: async ({
      supplierId,
      fileName,
    }: {
      supplierId: string;
      fileName: string;
    }) => {
      const blob = await exportSupplierItems({ workspaceId, supplierId });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
  });
}
