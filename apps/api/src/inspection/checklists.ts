import { and, asc, eq, isNull, ne } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inspectionChecklistTable,
  inspectionChecklistVersionTable,
  inspectionRunTable,
  itemMethodOperationTable,
  projectTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { z } from "../openapi";
import { canSeeProject } from "../project/visibility";
import { filterAssignableUsers } from "../utils/assert-assignable-user";
import { CHECKLIST_NOT_FOUND } from "./access";
import { normalizeSections, sectionsDiffer } from "./definition";
import type { createChecklistBody, updateChecklistBody } from "./schema";
import { itemsOf } from "./scoring";
import type { InspectionSection } from "./types";

type ChecklistRow = typeof inspectionChecklistTable.$inferSelect;

function toChecklist(row: ChecklistRow, sections: InspectionSection[]) {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    description: row.description,
    currentVersion: row.currentVersion,
    passScore: row.passScore,
    followUpMode: row.followUpMode,
    followUpProjectId: row.followUpProjectId,
    followUpAssigneeId: row.followUpAssigneeId,
    followUpDueDays: row.followUpDueDays,
    archivedAt: row.archivedAt,
    sections,
    itemCount: itemsOf(sections).length,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function selectWithCurrentVersion() {
  return db
    .select({
      checklist: inspectionChecklistTable,
      sections: inspectionChecklistVersionTable.sections,
    })
    .from(inspectionChecklistTable)
    .innerJoin(
      inspectionChecklistVersionTable,
      and(
        eq(
          inspectionChecklistVersionTable.checklistId,
          inspectionChecklistTable.id,
        ),
        eq(
          inspectionChecklistVersionTable.version,
          inspectionChecklistTable.currentVersion,
        ),
      ),
    );
}

export async function listChecklists(
  projectId: string,
  includeArchived: boolean,
) {
  const rows = await selectWithCurrentVersion()
    .where(
      and(
        eq(inspectionChecklistTable.projectId, projectId),
        includeArchived
          ? undefined
          : isNull(inspectionChecklistTable.archivedAt),
      ),
    )
    .orderBy(
      asc(inspectionChecklistTable.name),
      asc(inspectionChecklistTable.id),
    );
  return {
    checklists: rows.map((row) => toChecklist(row.checklist, row.sections)),
  };
}

export async function getChecklist(checklistId: string) {
  const [row] = await selectWithCurrentVersion()
    .where(eq(inspectionChecklistTable.id, checklistId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: CHECKLIST_NOT_FOUND });
  return toChecklist(row.checklist, row.sections);
}

type Settings = Pick<
  z.infer<typeof updateChecklistBody>,
  "followUpProjectId" | "followUpAssigneeId"
>;

/** The follow-up project and assignee must be in reach; 400 otherwise. */
async function assertFollowUpSettings(
  settings: Settings,
  workspaceId: string,
  userId: string,
) {
  if (settings.followUpProjectId) {
    const [project] = await db
      .select({
        workspaceId: projectTable.workspaceId,
        deletedAt: projectTable.deletedAt,
      })
      .from(projectTable)
      .where(eq(projectTable.id, settings.followUpProjectId))
      .limit(1);
    if (
      !project ||
      project.workspaceId !== workspaceId ||
      project.deletedAt ||
      !(await canSeeProject(userId, settings.followUpProjectId))
    ) {
      throw new HTTPException(400, {
        message: "The follow-up project is not a project of this workspace",
      });
    }
  }
  if (settings.followUpAssigneeId) {
    const assignable = await filterAssignableUsers(
      [settings.followUpAssigneeId],
      workspaceId,
    );
    if (!assignable.has(settings.followUpAssigneeId)) {
      throw new HTTPException(400, {
        message: "The follow-up assignee is not a member of this workspace",
      });
    }
  }
}

function changed(projectId: string, userId: string, checklistId: string) {
  return publishEvent("inspection.checklists_changed", {
    projectId,
    checklistId,
    userId,
  });
}

export async function createChecklist({
  projectId,
  workspaceId,
  userId,
  body,
}: {
  projectId: string;
  workspaceId: string;
  userId: string;
  body: z.infer<typeof createChecklistBody>;
}) {
  const sections = normalizeSections(body.sections);
  await assertFollowUpSettings(body, workspaceId, userId);
  const id = await db.transaction(async (tx) => {
    const [checklist] = await tx
      .insert(inspectionChecklistTable)
      .values({
        workspaceId,
        projectId,
        name: body.name.trim(),
        description: body.description?.trim() || null,
        passScore: body.passScore ?? 100,
        followUpMode: body.followUpMode ?? "manual",
        followUpProjectId: body.followUpProjectId ?? null,
        followUpAssigneeId: body.followUpAssigneeId ?? null,
        followUpDueDays: body.followUpDueDays ?? null,
        createdBy: userId,
      })
      .returning({ id: inspectionChecklistTable.id });
    if (!checklist)
      throw new HTTPException(500, { message: "Failed to create" });
    await tx.insert(inspectionChecklistVersionTable).values({
      checklistId: checklist.id,
      version: 1,
      sections,
      createdBy: userId,
    });
    return checklist.id;
  });
  await changed(projectId, userId, id);
  return getChecklist(id);
}

export async function updateChecklist({
  checklistId,
  userId,
  body,
}: {
  checklistId: string;
  userId: string;
  body: z.infer<typeof updateChecklistBody>;
}) {
  const current = await getChecklist(checklistId);
  const [owner] = await db
    .select({ workspaceId: inspectionChecklistTable.workspaceId })
    .from(inspectionChecklistTable)
    .where(eq(inspectionChecklistTable.id, checklistId));
  if (!owner) throw new HTTPException(404, { message: CHECKLIST_NOT_FOUND });
  await assertFollowUpSettings(body, owner.workspaceId, userId);
  const sections = body.sections ? normalizeSections(body.sections) : null;
  const newVersion =
    sections && sectionsDiffer(sections, current.sections)
      ? current.currentVersion + 1
      : null;

  await db.transaction(async (tx) => {
    if (newVersion && sections) {
      await tx.insert(inspectionChecklistVersionTable).values({
        checklistId,
        version: newVersion,
        sections,
        createdBy: userId,
      });
    }
    await tx
      .update(inspectionChecklistTable)
      .set({
        ...(body.name !== undefined ? { name: body.name.trim() } : {}),
        ...(body.description !== undefined
          ? { description: body.description?.trim() || null }
          : {}),
        ...(body.passScore !== undefined ? { passScore: body.passScore } : {}),
        ...(body.followUpMode !== undefined
          ? { followUpMode: body.followUpMode }
          : {}),
        ...(body.followUpProjectId !== undefined
          ? { followUpProjectId: body.followUpProjectId }
          : {}),
        ...(body.followUpAssigneeId !== undefined
          ? { followUpAssigneeId: body.followUpAssigneeId }
          : {}),
        ...(body.followUpDueDays !== undefined
          ? { followUpDueDays: body.followUpDueDays }
          : {}),
        ...(body.archived !== undefined
          ? {
              archivedAt: body.archived
                ? (current.archivedAt ?? new Date())
                : null,
            }
          : {}),
        ...(newVersion ? { currentVersion: newVersion } : {}),
        updatedAt: new Date(),
      })
      .where(eq(inspectionChecklistTable.id, checklistId));
  });
  await changed(current.projectId, userId, checklistId);
  return getChecklist(checklistId);
}

/**
 * Deletes a checklist that has never been started; one with recorded
 * inspections, or one a routing operation names, answers 409 (archive it
 * instead). Its pending runs go too.
 */
export async function deleteChecklist(checklistId: string, userId: string) {
  const checklist = await getChecklist(checklistId);
  const [used] = await db
    .select({ id: inspectionRunTable.id })
    .from(inspectionRunTable)
    .where(
      and(
        eq(inspectionRunTable.checklistId, checklistId),
        ne(inspectionRunTable.status, "pending"),
      ),
    )
    .limit(1);
  if (used) {
    throw new HTTPException(409, {
      message: "This checklist has recorded inspections; archive it instead",
    });
  }
  // The routing link is set null by the database (purging the project must
  // not be blocked), so a deliberate delete is refused here instead.
  const [routed] = await db
    .select({ id: itemMethodOperationTable.id })
    .from(itemMethodOperationTable)
    .where(eq(itemMethodOperationTable.inspectionChecklistId, checklistId))
    .limit(1);
  if (routed) {
    throw new HTTPException(409, {
      message: "Routings use this checklist; archive it instead",
    });
  }
  await db
    .delete(inspectionChecklistTable)
    .where(eq(inspectionChecklistTable.id, checklistId));
  await changed(checklist.projectId, userId, checklistId);
  return { id: checklistId };
}
