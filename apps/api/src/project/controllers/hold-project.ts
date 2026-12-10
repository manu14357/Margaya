import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { projectTable } from "../../database/schema";
import { publishEvent } from "../../events";

export const MAX_HOLD_REASON_LENGTH = 500;

/**
 * Puts a project on hold, or (`held: false`) resumes it. While held the
 * project refuses new timers and time that ends after the hold began
 * (costing/time-cost.ts); everything else keeps working, and stopping a
 * running timer is never refused. A project already in that state is
 * returned unchanged and nothing is published; holding a held project does
 * not move its start.
 */
export async function setProjectHold({
  id,
  workspaceId,
  userId,
  held,
  reason,
}: {
  id: string;
  workspaceId: string;
  userId: string;
  held: boolean;
  reason?: string | null;
}) {
  const [existing] = await db
    .select({ id: projectTable.id })
    .from(projectTable)
    .where(
      and(eq(projectTable.id, id), eq(projectTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!existing) {
    throw new HTTPException(404, { message: "Project not found" });
  }

  const [changed] = await db
    .update(projectTable)
    .set(
      held
        ? {
            heldAt: new Date(),
            heldBy: userId,
            holdReason: reason?.trim() || null,
          }
        : { heldAt: null, heldBy: null, holdReason: null },
    )
    .where(
      and(
        eq(projectTable.id, id),
        held ? isNull(projectTable.heldAt) : isNotNull(projectTable.heldAt),
      ),
    )
    .returning();

  if (!changed) {
    const [current] = await db
      .select()
      .from(projectTable)
      .where(eq(projectTable.id, id))
      .limit(1);
    if (!current)
      throw new HTTPException(404, { message: "Project not found" });
    return current;
  }

  await publishEvent(held ? "project.held" : "project.resumed", {
    projectId: changed.id,
    workspaceId: changed.workspaceId,
    userId,
    name: changed.name,
  });
  return changed;
}
