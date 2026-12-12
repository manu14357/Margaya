import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  addInvoiceLine,
  type CreateInvoiceInput,
  copyInvoice,
  createInvoice,
  deleteInvoice,
  exportInvoices,
  type Invoice,
  type InvoiceLineInput,
  markInvoicePaid,
  markInvoiceSent,
  markInvoiceUnpaid,
  type PayInvoiceInput,
  removeInvoiceLine,
  type SendInvoiceEmailInput,
  sendInvoiceEmail,
  type UpdateInvoiceInput,
  type UpdateInvoiceLineInput,
  updateInvoice,
  updateInvoiceLine,
  voidInvoice,
} from "@/fetchers/sales/invoices";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { invoiceKeys } from "@/hooks/queries/sales/use-invoices";
import { saveFile } from "@/lib/save-file";

/** The record type the shared history and files know invoices by. */
const INVOICE_RECORD = "sales_invoice";

/** Lists, the order it bills and the customer's page follow an invoice. */
function useChanged(workspaceId: string) {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({
      queryKey: ["customers", workspaceId],
    });
    return queryClient.invalidateQueries({ queryKey: ["sales", workspaceId] });
  };
}

export function useCreateInvoice(workspaceId: string) {
  const changed = useChanged(workspaceId);
  return useMutation({
    mutationFn: (input: CreateInvoiceInput) =>
      createInvoice(workspaceId, input),
    onSuccess: () => void changed(),
  });
}

/** Every write of one invoice. The answer is the invoice, shown right away. */
export function useInvoiceMutations(workspaceId: string, invoiceId: string) {
  const queryClient = useQueryClient();
  const changed = useChanged(workspaceId);
  const ref = { workspaceId, invoiceId };
  const write = <Input>(send: (input: Input) => Promise<Invoice>) => ({
    mutationFn: send,
    onSuccess: (invoice: Invoice) => {
      queryClient.setQueryData(
        invoiceKeys.one(workspaceId, invoiceId),
        invoice,
      );
      void queryClient.invalidateQueries({
        queryKey: appRecordKeys.history(INVOICE_RECORD, invoiceId),
      });
      void changed();
    },
    // Somebody else may have moved it on: show where it is now.
    onError: () => void changed(),
  });

  return {
    update: useMutation(
      write((input: UpdateInvoiceInput) => updateInvoice(ref, input)),
    ),
    addLine: useMutation(
      write((input: InvoiceLineInput) => addInvoiceLine(ref, input)),
    ),
    updateLine: useMutation(
      write(
        ({
          lineId,
          input,
        }: {
          lineId: string;
          input: UpdateInvoiceLineInput;
        }) => updateInvoiceLine(ref, lineId, input),
      ),
    ),
    removeLine: useMutation(
      write((lineId: string) => removeInvoiceLine(ref, lineId)),
    ),
    send: useMutation(
      write((acknowledgedWarnings: string[]) =>
        markInvoiceSent(ref, acknowledgedWarnings),
      ),
    ),
    pay: useMutation(
      write((input: PayInvoiceInput) => markInvoicePaid(ref, input)),
    ),
    unpay: useMutation(write(() => markInvoiceUnpaid(ref))),
    voided: useMutation(write((reason: string) => voidInvoice(ref, reason))),
    email: useMutation({
      mutationFn: (input: SendInvoiceEmailInput) =>
        sendInvoiceEmail(ref, input),
      onSettled: () => {
        void queryClient.invalidateQueries({
          queryKey: appRecordKeys.history(INVOICE_RECORD, invoiceId),
        });
        return changed();
      },
    }),
    copy: useMutation({
      mutationFn: (input: Parameters<typeof copyInvoice>[1]) =>
        copyInvoice(ref, input),
      onSuccess: () => void changed(),
    }),
    remove: useMutation({
      mutationFn: () => deleteInvoice(ref),
      onSuccess: () => {
        queryClient.removeQueries({
          queryKey: invoiceKeys.one(workspaceId, invoiceId),
        });
        void queryClient.invalidateQueries({
          queryKey: [...invoiceKeys.all(workspaceId), "list"],
        });
      },
    }),
  };
}
export type InvoiceMutations = ReturnType<typeof useInvoiceMutations>;

export function useExportInvoices(workspaceId: string) {
  return useMutation({
    mutationFn: async (query: Record<string, string | undefined>) => {
      const file = await exportInvoices(workspaceId, query);
      saveFile(file.blob, file.fileName);
      return { truncated: file.truncated };
    },
  });
}
