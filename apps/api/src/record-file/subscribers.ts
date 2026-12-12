import { getAppRecordType } from "../app-record/registry";
import { subscribeToEvent } from "../events";
import { usersWhoCanSeeProject } from "../project/visibility";
import { memberIdsWith } from "../utils/member-ids-with";
import { broadcastToUser } from "../ws";

// The realtime hint of the shared record services (files, fields, tags,
// comments, linked tasks): RECORD_CHANGED with the workspace, record type,
// record id and which part changed. It goes only to members whose role grants the record
// type's read permission and, for a record tied to a project, who can see
// that project; clients refetch through the record routes, which check
// again (app switch, visibility, file restriction roles). Ids only.

export const RECORD_PART_EVENTS = {
  "record.file_added": "files",
  "record.file_removed": "files",
  "record.file_updated": "files",
  "record.file_model_changed": "files",
  "record.fields_updated": "fields",
  "record.tags_updated": "tags",
  "record.comment_added": "comments",
  "record.comment_updated": "comments",
  "record.comment_deleted": "comments",
  // Linked tasks: the record's panel. The task's own panel refetches on the
  // web without a task id here, which another project might hide.
  "record.task_linked": "tasks",
  "record.task_unlinked": "tasks",
} as const;

type RecordEvent = {
  workspaceId?: string;
  recordType?: string;
  recordId?: string;
};

for (const [eventName, part] of Object.entries(RECORD_PART_EVENTS)) {
  void subscribeToEvent<RecordEvent>(eventName, async (data) => {
    if (!data?.workspaceId || !data.recordType || !data.recordId) return;
    const definition = getAppRecordType(data.recordType);
    if (!definition) return;
    // A record that no longer loads has nothing to refetch.
    const summary = (
      await definition.load(data.workspaceId, [data.recordId])
    ).get(data.recordId);
    if (!summary) return;
    const hint = {
      type: "RECORD_CHANGED",
      workspaceId: data.workspaceId,
      recordType: data.recordType,
      recordId: data.recordId,
      part,
    };
    let recipients = await memberIdsWith(
      data.workspaceId,
      definition.permissions.read,
    );
    if (summary.projectId) {
      const seeing = await usersWhoCanSeeProject(summary.projectId, recipients);
      recipients = recipients.filter((userId) => seeing.has(userId));
    }
    for (const userId of recipients) {
      broadcastToUser(userId, hint);
    }
  });
}

// A record type's field definitions changed (settings): every record page
// of the type refetches its fields.
void subscribeToEvent<{ workspaceId?: string; recordType?: string }>(
  "record.fields_changed",
  async (data) => {
    if (!data?.workspaceId || !data.recordType) return;
    const definition = getAppRecordType(data.recordType);
    if (!definition) return;
    const hint = {
      type: "RECORD_FIELDS_CHANGED",
      workspaceId: data.workspaceId,
      recordType: data.recordType,
    };
    for (const userId of await memberIdsWith(
      data.workspaceId,
      definition.permissions.read,
    )) {
      broadcastToUser(userId, hint);
    }
  },
);
