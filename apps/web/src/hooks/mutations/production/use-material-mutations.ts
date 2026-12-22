import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import { voidDocument } from "@/fetchers/inventory/documents";
import {
  type AddMaterialInput,
  addOrderMaterial,
  createPickingList,
  type IssueInput,
  type issueMaterial,
  type PickingListInput,
  type ReceiveOutputInput,
  type ReturnInput,
  receiveOrderOutput,
  removeOrderMaterial,
  type returnMaterial,
  type UpdateMaterialInput,
  undoOwnIssue,
  updateOrderMaterial,
} from "@/fetchers/production/materials";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { sendStockOrQueue } from "@/lib/offline-tasks/stock";

/** What the outbox lists for a queued issue or return. */
type Summed = { summary: string };

/** The record type the shared history knows work orders by. */
const WORK_ORDER_RECORD = "work_order";

/** Material and finished goods of one order. Each write may move stock. */
export function useMaterialMutations(workspaceId: string, orderId: string) {
  const queryClient = useQueryClient();
  const param = { workspaceId, orderId };
  const changed = () => {
    for (const queryKey of [
      ["production", workspaceId],
      ["inventory", workspaceId],
      ["lots", workspaceId],
      appRecordKeys.history(WORK_ORDER_RECORD, orderId),
    ]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  };
  // A resend after an answer lost on bad wifi carries the same key.
  const submission = useSubmissionKey();
  const queueable = async <T>(
    content: unknown,
    send: (key: string) => Promise<T>,
  ): Promise<T> => {
    try {
      const sent = await send(submission.keyFor(JSON.stringify(content)));
      submission.settle();
      return sent;
    } catch (error) {
      submission.settle(error);
      throw error;
    }
  };
  // A fast second press shares the answer of the first.
  const onTheWay = useRef(new Map<string, Promise<unknown>>());
  const write = <Input, Output>(
    name: string,
    send: (input: Input) => Promise<Output>,
  ) => ({
    mutationFn: (input: Input): Promise<Output> => {
      const key = `${name} ${JSON.stringify(input) ?? ""}`;
      const running = onTheWay.current.get(key);
      if (running) return running as Promise<Output>;
      const sent = send(input).finally(() => onTheWay.current.delete(key));
      onTheWay.current.set(key, sent);
      return sent;
    },
    // Also after a refusal: someone else may have moved the order on.
    onSettled: changed,
  });

  return {
    // Issue and return also work without a connection: they wait on this
    // device and post once it is back (data is null meanwhile).
    issue: useMutation({
      ...write("issue", ({ summary, ...input }: IssueInput & Summed) =>
        queueable(["issue", input], (key) =>
          sendStockOrQueue<
            "stock.issue",
            Awaited<ReturnType<typeof issueMaterial>>
          >({
            kind: "stock.issue",
            summary,
            payload: { workspaceId, orderId, input },
            idempotencyKey: input.idempotencyKey ?? key,
          }),
        ),
      ),
      networkMode: "always",
    }),
    giveBack: useMutation({
      ...write("return", ({ summary, ...input }: ReturnInput & Summed) =>
        queueable(["return", input], (key) =>
          sendStockOrQueue<
            "stock.return",
            Awaited<ReturnType<typeof returnMaterial>>
          >({
            kind: "stock.return",
            summary,
            payload: { workspaceId, orderId, input },
            idempotencyKey: input.idempotencyKey ?? key,
          }),
        ),
      ),
      networkMode: "always",
    }),
    add: useMutation(
      write("add", (input: AddMaterialInput) => addOrderMaterial(param, input)),
    ),
    update: useMutation(
      write(
        "update",
        ({
          materialId,
          ...input
        }: UpdateMaterialInput & { materialId: string }) =>
          updateOrderMaterial(param, materialId, input),
      ),
    ),
    remove: useMutation(
      write("remove", (materialId: string) =>
        removeOrderMaterial(param, materialId),
      ),
    ),
    pick: useMutation(
      write("pick", (input: PickingListInput) =>
        createPickingList(param, input),
      ),
    ),
    receive: useMutation(
      write("receive", (input: ReceiveOutputInput) =>
        receiveOrderOutput(param, input),
      ),
    ),
    takeBack: useMutation(
      write(
        "takeBack",
        ({ documentId, reason }: { documentId: string; reason: string }) =>
          voidDocument(workspaceId, documentId, { reason }),
      ),
    ),
    undo: useMutation(
      write(
        "undo",
        ({ documentId, reason }: { documentId: string; reason?: string }) =>
          undoOwnIssue(param, documentId, reason),
      ),
    ),
  };
}
export type MaterialMutations = ReturnType<typeof useMaterialMutations>;
