import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { listRecordComments } from "@/fetchers/record-comment/record-comments";
import {
  getRecordFieldValues,
  getRecordTags,
  listRecordFieldDefinitions,
  listRecordTagSuggestions,
} from "@/fetchers/record-field/record-fields";
import {
  type FileLibraryFilters,
  listFileLibrary,
  listRecordFiles,
  type RecordFileRef,
} from "@/fetchers/record-file/record-files";
import { recordKeys } from "./record-keys";

const ready = (ref: RecordFileRef) =>
  Boolean(ref.workspaceId && ref.recordType && ref.recordId);

/** How often a model being converted is asked about, beside its live hint. */
const MODEL_POLL_MS = 5000;

export function useRecordFiles(ref: RecordFileRef, enabled = true) {
  return useQuery({
    queryKey: recordKeys.files(ref.recordType, ref.recordId),
    queryFn: () => listRecordFiles(ref),
    enabled: enabled && ready(ref),
    refetchInterval: (query) =>
      query.state.data?.files.some(
        ({ model }) =>
          model?.status === "queued" || model?.status === "running",
      )
        ? MODEL_POLL_MS
        : false,
  });
}

export function useRecordFieldValues(ref: RecordFileRef, enabled = true) {
  return useQuery({
    queryKey: recordKeys.fields(ref.recordType, ref.recordId),
    queryFn: () => getRecordFieldValues(ref),
    enabled: enabled && ready(ref),
  });
}

export function useRecordFieldDefinitions(
  workspaceId: string,
  recordType: string,
  enabled = true,
) {
  return useQuery({
    queryKey: recordKeys.definitions(workspaceId, recordType),
    queryFn: () => listRecordFieldDefinitions(workspaceId, recordType, true),
    enabled: enabled && Boolean(workspaceId && recordType),
  });
}

export function useRecordTags(ref: RecordFileRef, enabled = true) {
  return useQuery({
    queryKey: recordKeys.tags(ref.recordType, ref.recordId),
    queryFn: () => getRecordTags(ref),
    enabled: enabled && ready(ref),
  });
}

export function useRecordTagSuggestions(
  workspaceId: string,
  recordType: string,
  enabled = true,
) {
  return useQuery({
    queryKey: recordKeys.tagSuggestions(workspaceId, recordType),
    queryFn: () => listRecordTagSuggestions(workspaceId, recordType),
    enabled: enabled && Boolean(workspaceId && recordType),
    staleTime: 60_000,
  });
}

export function useRecordComments(ref: RecordFileRef, enabled = true) {
  return useQuery({
    queryKey: recordKeys.comments(ref.recordType, ref.recordId),
    queryFn: () => listRecordComments(ref),
    enabled: enabled && ready(ref),
  });
}

export function useFileLibrary(
  workspaceId: string,
  filters: FileLibraryFilters,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: [...recordKeys.library(workspaceId), filters] as const,
    queryFn: ({ pageParam }) =>
      listFileLibrary(workspaceId, filters, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: enabled && Boolean(workspaceId),
  });
}
