// Query keys of the shared record services (files, fields, tags, comments)
// and the file library. One prefix per record, so a RECORD_CHANGED hint or a
// mutation refreshes one part with one invalidation.
export const recordKeys = {
  all: ["record-services"] as const,
  record: (recordType: string, recordId: string) =>
    ["record-services", "record", recordType, recordId] as const,
  files: (recordType: string, recordId: string) =>
    ["record-services", "record", recordType, recordId, "files"] as const,
  fields: (recordType: string, recordId: string) =>
    ["record-services", "record", recordType, recordId, "fields"] as const,
  tags: (recordType: string, recordId: string) =>
    ["record-services", "record", recordType, recordId, "tags"] as const,
  comments: (recordType: string, recordId: string) =>
    ["record-services", "record", recordType, recordId, "comments"] as const,
  definitions: (workspaceId: string, recordType: string) =>
    ["record-services", "definitions", workspaceId, recordType] as const,
  tagSuggestions: (workspaceId: string, recordType: string) =>
    ["record-services", "tag-suggestions", workspaceId, recordType] as const,
  library: (workspaceId: string) =>
    ["record-services", "library", workspaceId] as const,
};

/** The key of one part named by a RECORD_CHANGED hint. */
export function recordPartKey(
  recordType: string,
  recordId: string,
  part: string,
) {
  switch (part) {
    case "files":
      return recordKeys.files(recordType, recordId);
    case "fields":
      return recordKeys.fields(recordType, recordId);
    case "tags":
      return recordKeys.tags(recordType, recordId);
    case "comments":
      return recordKeys.comments(recordType, recordId);
    default:
      return recordKeys.record(recordType, recordId);
  }
}
