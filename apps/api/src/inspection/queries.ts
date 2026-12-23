import { and, asc, eq, inArray, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  assetTable,
  inspectionAmendmentTable,
  inspectionAnswerTable,
  inspectionChecklistTable,
  inspectionChecklistVersionTable,
  inspectionRunTable,
  projectTable,
  registerItemTable,
  taskTable,
  userTable,
} from "../database/schema";
import { canSeeProject } from "../project/visibility";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { ATTACHMENT_SURFACE } from "../task-attachment/queries";
import { RUN_NOT_FOUND } from "./access";
import { completionBlockers, itemState, runProgress } from "./scoring";
import type { InspectionAnswerValues, InspectionSection } from "./types";

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type Reader = Pick<Transaction, "select">;

const performer = alias(userTable, "inspection_performer");

/** One run's list row: the run, its checklist, version, task and performer. */
export function selectRunSummaries(
  where: SQL | undefined,
  reader: Reader = db,
) {
  return reader
    .select({
      run: inspectionRunTable,
      checklistName: inspectionChecklistTable.name,
      version: inspectionChecklistVersionTable.version,
      taskTitle: taskTable.title,
      taskNumber: taskTable.number,
      taskProjectId: taskTable.projectId,
      slug: projectTable.slug,
      performerName: performer.name,
      performerImage: performer.image,
      assetCode: registerItemTable.code,
      assetName: registerItemTable.name,
      assetKind: registerItemTable.kind,
    })
    .from(inspectionRunTable)
    .innerJoin(
      inspectionChecklistTable,
      eq(inspectionChecklistTable.id, inspectionRunTable.checklistId),
    )
    .leftJoin(
      inspectionChecklistVersionTable,
      eq(inspectionChecklistVersionTable.id, inspectionRunTable.versionId),
    )
    .innerJoin(taskTable, eq(taskTable.id, inspectionRunTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(performer, eq(performer.id, inspectionRunTable.performedBy))
    .leftJoin(
      registerItemTable,
      eq(registerItemTable.id, inspectionRunTable.assetId),
    )
    .where(where);
}

export type RunSummaryRow = Awaited<
  ReturnType<typeof selectRunSummaries>
>[number];

/**
 * `assets`: the caller has asset:read. Without it the register item stays
 * out (its code and name are register data); the free-text location stays.
 */
export function toRunSummary(
  row: RunSummaryRow,
  { assets }: { assets: boolean },
) {
  const { run } = row;
  return {
    id: run.id,
    projectId: run.projectId,
    taskId: run.taskId,
    task: {
      id: run.taskId,
      key: formatTaskKey(row.slug, row.taskNumber),
      title: row.taskTitle,
      projectId: row.taskProjectId,
    },
    checklistId: run.checklistId,
    checklistName: row.checklistName,
    version: row.version ?? null,
    status: run.status,
    location: run.location,
    asset:
      assets && run.assetId && row.assetCode !== null && row.assetName !== null
        ? {
            id: run.assetId,
            code: row.assetCode,
            name: row.assetName,
            kind: row.assetKind ?? "asset",
          }
        : null,
    performer:
      run.performedBy && row.performerName !== null
        ? {
            id: run.performedBy,
            name: row.performerName,
            image: row.performerImage,
          }
        : null,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    score: run.score,
    outcome: run.outcome,
    criticalFailed: run.criticalFailed,
    failedCount: run.failedCount,
    amendedAt: run.amendedAt,
    createdAt: run.createdAt,
  };
}

/** The sections a run answers: its version, or the current one if pending. */
export async function runSections(
  run: { versionId: string | null; checklistId: string },
  reader: Reader = db,
): Promise<{ sections: InspectionSection[]; versionId: string }> {
  if (run.versionId) {
    const [version] = await reader
      .select({
        id: inspectionChecklistVersionTable.id,
        sections: inspectionChecklistVersionTable.sections,
      })
      .from(inspectionChecklistVersionTable)
      .where(eq(inspectionChecklistVersionTable.id, run.versionId))
      .limit(1);
    if (version) return { sections: version.sections, versionId: version.id };
  }
  return currentVersion(run.checklistId, reader);
}

export async function currentVersion(checklistId: string, reader: Reader = db) {
  const [row] = await reader
    .select({
      id: inspectionChecklistVersionTable.id,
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
    )
    .where(eq(inspectionChecklistTable.id, checklistId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: "Checklist not found" });
  return { sections: row.sections, versionId: row.id };
}

export async function loadAnswers(runId: string, reader: Reader = db) {
  return reader
    .select()
    .from(inspectionAnswerTable)
    .where(eq(inspectionAnswerTable.runId, runId));
}

export function answerValuesOf(
  row: Pick<
    typeof inspectionAnswerTable.$inferSelect,
    "result" | "numberValue" | "textValue" | "photoIds" | "comment"
  >,
): InspectionAnswerValues {
  return {
    result: row.result,
    numberValue: row.numberValue,
    textValue: row.textValue,
    photoIds: row.photoIds ?? [],
    comment: row.comment,
  };
}

export function answerMap(
  rows: readonly (typeof inspectionAnswerTable.$inferSelect)[],
) {
  return new Map(rows.map((row) => [row.itemId, answerValuesOf(row)]));
}

/** The run row with its checklist's settings; 404 when gone. */
export async function loadRun(runId: string, reader: Reader = db) {
  const [row] = await reader
    .select({
      run: inspectionRunTable,
      checklist: {
        id: inspectionChecklistTable.id,
        name: inspectionChecklistTable.name,
        passScore: inspectionChecklistTable.passScore,
        followUpMode: inspectionChecklistTable.followUpMode,
        followUpProjectId: inspectionChecklistTable.followUpProjectId,
        followUpAssigneeId: inspectionChecklistTable.followUpAssigneeId,
        followUpDueDays: inspectionChecklistTable.followUpDueDays,
        archivedAt: inspectionChecklistTable.archivedAt,
      },
    })
    .from(inspectionRunTable)
    .innerJoin(
      inspectionChecklistTable,
      eq(inspectionChecklistTable.id, inspectionRunTable.checklistId),
    )
    .where(eq(inspectionRunTable.id, runId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: RUN_NOT_FOUND });
  return row;
}

export type LoadedRun = Awaited<ReturnType<typeof loadRun>>;

export type Caller = {
  userId: string;
  /** project:update in the run's project. */
  canManage: boolean;
  /** task:update in the run's project. */
  canWrite: boolean;
  /** asset:read: runs show their register asset. */
  canReadAssets: boolean;
  /** asset:update: may set or change a run's register asset. */
  canUpdateAssets: boolean;
  apiBaseUrl: string;
};

async function peopleById(ids: readonly (string | null)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (wanted.length === 0) return new Map<string, never>();
  const rows = await db
    .select({ id: userTable.id, name: userTable.name, image: userTable.image })
    .from(userTable)
    .where(inArray(userTable.id, wanted));
  return new Map(rows.map((row) => [row.id, row]));
}

/** Follow-up tasks by id, as task references; hidden ones flagged. */
async function followUpRefs(taskIds: readonly string[], userId: string) {
  const out = new Map<
    string,
    { id: string; key: string; title: string; projectId: string } | "hidden"
  >();
  if (taskIds.length === 0) return out;
  const rows = await db
    .select({
      id: taskTable.id,
      title: taskTable.title,
      number: taskTable.number,
      projectId: taskTable.projectId,
      slug: projectTable.slug,
      taskDeletedAt: taskTable.deletedAt,
      projectDeletedAt: projectTable.deletedAt,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(inArray(taskTable.id, [...taskIds]));
  const visible = new Map<string, boolean>();
  for (const row of rows) {
    if (row.taskDeletedAt || row.projectDeletedAt) continue;
    let seen = visible.get(row.projectId);
    if (seen === undefined) {
      seen = await canSeeProject(userId, row.projectId);
      visible.set(row.projectId, seen);
    }
    out.set(
      row.id,
      seen
        ? {
            id: row.id,
            key: formatTaskKey(row.slug, row.number),
            title: row.title,
            projectId: row.projectId,
          }
        : "hidden",
    );
  }
  return out;
}

/** The full run as the API answers it, for one caller. */
export async function runDetail(runId: string, caller: Caller) {
  const [summaryRow] = await selectRunSummaries(
    eq(inspectionRunTable.id, runId),
  );
  if (!summaryRow) throw new HTTPException(404, { message: RUN_NOT_FOUND });
  const { run } = summaryRow;
  const { checklist } = await loadRun(runId);
  const [{ sections }, answers, amendments] = await Promise.all([
    runSections(run),
    loadAnswers(runId),
    db
      .select()
      .from(inspectionAmendmentTable)
      .where(eq(inspectionAmendmentTable.runId, runId))
      .orderBy(
        asc(inspectionAmendmentTable.createdAt),
        asc(inspectionAmendmentTable.id),
      ),
  ]);

  const photoIds = answers.flatMap((answer) => answer.photoIds ?? []);
  const photos = photoIds.length
    ? await db
        .select({ id: assetTable.id })
        .from(assetTable)
        .where(
          and(
            inArray(assetTable.id, photoIds),
            eq(assetTable.taskId, run.taskId),
            eq(assetTable.surface, ATTACHMENT_SURFACE),
          ),
        )
    : [];
  const livePhotos = new Set(photos.map((photo) => photo.id));
  const people = await peopleById([
    ...answers.map((answer) => answer.answeredBy),
    ...amendments.map((amendment) => amendment.userId),
    run.signOffBy,
  ]);
  const personRef = (id: string | null) =>
    id ? (people.get(id) ?? null) : null;
  const followUps = await followUpRefs(
    answers
      .map((answer) => answer.followUpTaskId)
      .filter((id): id is string => Boolean(id)),
    caller.userId,
  );

  const map = answerMap(answers);
  const items = new Map(
    sections.flatMap((section) => section.items).map((item) => [item.id, item]),
  );
  const isPerformer = run.performedBy === caller.userId;

  return {
    ...toRunSummary(summaryRow, { assets: caller.canReadAssets }),
    sections,
    passScore: checklist.passScore,
    followUpMode: checklist.followUpMode,
    answers: answers.map((answer) => {
      const item = items.get(answer.itemId);
      const followUp = answer.followUpTaskId
        ? followUps.get(answer.followUpTaskId)
        : undefined;
      return {
        itemId: answer.itemId,
        ...answerValuesOf(answer),
        state: item ? itemState(item, answerValuesOf(answer)) : "unanswered",
        photos: (answer.photoIds ?? [])
          .filter((id) => livePhotos.has(id))
          .map((id) => ({ id, url: `${caller.apiBaseUrl}/asset/${id}` })),
        followUpTask: followUp && followUp !== "hidden" ? followUp : null,
        followUpHidden: followUp === "hidden",
        answeredBy: personRef(answer.answeredBy),
        gaugeId: answer.gaugeId ?? null,
        gaugeStatus: answer.gaugeStatus ?? null,
        updatedAt: answer.updatedAt,
      };
    }),
    amendments: amendments.map((amendment) => ({
      id: amendment.id,
      itemId: amendment.itemId,
      before: amendment.before,
      after: amendment.after,
      reason: amendment.reason,
      scoreBefore: amendment.scoreBefore,
      scoreAfter: amendment.scoreAfter,
      outcomeBefore: amendment.outcomeBefore,
      outcomeAfter: amendment.outcomeAfter,
      user: personRef(amendment.userId),
      createdAt: amendment.createdAt,
    })),
    signOff:
      run.signOffAt && run.signOffStatement
        ? {
            by: personRef(run.signOffBy),
            at: run.signOffAt,
            statement: run.signOffStatement,
          }
        : null,
    progress: runProgress(sections, map),
    blockers:
      run.status === "in_progress" ? completionBlockers(sections, map) : [],
    canAnswer: run.status === "in_progress" && isPerformer && caller.canWrite,
    canAmend:
      run.status === "completed" &&
      caller.canWrite &&
      (isPerformer || caller.canManage),
    canDelete:
      caller.canWrite &&
      (run.status === "pending" ||
        (run.status === "in_progress" && (isPerformer || caller.canManage))),
  };
}
