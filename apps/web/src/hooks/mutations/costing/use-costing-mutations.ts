import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type BillingRunInput,
  type CostingSettingsInput,
  type CreateExchangeRateInput,
  type CreateExpenseInput,
  type CreateExportInput,
  type CreateRateInput,
  createCostExport,
  createCostRate,
  createExchangeRate,
  createExpense,
  decideExpense,
  deleteCostRate,
  deleteExchangeRate,
  type ExpenseDecision,
  type ProjectBudgetInput,
  priceProjectTime,
  runBilling,
  setProjectBudget,
  type UpdateRateInput,
  updateCostingSettings,
  updateCostRate,
} from "@/fetchers/costing/costing";
import { uploadRecordFile } from "@/fetchers/record-file/record-files";
import { costingKeys } from "@/hooks/queries/costing/costing-query-keys";
import { saveFile } from "@/lib/save-file";

// Each mutation refreshes the workspace's whole costing cache: the screens
// read totals that any of these changes move. Other tabs and people follow
// COSTING_UPDATED.
function useRefreshCosting(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      queryKey: costingKeys.workspace(workspaceId),
    });
}

export function useUpdateCostingSettings(workspaceId: string) {
  const refresh = useRefreshCosting(workspaceId);
  return useMutation({
    mutationFn: (input: CostingSettingsInput) =>
      updateCostingSettings(workspaceId, input),
    onSuccess: refresh,
  });
}

export function useCreateCostRate(workspaceId: string) {
  const refresh = useRefreshCosting(workspaceId);
  return useMutation({
    mutationFn: (input: CreateRateInput) => createCostRate(workspaceId, input),
    onSuccess: refresh,
  });
}

export function useUpdateCostRate(workspaceId: string) {
  const refresh = useRefreshCosting(workspaceId);
  return useMutation({
    mutationFn: (input: { rateId: string; json: UpdateRateInput }) =>
      updateCostRate(workspaceId, input.rateId, input.json),
    onSuccess: refresh,
  });
}

export function useDeleteCostRate(workspaceId: string) {
  const refresh = useRefreshCosting(workspaceId);
  return useMutation({
    mutationFn: (rateId: string) => deleteCostRate(workspaceId, rateId),
    onSuccess: refresh,
  });
}

export function useCreateExchangeRate(workspaceId: string) {
  const refresh = useRefreshCosting(workspaceId);
  return useMutation({
    mutationFn: (input: CreateExchangeRateInput) =>
      createExchangeRate(workspaceId, input),
    onSuccess: refresh,
  });
}

export function useDeleteExchangeRate(workspaceId: string) {
  const refresh = useRefreshCosting(workspaceId);
  return useMutation({
    mutationFn: (id: string) => deleteExchangeRate(workspaceId, id),
    onSuccess: refresh,
  });
}

export function useSetProjectBudget(workspaceId: string, projectId: string) {
  const refresh = useRefreshCosting(workspaceId);
  return useMutation({
    mutationFn: (input: ProjectBudgetInput) =>
      setProjectBudget(projectId, input),
    onSuccess: refresh,
  });
}

export function usePriceProjectTime(workspaceId: string, projectId: string) {
  const refresh = useRefreshCosting(workspaceId);
  return useMutation({
    mutationFn: () => priceProjectTime(projectId),
    onSuccess: refresh,
  });
}

export function useCreateExpense(workspaceId: string) {
  const refresh = useRefreshCosting(workspaceId);
  return useMutation({
    mutationFn: (input: { projectId: string; json: CreateExpenseInput }) =>
      createExpense(input.projectId, input.json),
    onSuccess: refresh,
  });
}

/** Adds the receipt (a photo or a PDF) to a claim the caller just made. */
export function useAttachReceipt(workspaceId: string) {
  const refresh = useRefreshCosting(workspaceId);
  return useMutation({
    mutationFn: (input: { expenseId: string; file: File }) =>
      uploadRecordFile(
        { workspaceId, recordType: "expense", recordId: input.expenseId },
        input.file,
      ),
    onSettled: refresh,
  });
}

export function useDecideExpense(workspaceId: string) {
  const refresh = useRefreshCosting(workspaceId);
  return useMutation({
    mutationFn: (input: {
      id: string;
      decision: ExpenseDecision;
      note?: string;
      acknowledgedWarnings?: string[];
    }) =>
      decideExpense(
        input.id,
        input.decision,
        input.note,
        input.acknowledgedWarnings,
      ),
    onSuccess: refresh,
  });
}

/** Runs an export and saves its CSV; the history refreshes. */
export function useCreateCostExport(workspaceId: string) {
  const refresh = useRefreshCosting(workspaceId);
  return useMutation({
    mutationFn: async (input: CreateExportInput) => {
      const file = await createCostExport(workspaceId, input);
      saveFile(file.blob, file.fileName);
      return file.fileName;
    },
    onSuccess: refresh,
  });
}

/** Drafts the invoices of a billing run; Sales shows them at once. */
export function useRunBilling(workspaceId: string) {
  const queryClient = useQueryClient();
  const refresh = useRefreshCosting(workspaceId);
  return useMutation({
    mutationFn: ({
      input,
      idempotencyKey,
    }: {
      input: BillingRunInput;
      idempotencyKey: string;
    }) => runBilling(workspaceId, input, idempotencyKey),
    onSuccess: () => {
      refresh();
      void queryClient.invalidateQueries({ queryKey: ["sales", workspaceId] });
    },
  });
}
