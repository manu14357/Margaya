import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type AddBillLinesInput,
  type ApproveBillInput,
  addBillLines,
  approveBill,
  type Bill,
  type CreateBillInput,
  createBill,
  deleteBillLine,
  type FinanceSettingsInput,
  markBillPaid,
  matchBill,
  saveFinanceSettings,
  type UpdateBillInput,
  type UpdateBillLineInput,
  updateBill,
  updateBillLine,
  voidBill,
} from "@/fetchers/finance/bills";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { billKeys } from "@/hooks/queries/finance/use-bills";

export const BILL_RECORD = "supplier_bill";

/** A bill counts against its orders: lists, tie-out and variance follow. */
function useChanged(workspaceId: string) {
  const queryClient = useQueryClient();
  return (bill?: Bill) => {
    if (bill)
      queryClient.setQueryData(billKeys.one(workspaceId, bill.id), bill);
    void queryClient.invalidateQueries({ queryKey: billKeys.all(workspaceId) });
    void queryClient.invalidateQueries({
      queryKey: ["costing", workspaceId, "variance"],
    });
    if (bill) {
      void queryClient.invalidateQueries({
        queryKey: appRecordKeys.history(BILL_RECORD, bill.id),
      });
    }
  };
}

export function useCreateBill(workspaceId: string) {
  const changed = useChanged(workspaceId);
  return useMutation({
    mutationFn: (input: CreateBillInput) => createBill(workspaceId, input),
    onSuccess: (bill) => changed(bill),
  });
}

/** Every step a bill's page takes; each answers the whole bill. */
export function useBillMutations(workspaceId: string, billId: string) {
  const changed = useChanged(workspaceId);
  const done = { onSuccess: (bill: Bill) => changed(bill) };
  return {
    update: useMutation({
      mutationFn: (input: UpdateBillInput) =>
        updateBill(workspaceId, billId, input),
      ...done,
    }),
    addLines: useMutation({
      mutationFn: (input: AddBillLinesInput) =>
        addBillLines(workspaceId, billId, input),
      ...done,
    }),
    updateLine: useMutation({
      mutationFn: ({
        lineId,
        input,
      }: {
        lineId: string;
        input: UpdateBillLineInput;
      }) => updateBillLine(workspaceId, billId, lineId, input),
      ...done,
    }),
    deleteLine: useMutation({
      mutationFn: (lineId: string) =>
        deleteBillLine(workspaceId, billId, lineId),
      ...done,
    }),
    match: useMutation({
      mutationFn: () => matchBill(workspaceId, billId),
      ...done,
    }),
    approve: useMutation({
      mutationFn: (input: ApproveBillInput) =>
        approveBill(workspaceId, billId, input),
      ...done,
    }),
    paid: useMutation({
      mutationFn: (paidOn: string | null) =>
        markBillPaid(workspaceId, billId, paidOn),
      ...done,
    }),
    void: useMutation({
      mutationFn: (reason: string) => voidBill(workspaceId, billId, reason),
      ...done,
    }),
  };
}
export type BillMutations = ReturnType<typeof useBillMutations>;

export function useSaveFinanceSettings(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: FinanceSettingsInput) =>
      saveFinanceSettings(workspaceId, input),
    onSuccess: (saved) =>
      queryClient.setQueryData(billKeys.settings(workspaceId), saved),
  });
}
