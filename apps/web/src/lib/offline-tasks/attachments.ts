import { uploadTaskAttachment } from "@/lib/upload-task-attachment";
import { localRef } from "./outbox";
import { sendOrQueue } from "./runtime";

/**
 * Attaches a file (a photo, usually) to a task, or keeps it on the device
 * when the server can't be reached. A queued file has a local id
 * (`outbox:<id>`) that an inspection answer can point at; the outbox swaps
 * in the real attachment id once the file is uploaded.
 */
export async function uploadOrQueueAttachment({
  taskId,
  projectId,
  file,
}: {
  taskId: string;
  projectId?: string | null;
  file: File;
}): Promise<{ id: string; queued: boolean }> {
  const filename = file.name || "photo";
  const outcome = await sendOrQueue({
    change: {
      kind: "attachment.upload",
      projectId: projectId ?? null,
      taskId,
      summary: filename,
      payload: {
        taskId,
        filename,
        contentType: file.type || "application/octet-stream",
        size: file.size,
      },
    },
    direct: () => uploadTaskAttachment({ taskId, file }),
    blob: file,
  });
  return outcome.queued
    ? { id: localRef(outcome.item.id), queued: true }
    : { id: outcome.data.id, queued: false };
}
