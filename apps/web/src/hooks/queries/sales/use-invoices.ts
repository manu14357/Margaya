import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  getInvoice,
  getInvoiceEmailDraft,
  getInvoiceLineDefaults,
  getInvoicesOwed,
  getOrderLinesToInvoice,
  type InvoiceListQuery,
  listInvoices,
  listOrdersToInvoice,
} from "@/fetchers/sales/invoices";

// Keys start with ["sales", workspaceId], so the SALES_CHANGED hint
// refetches whatever is open.
export const invoiceKeys = {
  all: (workspaceId: string) => ["sales", workspaceId, "invoices"],
  list: (workspaceId: string, query: InvoiceListQuery) => [
    ...invoiceKeys.all(workspaceId),
    "list",
    query,
  ],
  one: (workspaceId: string, invoiceId: string) => [
    ...invoiceKeys.all(workspaceId),
    "one",
    invoiceId,
  ],
};

export function useInvoices(workspaceId: string, query: InvoiceListQuery) {
  return useQuery({
    queryKey: invoiceKeys.list(workspaceId, query),
    queryFn: () => listInvoices(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId),
  });
}

/** What customers owe; of one customer, or of all. */
export function useInvoicesOwed(
  workspaceId: string,
  customerId?: string,
  enabled = true,
) {
  return useQuery({
    queryKey: [...invoiceKeys.all(workspaceId), "owed", customerId ?? null],
    queryFn: () => getInvoicesOwed(workspaceId, customerId),
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useInvoice(workspaceId: string, invoiceId: string) {
  return useQuery({
    queryKey: invoiceKeys.one(workspaceId, invoiceId),
    queryFn: () => getInvoice({ workspaceId, invoiceId }),
    enabled: Boolean(workspaceId && invoiceId),
    // Shipments and jobs also change it from outside Sales.
    refetchOnMount: "always",
  });
}

/** Orders with something left to invoice, ready ones first. */
export function useOrdersToInvoice(
  workspaceId: string,
  query: { q?: string; customerId?: string },
  enabled: boolean,
) {
  return useQuery({
    queryKey: [...invoiceKeys.all(workspaceId), "orders", query],
    queryFn: () => listOrdersToInvoice(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useOrderLinesToInvoice(
  workspaceId: string,
  orderId: string | null,
) {
  return useQuery({
    queryKey: [...invoiceKeys.all(workspaceId), "order-lines", orderId],
    queryFn: () =>
      getOrderLinesToInvoice({ workspaceId, orderId: orderId ?? "" }),
    enabled: Boolean(workspaceId && orderId),
    refetchOnMount: "always",
  });
}

export function useInvoiceLineDefaults(
  workspaceId: string,
  invoiceId: string,
  query: { itemId: string; quantity?: string } | null,
) {
  return useQuery({
    queryKey: [...invoiceKeys.one(workspaceId, invoiceId), "defaults", query],
    queryFn: () =>
      getInvoiceLineDefaults(
        { workspaceId, invoiceId },
        query as NonNullable<typeof query>,
      ),
    enabled: query !== null,
    placeholderData: (previous, before) =>
      // Another quantity of the same item: keep the old answer meanwhile.
      (before?.queryKey.at(-1) as typeof query)?.itemId === query?.itemId
        ? previous
        : undefined,
  });
}

export function useInvoiceEmailDraft(
  workspaceId: string,
  invoiceId: string,
  locale: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [...invoiceKeys.one(workspaceId, invoiceId), "email", locale],
    queryFn: () => getInvoiceEmailDraft({ workspaceId, invoiceId }, locale),
    enabled,
    gcTime: 0,
    staleTime: Number.POSITIVE_INFINITY,
  });
}
