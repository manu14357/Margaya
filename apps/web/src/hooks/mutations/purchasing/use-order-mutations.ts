import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { voidDocument } from "@/fetchers/inventory/documents";
import {
  addOrderLines,
  amendOrder,
  type CloseInput,
  type ConfirmInput,
  type CreateOrderInput,
  cancelOrder,
  closeOrder,
  confirmOrder,
  createOrder,
  deleteOrder,
  discardOrderChange,
  duplicateOrder,
  exportOrders,
  type Order,
  type OrderLineInput,
  type ReceiveInput,
  type ReleaseInput,
  receiveOrder,
  releaseOrder,
  removeOrderLine,
  reopenOrder,
  type SendEmailInput,
  saveOrderPrices,
  sendOrderEmail,
  shortCloseLine,
  sortOrderLines,
  type UpdateLineInput,
  type UpdateOrderInput,
  updateOrder,
  updateOrderLine,
  withdrawOrder,
} from "@/fetchers/purchasing/orders";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { costingKeys } from "@/hooks/queries/costing/costing-query-keys";
import { orderKeys } from "@/hooks/queries/purchasing/use-orders";
import { saveFile } from "@/lib/save-file";

/** The record type the shared history and files know orders by. */
const ORDER_RECORD = "purchase_order";

/**
 * Lists, the dashboard and the supplier's page all follow an order, and so
 * does the committed cost of its project.
 */
function useChanged(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["purchasing", workspaceId] }),
      queryClient.invalidateQueries({
        queryKey: costingKeys.workspace(workspaceId),
      }),
    ]);
}

export function useCreateOrder(workspaceId: string) {
  const changed = useChanged(workspaceId);
  return useMutation({
    mutationFn: (input: CreateOrderInput) => createOrder(workspaceId, input),
    onSuccess: () => void changed(),
  });
}

/** Undoes a receipt; what it brought is expected on the order again. */
export function useTakeBackReceipt(workspaceId: string) {
  const changed = useChanged(workspaceId);
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      voidDocument(workspaceId, id, { reason }),
    onSuccess: () => void changed(),
  });
}

/**
 * A fast second press arrives before the button is off. While a write is on
 * its way, the same write again shares its answer instead of being sent.
 */
function useSharedWrites() {
  const onTheWay = useRef(new Map<string, Promise<unknown>>());
  return <Input, Output>(
    name: string,
    send: (input: Input) => Promise<Output>,
  ) =>
    (input: Input): Promise<Output> => {
      const key = `${name} ${JSON.stringify(input) ?? ""}`;
      const running = onTheWay.current.get(key);
      if (running) return running as Promise<Output>;
      const sent = send(input).finally(() => onTheWay.current.delete(key));
      onTheWay.current.set(key, sent);
      return sent;
    };
}

/** Every write of one order. The answer is the order, shown right away. */
export function useOrderMutations(workspaceId: string, orderId: string) {
  const queryClient = useQueryClient();
  const changed = useChanged(workspaceId);
  const shared = useSharedWrites();
  const ref = { workspaceId, orderId };

  const onOrder = (order: Order) => {
    queryClient.setQueryData(orderKeys.one(workspaceId, orderId), order);
    void queryClient.invalidateQueries({
      queryKey: appRecordKeys.history(ORDER_RECORD, orderId),
    });
    void changed();
  };
  // Somebody else may have moved the order on: show where it is now.
  const onError = () => void changed();
  const write = <Input>(
    name: string,
    send: (input: Input) => Promise<Order>,
  ) => ({
    mutationFn: shared(name, send),
    onSuccess: onOrder,
    onError,
  });

  return {
    update: useMutation(
      write("update", (input: UpdateOrderInput) => updateOrder(ref, input)),
    ),
    addLines: useMutation(
      write("addLines", (lines: OrderLineInput[]) => addOrderLines(ref, lines)),
    ),
    updateLine: useMutation(
      write(
        "updateLine",
        ({ lineId, input }: { lineId: string; input: UpdateLineInput }) =>
          updateOrderLine(ref, lineId, input),
      ),
    ),
    removeLine: useMutation(
      write("removeLine", (lineId: string) => removeOrderLine(ref, lineId)),
    ),
    sortLines: useMutation(
      write("sortLines", (lineIds: string[]) => sortOrderLines(ref, lineIds)),
    ),
    shortClose: useMutation(
      write(
        "shortClose",
        ({
          lineId,
          ...input
        }: {
          lineId: string;
          shortClosed: boolean;
          reason?: string | null;
        }) => shortCloseLine(ref, lineId, input),
      ),
    ),
    withdraw: useMutation(write("withdraw", () => withdrawOrder(ref))),
    amend: useMutation(
      write("amend", (reason: string) => amendOrder(ref, reason)),
    ),
    discardChange: useMutation(
      write("discardChange", () => discardOrderChange(ref)),
    ),
    close: useMutation(
      write("close", (input: CloseInput) => closeOrder(ref, input)),
    ),
    cancel: useMutation(
      write("cancel", (reason: string | null) => cancelOrder(ref, reason)),
    ),
    reopen: useMutation(write("reopen", () => reopenOrder(ref))),
    confirm: useMutation(
      write("confirm", (input: ConfirmInput) => confirmOrder(ref, input)),
    ),
    release: useMutation({
      mutationFn: shared("release", (input: ReleaseInput) =>
        releaseOrder(ref, input),
      ),
      onSettled: () => changed(),
    }),
    receive: useMutation({
      mutationFn: shared("receive", (input: ReceiveInput) =>
        receiveOrder(ref, input),
      ),
      onSettled: () => {
        // A receipt also moves stock.
        void queryClient.invalidateQueries({
          queryKey: ["inventory", workspaceId],
        });
        return changed();
      },
    }),
    email: useMutation({
      mutationFn: shared("email", (input: SendEmailInput) =>
        sendOrderEmail(ref, input),
      ),
      onSettled: () => changed(),
    }),
    savePrices: useMutation({
      mutationFn: shared("savePrices", () => saveOrderPrices(ref)),
      onSuccess: () => void changed(),
    }),
    duplicate: useMutation({
      mutationFn: (idempotencyKey: string) =>
        duplicateOrder(ref, idempotencyKey),
      onSuccess: () => void changed(),
    }),
    remove: useMutation({
      mutationFn: shared("remove", () => deleteOrder(ref)),
      onSuccess: () => {
        queryClient.removeQueries({
          queryKey: orderKeys.one(workspaceId, orderId),
        });
        void queryClient.invalidateQueries({
          queryKey: [...orderKeys.all(workspaceId), "list"],
        });
      },
    }),
  };
}
export type OrderMutations = ReturnType<typeof useOrderMutations>;

export function useExportOrders(workspaceId: string) {
  return useMutation({
    mutationFn: async (query: Record<string, string | undefined>) => {
      const file = await exportOrders(workspaceId, query);
      saveFile(file.blob, file.fileName);
      return { truncated: file.truncated };
    },
  });
}
