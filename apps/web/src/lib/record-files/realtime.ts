import type { QueryClient } from "@tanstack/react-query";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { itemKeys } from "@/hooks/queries/item/use-items";
import {
  recordKeys,
  recordPartKey,
} from "@/hooks/queries/record-file/record-keys";

// User-socket hints of the shared record services (apps/api/src/record-file/
// subscribers.ts). They carry ids only: the open record refetches the part
// that changed (and its history), through routes that check access again.

/**
 * An item's picture follows its files (the server draws its 3D models), so
 * the item and the items list are read again when a file changes.
 */
export function refreshRecordPicture(
  queryClient: QueryClient,
  ref: { workspaceId: string; recordType: string; recordId: string },
): void {
  if (ref.recordType !== "item") return;
  void queryClient.invalidateQueries({
    queryKey: itemKeys.item(ref.workspaceId, ref.recordId),
    exact: true,
  });
  void queryClient.invalidateQueries({
    queryKey: itemKeys.lists(ref.workspaceId),
  });
}

type RecordMessage = {
  type?: string;
  workspaceId?: string | null;
  recordType?: string | null;
  recordId?: string | null;
  part?: string | null;
};

export function handleRecordUserMessage(
  queryClient: QueryClient,
  message: RecordMessage,
): void {
  if (message.type === "RECORD_CHANGED") {
    const { workspaceId, recordType, recordId, part } = message;
    if (!recordType || !recordId) return;
    if (part === "tasks") {
      // A task linked or unlinked: the record's tasks and any open task's
      // records (the hint names no task).
      void queryClient.invalidateQueries({
        queryKey: appRecordKeys.tasks(recordType, recordId),
      });
      void queryClient.invalidateQueries({ queryKey: ["app-record", "task"] });
    } else {
      void queryClient.invalidateQueries({
        queryKey: recordPartKey(recordType, recordId, part ?? ""),
      });
    }
    void queryClient.invalidateQueries({
      queryKey: appRecordKeys.history(recordType, recordId),
    });
    if (part === "files" && workspaceId) {
      void queryClient.invalidateQueries({
        queryKey: recordKeys.library(workspaceId),
      });
      refreshRecordPicture(queryClient, { workspaceId, recordType, recordId });
    }
    if (part === "tags" && workspaceId) {
      void queryClient.invalidateQueries({
        queryKey: recordKeys.tagSuggestions(workspaceId, recordType),
      });
    }
    return;
  }
  if (message.type === "RECORD_FIELDS_CHANGED") {
    const { workspaceId, recordType } = message;
    if (!workspaceId || !recordType) return;
    void queryClient.invalidateQueries({
      queryKey: recordKeys.definitions(workspaceId, recordType),
    });
    void queryClient.invalidateQueries({
      predicate: (query) =>
        query.queryKey[0] === "record-services" &&
        query.queryKey[1] === "record" &&
        query.queryKey[2] === recordType &&
        query.queryKey[4] === "fields",
    });
  }
}
