import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import {
  type AddChangeItemInput,
  addChangeItem,
  type ChangeRequest,
  type ChangeStageInput,
  type CreateChangeRequestInput,
  changeStage,
  createCategory,
  createChangeRequest,
  deleteCategory,
  deleteChangeRequest,
  releaseChangeRequest,
  removeChangeItem,
  renameCategory,
  type UpdateChangeItemInput,
  type UpdateChangeRequestInput,
  updateChangeItem,
  updateChangeRequest,
} from "@/fetchers/change-request/change-request";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { changeRequestKeys } from "@/hooks/queries/change-request/use-change-requests";
import { itemKeys } from "@/hooks/queries/item/use-items";
import { taskApprovalKeys } from "@/hooks/queries/task-approval/task-approval-query-keys";

const RECORD = "change_request";

/**
 * After any change request write: the fresh detail in place, then every
 * change request screen, the items and methods its drafts touch, its task's
 * activity and its record history.
 */
function written(
  queryClient: QueryClient,
  workspaceId: string,
  changeRequest: Pick<ChangeRequest, "id" | "taskId"> & Partial<ChangeRequest>,
) {
  if (changeRequest.number) {
    queryClient.setQueryData(
      changeRequestKeys.one(workspaceId, changeRequest.id),
      changeRequest,
    );
    queryClient.setQueryData(
      changeRequestKeys.task(workspaceId, changeRequest.taskId),
      { changeRequest },
    );
  }
  void queryClient.invalidateQueries({
    queryKey: appRecordKeys.record(RECORD, changeRequest.id),
  });
  void queryClient.invalidateQueries({
    queryKey: ["activities", changeRequest.taskId],
  });
  void queryClient.invalidateQueries({ queryKey: itemKeys.all(workspaceId) });
  return queryClient.invalidateQueries({
    queryKey: changeRequestKeys.all(workspaceId),
    predicate: (query) =>
      !(
        (query.queryKey[2] === "one" &&
          query.queryKey[3] === changeRequest.id) ||
        (query.queryKey[2] === "task" &&
          query.queryKey[3] === changeRequest.taskId)
      ),
  });
}

export function useCreateChangeRequest(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateChangeRequestInput) =>
      createChangeRequest(workspaceId, body),
    onSuccess: (created) => {
      // A new task in the Engineering changes project (made the first time).
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      return written(queryClient, workspaceId, created);
    },
  });
}

/** A write on one change request that answers the change request. */
function useWrite<V>(
  workspaceId: string,
  run: (variables: V) => Promise<ChangeRequest>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (changeRequest) =>
      written(queryClient, workspaceId, changeRequest),
  });
}

export function useUpdateChangeRequest(workspaceId: string, id: string) {
  return useWrite(workspaceId, (body: UpdateChangeRequestInput) =>
    updateChangeRequest(id, body),
  );
}

export function useChangeStage(workspaceId: string, id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ChangeStageInput) => changeStage(id, body),
    onSuccess: (changeRequest) => {
      // The task moves column and may get an approval request.
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
      void queryClient.invalidateQueries({
        queryKey: ["task", changeRequest.taskId],
      });
      void queryClient.invalidateQueries({
        queryKey: taskApprovalKeys.task(changeRequest.taskId),
      });
      return written(queryClient, workspaceId, changeRequest);
    },
  });
}

export function useAddChangeItem(workspaceId: string, id: string) {
  return useWrite(workspaceId, (body: AddChangeItemInput) =>
    addChangeItem(id, body),
  );
}

export function useUpdateChangeItem(workspaceId: string) {
  return useWrite(
    workspaceId,
    ({
      changeItemId,
      body,
    }: {
      changeItemId: string;
      body: UpdateChangeItemInput;
    }) => updateChangeItem(changeItemId, body),
  );
}

export function useRemoveChangeItem(workspaceId: string) {
  return useWrite(workspaceId, (changeItemId: string) =>
    removeChangeItem(changeItemId),
  );
}

export function useReleaseChangeRequest(workspaceId: string, id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      acknowledgedWarnings: string[];
      idempotencyKey: string;
    }) => releaseChangeRequest(id, input),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
      void queryClient.invalidateQueries({
        queryKey: ["task", result.changeRequest.taskId],
      });
      return written(queryClient, workspaceId, result.changeRequest);
    },
  });
}

export function useDeleteChangeRequest(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, keepTask }: { id: string; keepTask: boolean }) =>
      deleteChangeRequest(id, keepTask),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
      void queryClient.invalidateQueries({
        queryKey: itemKeys.all(workspaceId),
      });
      return queryClient.invalidateQueries({
        queryKey: changeRequestKeys.all(workspaceId),
      });
    },
  });
}

function useCategoryWrite<V>(
  workspaceId: string,
  run: (variables: V) => Promise<unknown>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: changeRequestKeys.all(workspaceId),
      }),
  });
}

export function useCreateCategory(workspaceId: string) {
  return useCategoryWrite(workspaceId, (name: string) =>
    createCategory(workspaceId, name),
  );
}

export function useRenameCategory(workspaceId: string) {
  return useCategoryWrite(
    workspaceId,
    ({ categoryId, name }: { categoryId: string; name: string }) =>
      renameCategory(categoryId, name),
  );
}

export function useDeleteCategory(workspaceId: string) {
  return useCategoryWrite(workspaceId, (categoryId: string) =>
    deleteCategory(categoryId),
  );
}
