import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import {
  type BulkUpdateItemsInput,
  bulkUpdateItems,
  type CreateCategoryInput,
  type CreateItemInput,
  clearSupersession,
  createCategory,
  createItem,
  createRevision,
  deleteCategory,
  deleteItem,
  type ItemDetail,
  importItems,
  moveBomsToRevision,
  obsoleteItem,
  releaseItem,
  renumberItem,
  type SetSupersessionInput,
  type SetTaskItemsInput,
  setSupersession,
  setTaskItems,
  type UpdateCategoryInput,
  type UpdateItemInput,
  type UpdateItemSettingsInput,
  updateCategory,
  updateItem,
  updateItemSettings,
} from "@/fetchers/item/item";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { itemKeys } from "@/hooks/queries/item/use-items";
import { unitKeys } from "@/hooks/queries/unit/use-units";

const ITEM_RECORD = "item";

/** After a write that answers an item: its detail, the lists and history. */
function itemWritten(
  queryClient: QueryClient,
  workspaceId: string,
  item: ItemDetail,
) {
  queryClient.setQueryData(itemKeys.item(workspaceId, item.id), item);
  void queryClient.invalidateQueries({
    queryKey: appRecordKeys.record(ITEM_RECORD, item.id),
  });
  return queryClient.invalidateQueries({
    queryKey: itemKeys.all(workspaceId),
    predicate: (query) =>
      !(
        query.queryKey[2] === "item" &&
        query.queryKey[3] === item.id &&
        query.queryKey.length === 4
      ),
  });
}

function invalidateAll(queryClient: QueryClient, workspaceId: string) {
  return queryClient.invalidateQueries({
    queryKey: itemKeys.all(workspaceId),
  });
}

export function useCreateItem(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateItemInput) => createItem(workspaceId, body),
    onSuccess: (item) => itemWritten(queryClient, workspaceId, item),
  });
}

export function useUpdateItem(workspaceId: string, itemId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ["items", workspaceId, "item", itemId],
    mutationFn: (body: UpdateItemInput) => updateItem(itemId, body),
    onSuccess: (item) => itemWritten(queryClient, workspaceId, item),
  });
}

/** A new number for the item and its revisions; history and lists follow. */
export function useRenumberItem(workspaceId: string, itemId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (number: string) => renumberItem(itemId, number),
    onSuccess: (item) => {
      itemWritten(queryClient, workspaceId, item);
      return invalidateAll(queryClient, workspaceId);
    },
  });
}

export function useDeleteItem(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (itemId: string) => deleteItem(itemId),
    onSuccess: (_data, itemId) => {
      queryClient.removeQueries({
        queryKey: itemKeys.item(workspaceId, itemId),
      });
      return invalidateAll(queryClient, workspaceId);
    },
  });
}

export function useBulkUpdateItems(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: BulkUpdateItemsInput) =>
      bulkUpdateItems(workspaceId, body),
    onSuccess: () => invalidateAll(queryClient, workspaceId),
  });
}

/** A dry run changes nothing, so only a real import refreshes the lists. */
export function useImportItems(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      csv: string;
      dryRun: boolean;
      createMissing?: boolean;
    }) => importItems(workspaceId, body),
    onSuccess: async (_report, body) => {
      if (body.dryRun) return;
      // Units the import made appear in every unit picker.
      if (body.createMissing) {
        await queryClient.invalidateQueries({
          queryKey: unitKeys.all(workspaceId),
        });
      }
      return invalidateAll(queryClient, workspaceId);
    },
  });
}

export function useCreateRevision(workspaceId: string, itemId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (revision?: string) => createRevision(itemId, revision),
    onSuccess: ({ item }) => itemWritten(queryClient, workspaceId, item),
  });
}

/**
 * Releasing runs the shared preflight: pass the acknowledged codes, and
 * whether BOMs move to this revision too (their items refetch with the rest).
 */
export function useReleaseItem(workspaceId: string, itemId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      acknowledgedWarnings: string[];
      useInBoms?: boolean;
    }) => releaseItem(itemId, input.acknowledgedWarnings, input.useInBoms),
    onSuccess: (item) => itemWritten(queryClient, workspaceId, item),
  });
}

/** Warns while other BOMs still use the item. */
export function useObsoleteItem(workspaceId: string, itemId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (acknowledgedWarnings: string[]) =>
      obsoleteItem(itemId, acknowledgedWarnings),
    onSuccess: (item) => itemWritten(queryClient, workspaceId, item),
  });
}

/** "Use this revision in BOMs": parents change too, so every list refetches. */
export function useMoveBomsToRevision(workspaceId: string, itemId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (acknowledgedWarnings: string[]) =>
      moveBomsToRevision(itemId, acknowledgedWarnings),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: appRecordKeys.record(ITEM_RECORD, itemId),
      });
      return invalidateAll(queryClient, workspaceId);
    },
  });
}

export function useSetSupersession(workspaceId: string, itemId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SetSupersessionInput) => setSupersession(itemId, body),
    onSuccess: (answer) => {
      queryClient.setQueryData(
        itemKeys.supersession(workspaceId, itemId),
        answer,
      );
      return invalidateAll(queryClient, workspaceId);
    },
  });
}

/** From the successor's page: another item's number is replaced by this one. */
export function useAddPredecessor(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      predecessorId,
      body,
    }: {
      predecessorId: string;
      body: SetSupersessionInput;
    }) => setSupersession(predecessorId, body),
    onSuccess: () => invalidateAll(queryClient, workspaceId),
  });
}

export function useClearSupersession(workspaceId: string, itemId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => clearSupersession(itemId),
    onSuccess: (answer) => {
      queryClient.setQueryData(
        itemKeys.supersession(workspaceId, itemId),
        answer,
      );
      return invalidateAll(queryClient, workspaceId);
    },
  });
}

export function useCreateItemCategory(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateCategoryInput) =>
      createCategory(workspaceId, body),
    onSuccess: () => invalidateAll(queryClient, workspaceId),
  });
}

export function useUpdateItemCategory(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { categoryId: string; body: UpdateCategoryInput }) =>
      updateCategory(input.categoryId, input.body),
    onSuccess: () => invalidateAll(queryClient, workspaceId),
  });
}

export function useDeleteItemCategory(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (categoryId: string) => deleteCategory(categoryId),
    onSuccess: () => invalidateAll(queryClient, workspaceId),
  });
}

export function useUpdateItemSettings(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateItemSettingsInput) =>
      updateItemSettings(workspaceId, body),
    onSuccess: (settings) => {
      queryClient.setQueryData(itemKeys.settings(workspaceId), settings);
      return invalidateAll(queryClient, workspaceId);
    },
  });
}

/** Replaces a task's items; runs the shared preflight (link guard). */
export function useSetTaskItems(workspaceId: string, taskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: SetTaskItemsInput) => setTaskItems(taskId, body),
    onSuccess: (answer) => {
      queryClient.setQueryData(itemKeys.task(workspaceId, taskId), answer);
      void queryClient.invalidateQueries({ queryKey: ["activities", taskId] });
      return queryClient.invalidateQueries({
        queryKey: itemKeys.all(workspaceId),
        predicate: (query) =>
          !(query.queryKey[2] === "task" && query.queryKey[3] === taskId),
      });
    },
  });
}
