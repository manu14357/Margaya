import { and, eq, isNull } from "drizzle-orm";
import {
  inspectionChecklistTable,
  inspectionRunTable,
} from "../database/schema";
import type { Transaction } from "./queries";

/**
 * A repeating task's next instance gets a fresh pending run for every
 * (still active) checklist its previous instance was inspected with, so a
 * daily or per-shift check is waiting on each occurrence. Called inside the
 * recurrence transaction (task-recurrence/spawn.ts).
 */
export async function carryInspectionsToNextInstance(
  tx: Transaction,
  sourceTaskId: string,
  nextTask: { id: string; projectId: string },
  actorId: string | null,
) {
  const checklists = await tx
    .selectDistinct({
      checklistId: inspectionRunTable.checklistId,
      workspaceId: inspectionChecklistTable.workspaceId,
      location: inspectionRunTable.location,
      assetId: inspectionRunTable.assetId,
    })
    .from(inspectionRunTable)
    .innerJoin(
      inspectionChecklistTable,
      eq(inspectionChecklistTable.id, inspectionRunTable.checklistId),
    )
    .where(
      and(
        eq(inspectionRunTable.taskId, sourceTaskId),
        isNull(inspectionChecklistTable.archivedAt),
        // Checklists of the project the next instance is in.
        eq(inspectionChecklistTable.projectId, nextTask.projectId),
      ),
    );
  const seen = new Set<string>();
  const rows = checklists.filter((row) => {
    if (seen.has(row.checklistId)) return false;
    seen.add(row.checklistId);
    return true;
  });
  if (rows.length === 0) return;
  await tx.insert(inspectionRunTable).values(
    rows.map((row) => ({
      workspaceId: row.workspaceId,
      projectId: nextTask.projectId,
      taskId: nextTask.id,
      checklistId: row.checklistId,
      location: row.location,
      assetId: row.assetId,
      createdBy: actorId,
    })),
  );
}
