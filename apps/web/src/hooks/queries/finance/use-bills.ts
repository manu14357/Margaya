import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  type BillListQuery,
  getBill,
  getFinanceSettings,
  getPriceVariance,
  getTieOut,
  listBillableOrders,
  listBillReceipts,
  listBills,
  listPurchaseTaxCodes,
  type PriceVarianceQuery,
} from "@/fetchers/finance/bills";

// Bill keys start with ["purchasing", workspaceId, "bills"]: the
// SUPPLIER_BILLS_UPDATED and PURCHASING_CHANGED hints both refetch them. The
// price variance lives under ["costing", workspaceId, "variance"].
export const billKeys = {
  all: (workspaceId: string) => ["purchasing", workspaceId, "bills"],
  list: (workspaceId: string, query: BillListQuery) => [
    ...billKeys.all(workspaceId),
    "list",
    query,
  ],
  one: (workspaceId: string, billId: string) => [
    ...billKeys.all(workspaceId),
    "one",
    billId,
  ],
  billable: (workspaceId: string, supplierId: string) => [
    ...billKeys.all(workspaceId),
    "billable",
    supplierId,
  ],
  tieOut: (workspaceId: string, supplierId: string | undefined) => [
    ...billKeys.all(workspaceId),
    "tie-out",
    supplierId ?? null,
  ],
  variance: (workspaceId: string, query: PriceVarianceQuery) => [
    "costing",
    workspaceId,
    "variance",
    query,
  ],
  settings: (workspaceId: string) => ["finance", workspaceId, "settings"],
};

export function useBills(workspaceId: string, query: BillListQuery) {
  return useQuery({
    queryKey: billKeys.list(workspaceId, query),
    queryFn: () => listBills(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId),
  });
}

export function useBill(workspaceId: string, billId: string) {
  return useQuery({
    queryKey: billKeys.one(workspaceId, billId),
    queryFn: () => getBill(workspaceId, billId),
    enabled: Boolean(workspaceId && billId),
    // Receipts on its orders change what it matches against.
    refetchOnMount: "always",
  });
}

export function useBillReceipts(
  workspaceId: string,
  billId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [...billKeys.one(workspaceId, billId), "receipts"],
    queryFn: () => listBillReceipts(workspaceId, billId),
    enabled: enabled && Boolean(workspaceId && billId),
  });
}

export function useBillableOrders(
  workspaceId: string,
  supplierId: string | null,
) {
  return useQuery({
    queryKey: billKeys.billable(workspaceId, supplierId ?? ""),
    queryFn: () => listBillableOrders(workspaceId, supplierId ?? ""),
    enabled: Boolean(workspaceId && supplierId),
  });
}

export function useBillTieOut(workspaceId: string, supplierId?: string) {
  return useQuery({
    queryKey: billKeys.tieOut(workspaceId, supplierId),
    queryFn: () => getTieOut(workspaceId, supplierId),
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId),
  });
}

export function usePriceVariance(
  workspaceId: string,
  query: PriceVarianceQuery,
) {
  return useQuery({
    queryKey: billKeys.variance(workspaceId, query),
    queryFn: () => getPriceVariance(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId),
  });
}

export function useFinanceSettings(workspaceId: string) {
  return useQuery({
    queryKey: billKeys.settings(workspaceId),
    queryFn: () => getFinanceSettings(workspaceId),
    enabled: Boolean(workspaceId),
  });
}

export function usePurchaseTaxCodes(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: ["finance", workspaceId, "tax-codes", "purchase"],
    queryFn: () => listPurchaseTaxCodes(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}
