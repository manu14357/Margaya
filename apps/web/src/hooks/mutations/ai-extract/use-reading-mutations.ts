import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type DocumentReading,
  type DocumentReadingKind,
  type DraftInput,
  deleteReading,
  draftFromReading,
  readDocument,
  readingFromFile,
  undoReadingDraft,
  uploadDocument,
} from "@/fetchers/ai-extract/readings";
import { readingKeys } from "@/hooks/queries/ai-extract/use-readings";

function useStore(workspaceId: string) {
  const queryClient = useQueryClient();
  return (reading: DocumentReading) => {
    queryClient.setQueryData(readingKeys.one(workspaceId, reading.id), reading);
    void queryClient.invalidateQueries({
      queryKey: readingKeys.list(workspaceId),
    });
  };
}

/** Uploads a file, or takes one from a record, then reads it. */
export function useStartReading(workspaceId: string) {
  const store = useStore(workspaceId);
  return useMutation({
    // Offline it says so at once, instead of waiting for the connection.
    networkMode: "always",
    mutationFn: async (
      input: {
        kind: DocumentReadingKind;
        /** Once the file is with the server and its reading starts. */
        onStarted?: (readingId: string) => void;
      } & ({ file: File } | { fileId: string }),
    ) => {
      const started =
        "file" in input
          ? await uploadDocument(workspaceId, input)
          : await readingFromFile(workspaceId, input);
      store(started);
      input.onStarted?.(started.id);
      // A failed reading keeps the file: the review page offers to read
      // it again, so the error goes along instead of being thrown.
      try {
        const read = await readDocument(workspaceId, started.id);
        store(read);
        return { reading: read, readError: null };
      } catch (readError) {
        return { reading: started, readError };
      }
    },
  });
}

export function useReadDocument(workspaceId: string, readingId: string) {
  const store = useStore(workspaceId);
  return useMutation({
    networkMode: "always",
    mutationFn: () => readDocument(workspaceId, readingId),
    onSuccess: store,
  });
}

export function useDraftFromReading(workspaceId: string, readingId: string) {
  const store = useStore(workspaceId);
  return useMutation({
    mutationFn: (input: DraftInput) =>
      draftFromReading(workspaceId, readingId, input),
    onSuccess: (result) => store(result.reading),
  });
}

export function useUndoReadingDraft(workspaceId: string, readingId: string) {
  const store = useStore(workspaceId);
  return useMutation({
    mutationFn: (reason: string | null) =>
      undoReadingDraft(workspaceId, readingId, reason),
    onSuccess: store,
  });
}

export function useDeleteReading(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (readingId: string) => deleteReading(workspaceId, readingId),
    onSuccess: (_, readingId) => {
      queryClient.removeQueries({
        queryKey: readingKeys.one(workspaceId, readingId),
      });
      void queryClient.invalidateQueries({
        queryKey: readingKeys.list(workspaceId),
      });
    },
  });
}
