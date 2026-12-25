import { client } from "@margaya/libs";
import { aiTextKeys, clearAiText, pendingAiAssist } from "@/lib/ai/provenance";
import { HttpError } from "@/lib/http-error";
import type Task from "@/types/task";

export type DescriptionEdit = Task & {
  /** The text the edit started from: a 409 when the stored one differs. */
  basedOn?: string;
  newVersion?: boolean;
};

async function updateTaskDescription(taskId: string, task: DescriptionEdit) {
  // Text accepted from the editor's AI goes out labelled as AI-generated.
  const aiKey = aiTextKeys.taskDescription(taskId);
  const aiAssist = pendingAiAssist(aiKey);
  const response = await client.task.description[":id"].$put({
    param: { id: taskId },
    json: {
      description: task.description || "",
      ...(task.basedOn !== undefined ? { basedOn: task.basedOn } : {}),
      ...(task.newVersion ? { newVersion: true } : {}),
      ...(aiAssist ? { aiAssist } : {}),
    },
  });

  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  if (aiAssist) clearAiText(aiKey);

  const data = await response.json();

  return data;
}

export default updateTaskDescription;
