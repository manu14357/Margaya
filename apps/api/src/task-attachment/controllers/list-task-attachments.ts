import {
  isTaskAttachment,
  queueAttachmentModels,
  selectAttachments,
  toTaskAttachment,
} from "../queries";

/**
 * The task's panel attachments, newest first. Files inserted into the
 * description or comments are not listed; they belong to their text.
 */
async function listTaskAttachments(
  taskId: string,
  workspaceId: string,
  apiBaseUrl: string,
) {
  const rows = await selectAttachments(isTaskAttachment(taskId));
  // Files from before the service was set up.
  const queued = await queueAttachmentModels(
    workspaceId,
    rows.filter((row) => row.geometry === null),
  );
  return rows.map((row) =>
    toTaskAttachment(
      { ...row, geometry: row.geometry ?? queued.get(row.id) ?? null },
      apiBaseUrl,
    ),
  );
}

export default listTaskAttachments;
