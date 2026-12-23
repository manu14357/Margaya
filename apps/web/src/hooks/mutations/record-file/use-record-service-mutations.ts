import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  addRecordComment,
  deleteRecordComment,
  editRecordComment,
} from "@/fetchers/record-comment/record-comments";
import {
  type CreateRecordFieldInput,
  createRecordFieldDefinition,
  deleteRecordFieldDefinition,
  setRecordFieldValues,
  setRecordTags,
  type UpdateRecordFieldInput,
  updateRecordFieldDefinition,
} from "@/fetchers/record-field/record-fields";
import {
  convertRecordFileModel,
  deleteRecordFile,
  type RecordFileRef,
  type UpdateRecordFileInput,
  updateRecordFile,
  uploadRecordFile,
} from "@/fetchers/record-file/record-files";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { recordKeys } from "@/hooks/queries/record-file/record-keys";
import { refreshRecordPicture } from "@/lib/record-files/realtime";

// Every write refreshes its part and the record's history (the API writes
// one history entry per change); file writes also refresh the library.

function useRecordInvalidation(ref: RecordFileRef) {
  const queryClient = useQueryClient();
  return (key: readonly unknown[], library = false) => {
    void queryClient.invalidateQueries({ queryKey: key });
    void queryClient.invalidateQueries({
      queryKey: appRecordKeys.history(ref.recordType, ref.recordId),
    });
    if (library) {
      void queryClient.invalidateQueries({
        queryKey: recordKeys.library(ref.workspaceId),
      });
      refreshRecordPicture(queryClient, ref);
    }
  };
}

export function useUploadRecordFile(ref: RecordFileRef) {
  const invalidate = useRecordInvalidation(ref);
  return useMutation({
    mutationFn: (input: {
      file: Blob & { name?: string };
      kind?: "file" | "thumbnail";
      name?: string;
      signal?: AbortSignal;
      onProgress?: (sent: number) => void;
    }) =>
      uploadRecordFile(ref, input.file, {
        kind: input.kind,
        name: input.name,
        signal: input.signal,
        onProgress: input.onProgress,
      }),
    onSuccess: () =>
      invalidate(recordKeys.files(ref.recordType, ref.recordId), true),
  });
}

export function useConvertRecordFileModel(ref: RecordFileRef) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (fileId: string) => convertRecordFileModel(ref, fileId),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: recordKeys.files(ref.recordType, ref.recordId),
      }),
  });
}

export function useUpdateRecordFile(ref: RecordFileRef) {
  const invalidate = useRecordInvalidation(ref);
  return useMutation({
    mutationFn: (input: { fileId: string; patch: UpdateRecordFileInput }) =>
      updateRecordFile(ref, input.fileId, input.patch),
    onSuccess: () =>
      invalidate(recordKeys.files(ref.recordType, ref.recordId), true),
  });
}

export function useDeleteRecordFile(ref: RecordFileRef) {
  const invalidate = useRecordInvalidation(ref);
  return useMutation({
    mutationFn: (fileId: string) => deleteRecordFile(ref, fileId),
    onSuccess: () =>
      invalidate(recordKeys.files(ref.recordType, ref.recordId), true),
  });
}

export function useSetRecordFieldValues(ref: RecordFileRef) {
  const invalidate = useRecordInvalidation(ref);
  return useMutation({
    mutationFn: (values: Record<string, string | null>) =>
      setRecordFieldValues(ref, values),
    onSuccess: () =>
      invalidate(recordKeys.fields(ref.recordType, ref.recordId)),
  });
}

export function useSetRecordTags(ref: RecordFileRef) {
  const invalidate = useRecordInvalidation(ref);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (tags: string[]) => setRecordTags(ref, tags),
    onSuccess: () => {
      invalidate(recordKeys.tags(ref.recordType, ref.recordId));
      void queryClient.invalidateQueries({
        queryKey: recordKeys.tagSuggestions(ref.workspaceId, ref.recordType),
      });
    },
  });
}

export function useRecordCommentMutations(ref: RecordFileRef) {
  const queryClient = useQueryClient();
  const refresh = () =>
    void queryClient.invalidateQueries({
      queryKey: recordKeys.comments(ref.recordType, ref.recordId),
    });
  return {
    add: useMutation({
      mutationFn: (content: string) => addRecordComment(ref, content),
      onSuccess: refresh,
    }),
    edit: useMutation({
      mutationFn: (input: { commentId: string; content: string }) =>
        editRecordComment(ref, input.commentId, input.content),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (commentId: string) => deleteRecordComment(ref, commentId),
      onSuccess: refresh,
    }),
  };
}

export function useRecordFieldDefinitionMutations(
  workspaceId: string,
  recordType: string,
) {
  const queryClient = useQueryClient();
  const refresh = () => {
    void queryClient.invalidateQueries({
      queryKey: recordKeys.definitions(workspaceId, recordType),
    });
    // Every open record of the type shows its fields again.
    void queryClient.invalidateQueries({
      predicate: (query) =>
        query.queryKey[0] === "record-services" &&
        query.queryKey[1] === "record" &&
        query.queryKey[2] === recordType &&
        query.queryKey[4] === "fields",
    });
  };
  return {
    create: useMutation({
      mutationFn: (json: CreateRecordFieldInput) =>
        createRecordFieldDefinition(workspaceId, recordType, json),
      onSuccess: refresh,
    }),
    update: useMutation({
      mutationFn: (input: { fieldId: string; patch: UpdateRecordFieldInput }) =>
        updateRecordFieldDefinition(
          workspaceId,
          recordType,
          input.fieldId,
          input.patch,
        ),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (fieldId: string) =>
        deleteRecordFieldDefinition(workspaceId, recordType, fieldId),
      onSuccess: refresh,
    }),
  };
}
