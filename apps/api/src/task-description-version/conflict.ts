import { desc, eq } from "drizzle-orm";
import type { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  taskDescriptionVersionTable,
  taskTable,
  userTable,
} from "../database/schema";
import { jsonError } from "../item-method/errors";
import { sameDescription } from "./rules";

export const DESCRIPTION_CHANGED_CODE = "DESCRIPTION_CHANGED";

/**
 * The 409 for a save that started from an older text: what the description
 * says now and, from its newest version, who saved that and when.
 */
export async function descriptionConflict(
  taskId: string,
): Promise<HTTPException> {
  const [task] = await db
    .select({ description: taskTable.description })
    .from(taskTable)
    .where(eq(taskTable.id, taskId))
    .limit(1);
  const [newest] = await db
    .select({
      content: taskDescriptionVersionTable.content,
      savedAt: taskDescriptionVersionTable.savedAt,
      authorId: taskDescriptionVersionTable.authorId,
      authorName: userTable.name,
    })
    .from(taskDescriptionVersionTable)
    .leftJoin(userTable, eq(userTable.id, taskDescriptionVersionTable.authorId))
    .where(eq(taskDescriptionVersionTable.taskId, taskId))
    .orderBy(
      desc(taskDescriptionVersionTable.savedAt),
      desc(taskDescriptionVersionTable.id),
    )
    .limit(1);
  // Integrations may write a description without a version.
  const current =
    newest && sameDescription(newest.content, task?.description)
      ? newest
      : null;
  return jsonError(409, {
    code: DESCRIPTION_CHANGED_CODE,
    message:
      "Someone else changed this description in the meantime. Nothing was saved.",
    description: task?.description ?? "",
    changedBy:
      current?.authorId && current.authorName !== null
        ? { id: current.authorId, name: current.authorName }
        : null,
    changedAt: current?.savedAt.toISOString() ?? null,
  });
}
