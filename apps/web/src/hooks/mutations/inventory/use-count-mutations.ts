import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type CountEntryInput,
  type CreateCountInput,
  cancelCount,
  confirmCount,
  createCount,
  deleteCount,
  exportCount,
  type ImportCountInput,
  importCount,
  type MoveStockInput,
  moveStock,
  type PostCountInput,
  postCount,
  type recordCountEntry,
  removeCountLine,
  reopenCount,
  type StockCount,
  startCount,
  type UpdateCountInput,
  type UpdateCountLineInput,
  updateCount,
  updateCountLine,
} from "@/fetchers/inventory/counts";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { countKeys } from "@/hooks/queries/inventory/use-counts";
import { sendStockOrQueue } from "@/lib/offline-tasks/stock";
import { saveFile } from "@/lib/save-file";

// A write answers with the count, which goes straight into the cache; the
// rest of the Inventory screens refresh. Errors stay with the caller: many
// of them are questions (PreflightDialog, "already counted").

function useRefresh(workspaceId: string) {
  const queryClient = useQueryClient();
  return (count?: StockCount) => {
    if (count) {
      queryClient.setQueryData(countKeys.count(workspaceId, count.id), count);
      void queryClient.invalidateQueries({
        queryKey: appRecordKeys.history("inventory_count", count.id),
      });
    }
    return queryClient.invalidateQueries({
      queryKey: countKeys.all(workspaceId),
      // Back to a blind count: the list of differences on the screen is
      // about to be replaced, and asking for it again would be refused.
      predicate: ({ queryKey }) =>
        count?.expectedVisible !== false || !asksForDifferences(queryKey),
    });
  };
}

const asksForDifferences = (queryKey: readonly unknown[]) =>
  (queryKey.at(-1) as { view?: string } | undefined)?.view === "different";

export function useCreateCount(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: CreateCountInput) => createCount(workspaceId, input),
    onSuccess: (count) => {
      void refresh(count);
    },
  });
}

export function useUpdateCount(workspaceId: string, countId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: UpdateCountInput) =>
      updateCount(workspaceId, countId, input),
    onSuccess: (count) => {
      void refresh(count);
    },
  });
}

export function useDeleteCount(workspaceId: string) {
  const queryClient = useQueryClient();
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (countId: string) => deleteCount(workspaceId, countId),
    onSuccess: ({ id }) => {
      queryClient.removeQueries({
        queryKey: countKeys.count(workspaceId, id),
      });
      void refresh();
    },
  });
}

/** Start, finish, reopen, post and cancel of one count. */
export function useCountActions(workspaceId: string, countId: string) {
  const refresh = useRefresh(workspaceId);
  const onSuccess = (count: StockCount) => {
    void refresh(count);
  };
  return {
    start: useMutation({
      mutationFn: () => startCount(workspaceId, countId),
      onSuccess,
    }),
    confirm: useMutation({
      mutationFn: (acknowledgedWarnings: string[]) =>
        confirmCount(workspaceId, countId, acknowledgedWarnings),
      onSuccess,
    }),
    reopen: useMutation({
      mutationFn: (recountLineIds: string[]) =>
        reopenCount(workspaceId, countId, recountLineIds),
      onSuccess,
    }),
    post: useMutation({
      mutationFn: (input: PostCountInput) =>
        postCount(workspaceId, countId, input),
      onSuccess,
    }),
    cancel: useMutation({
      mutationFn: () => cancelCount(workspaceId, countId),
      onSuccess,
    }),
  };
}

/**
 * A count result. Without a connection it waits on this device and is sent
 * once the server can be reached (data is null meanwhile).
 */
export function useRecordCountEntry(workspaceId: string, countId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    networkMode: "always",
    mutationFn: ({
      summary,
      ...input
    }: CountEntryInput & { summary: string }) =>
      sendStockOrQueue<
        "stock.count",
        Awaited<ReturnType<typeof recordCountEntry>>
      >({
        kind: "stock.count",
        summary,
        payload: { workspaceId, countId, input },
        idempotencyKey: input.idempotencyKey,
      }),
    onSuccess: ({ queued }) => {
      if (!queued) void refresh();
    },
  });
}

export function useUpdateCountLine(workspaceId: string, countId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: { lineId: string } & UpdateCountLineInput) => {
      const { lineId, ...patch } = input;
      return updateCountLine(workspaceId, countId, lineId, patch);
    },
    onSettled: () => {
      void refresh();
    },
  });
}

export function useRemoveCountLine(workspaceId: string, countId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (lineId: string) =>
      removeCountLine(workspaceId, countId, lineId),
    onSuccess: () => {
      void refresh();
    },
  });
}

export function useExportCount(workspaceId: string, countId: string) {
  return useMutation({
    mutationFn: () => exportCount(workspaceId, countId),
    onSuccess: ({ blob, fileName }) => saveFile(blob, fileName),
  });
}

export function useImportCount(workspaceId: string, countId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: ImportCountInput) =>
      importCount(workspaceId, countId, input),
    onSuccess: (report) => {
      if (report.committed) void refresh();
    },
  });
}

/**
 * A move from the floor Scan page. Without a connection it waits on this
 * device and is sent once the server can be reached (data is null meanwhile).
 */
export function useMoveStockOrQueue(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    networkMode: "always",
    mutationFn: ({ summary, ...input }: MoveStockInput & { summary: string }) =>
      sendStockOrQueue<"stock.move", Awaited<ReturnType<typeof moveStock>>>({
        kind: "stock.move",
        summary,
        payload: { workspaceId, input },
        idempotencyKey: input.idempotencyKey,
      }),
    onSuccess: ({ queued }) => {
      if (!queued) void refresh();
    },
  });
}

export function useMoveStock(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: MoveStockInput) => moveStock(workspaceId, input),
    onSuccess: () => {
      void refresh();
    },
  });
}
