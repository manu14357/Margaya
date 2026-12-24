import { useMutation, useQueryClient } from "@tanstack/react-query";
import { voidDocument } from "@/fetchers/inventory/documents";
import {
  type AddSalesOrderLinesInput,
  addSalesOrderLines,
  type CreateSalesOrderInput,
  cancelSalesOrder,
  closeSalesOrder,
  closeSalesOrderLineShort,
  confirmSalesOrder,
  createSalesOrder,
  deleteSalesOrder,
  duplicateSalesOrder,
  exportSalesOrders,
  type MakeSalesOrderLineInput,
  makeSalesOrderLine,
  removeSalesOrderLine,
  reopenSalesOrder,
  type SalesOrder,
  type SendSalesOrderInput,
  type ShipSalesOrderInput,
  sendSalesOrderEmail,
  shipSalesOrder,
  sortSalesOrderLines,
  type UpdateSalesOrderInput,
  type UpdateSalesOrderLineInput,
  updateSalesOrder,
  updateSalesOrderLine,
  withdrawSalesOrder,
} from "@/fetchers/sales/orders";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { workOrderKeys } from "@/hooks/queries/production/use-work-orders";
import { salesOrderKeys } from "@/hooks/queries/sales/use-sales-orders";
import { saveFile } from "@/lib/save-file";

/** The record type the shared history and files know orders by. */
export const SALES_ORDER_RECORD = "sales_order";

/** Lists, the quote, the customer and stock follow an order. */
function useChanged(workspaceId: string) {
  const queryClient = useQueryClient();
  return () => {
    for (const area of ["customers", "inventory"]) {
      void queryClient.invalidateQueries({ queryKey: [area, workspaceId] });
    }
    return queryClient.invalidateQueries({ queryKey: ["sales", workspaceId] });
  };
}

export function useCreateSalesOrder(workspaceId: string) {
  const changed = useChanged(workspaceId);
  return useMutation({
    mutationFn: (input: CreateSalesOrderInput) =>
      createSalesOrder(workspaceId, input),
    onSuccess: () => void changed(),
  });
}

/** Every write of one order. */
export function useSalesOrderMutations(workspaceId: string, orderId: string) {
  const queryClient = useQueryClient();
  const changed = useChanged(workspaceId);
  const ref = { workspaceId, orderId };
  const settled = () => {
    void queryClient.invalidateQueries({
      queryKey: appRecordKeys.history(SALES_ORDER_RECORD, orderId),
    });
    return changed();
  };
  /** The answer is the order, shown right away. */
  const write = <Input>(send: (input: Input) => Promise<SalesOrder>) => ({
    mutationFn: send,
    onSuccess: (order: SalesOrder) => {
      queryClient.setQueryData(salesOrderKeys.one(workspaceId, orderId), order);
      void settled();
    },
    // Somebody else may have moved it on: show where it is now.
    onError: () => void changed(),
  });
  /** Answers something else, so the order is read again first. */
  const step = <Input, Output>(send: (input: Input) => Promise<Output>) => ({
    mutationFn: send,
    onSettled: settled,
  });

  return {
    update: useMutation(
      write((input: UpdateSalesOrderInput) => updateSalesOrder(ref, input)),
    ),
    addLines: useMutation(
      write((input: AddSalesOrderLinesInput) => addSalesOrderLines(ref, input)),
    ),
    updateLine: useMutation(
      write(
        ({
          lineId,
          input,
        }: {
          lineId: string;
          input: UpdateSalesOrderLineInput;
        }) => updateSalesOrderLine(ref, lineId, input),
      ),
    ),
    removeLine: useMutation(
      write((lineId: string) => removeSalesOrderLine(ref, lineId)),
    ),
    sortLines: useMutation(
      write((lineIds: string[]) => sortSalesOrderLines(ref, lineIds)),
    ),
    closeShort: useMutation(
      write(
        ({
          lineId,
          ...input
        }: {
          lineId: string;
          closedShort: boolean;
          reason?: string | null;
        }) => closeSalesOrderLineShort(ref, lineId, input),
      ),
    ),
    withdraw: useMutation(write(() => withdrawSalesOrder(ref))),
    close: useMutation(
      write((acknowledgedWarnings: string[]) =>
        closeSalesOrder(ref, acknowledgedWarnings),
      ),
    ),
    cancel: useMutation({
      ...write(
        (input: {
          reason: string | null;
          acknowledgedWarnings: string[];
          cancelWork?: string[];
        }) => cancelSalesOrder(ref, input),
      ),
      onSettled: (_order, _error, input) => {
        // Work cancelled with it moves on boards and in Production.
        if (!input.cancelWork?.length) return;
        void queryClient.invalidateQueries({
          queryKey: workOrderKeys.all(workspaceId),
        });
      },
      meta: { refreshTaskQueries: true },
    }),
    reopen: useMutation(write(() => reopenSalesOrder(ref))),
    confirm: useMutation(
      step((acknowledgedWarnings: string[]) =>
        confirmSalesOrder(ref, acknowledgedWarnings),
      ),
    ),
    ship: useMutation(
      step((input: ShipSalesOrderInput) => shipSalesOrder(ref, input)),
    ),
    /** A shipment is a stock document; taking it back voids that. */
    takeBack: useMutation(
      step(({ id, reason }: { id: string; reason: string }) =>
        voidDocument(workspaceId, id, { reason }),
      ),
    ),
    make: useMutation(
      step(
        ({
          lineId,
          input,
        }: {
          lineId: string;
          input: MakeSalesOrderLineInput;
        }) => makeSalesOrderLine(ref, lineId, input),
      ),
    ),
    email: useMutation(
      step((input: SendSalesOrderInput) => sendSalesOrderEmail(ref, input)),
    ),
    duplicate: useMutation({
      mutationFn: (key: string) => duplicateSalesOrder(ref, key),
      onSuccess: () => void changed(),
    }),
    remove: useMutation({
      mutationFn: () => deleteSalesOrder(ref),
      onSuccess: () => {
        queryClient.removeQueries({
          queryKey: salesOrderKeys.one(workspaceId, orderId),
        });
        void queryClient.invalidateQueries({
          queryKey: [...salesOrderKeys.all(workspaceId), "list"],
        });
      },
    }),
  };
}
export type SalesOrderMutations = ReturnType<typeof useSalesOrderMutations>;

export function useExportSalesOrders(workspaceId: string) {
  return useMutation({
    mutationFn: async (query: Record<string, string | undefined>) => {
      const file = await exportSalesOrders(workspaceId, query);
      saveFile(file.blob, file.fileName);
      return { truncated: file.truncated };
    },
  });
}
