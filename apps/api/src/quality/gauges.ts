import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  lt,
  or,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import type { ItemRow } from "../asset-register/service";
import db from "../database";
import {
  assetTable,
  calibrationRecordTable,
  columnTable,
  gaugeTable,
  gaugeTypeTable,
  projectTable,
  registerItemTable,
  taskRegisterItemTable,
  taskTable,
  userTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { withUnreadTasks } from "../project/visibility";
import type { SigningStep } from "../signature/service";
import updateTaskStatus from "../task/controllers/update-task-status";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { ATTACHMENT_SURFACE } from "../task-attachment/queries";
import { filterAssignableUsers } from "../utils/assert-assignable-user";
import { assertGaugeType } from "./gauge-types";
import { nextNumber, RECORD_TYPE, SEQUENCE, writeHistory } from "./platform";
import { type GaugeClock, gaugeStatus, nextCalibrationDue } from "./rules";
import { gaugeClock } from "./settings";
import {
  type CalibrationReading,
  type CalibrationResult,
  GAUGE_STATUSES,
  type GaugeRole,
  type GaugeStatus,
} from "./types";

// Gauges: register items with a 1:1 gauge row and append-only calibration
// records. The status is derived on every read from the newest result and
// the due date; nothing stored can go stale.

const GAUGE_NOT_FOUND = "This asset is not a gauge";
// Clock skew a "now" calibration from another device may carry.
const FUTURE_SKEW_MS = 5 * 60 * 1000;

// Where the gauge is kept: the register item's parent location.
const locationTable = alias(registerItemTable, "gauge_location");

function selectGauges(where: SQL | undefined) {
  return db
    .select({
      gauge: gaugeTable,
      code: registerItemTable.code,
      name: registerItemTable.name,
      registerStatus: registerItemTable.status,
      properties: registerItemTable.properties,
      locationId: locationTable.id,
      locationName: locationTable.name,
      ownerName: userTable.name,
      ownerImage: userTable.image,
      typeName: gaugeTypeTable.name,
    })
    .from(gaugeTable)
    .innerJoin(
      registerItemTable,
      eq(registerItemTable.id, gaugeTable.registerItemId),
    )
    .leftJoin(locationTable, eq(locationTable.id, registerItemTable.parentId))
    .leftJoin(userTable, eq(userTable.id, gaugeTable.ownerId))
    .leftJoin(gaugeTypeTable, eq(gaugeTypeTable.id, gaugeTable.gaugeTypeId))
    .where(where);
}

type GaugeRow = Awaited<ReturnType<typeof selectGauges>>[number];

function toGauge(row: GaugeRow, now: Date, clock: GaugeClock) {
  const { gauge } = row;
  return {
    registerItemId: gauge.registerItemId,
    number: gauge.number,
    code: row.code,
    name: row.name,
    registerStatus: row.registerStatus,
    status: gaugeStatus(gauge, now, clock),
    // The register item's own fields: maker, serial number and the like.
    properties: row.properties,
    location:
      row.locationId && row.locationName !== null
        ? { id: row.locationId, name: row.locationName }
        : null,
    gaugeRole: gauge.gaugeRole,
    gaugeType:
      gauge.gaugeTypeId && row.typeName !== null
        ? { id: gauge.gaugeTypeId, name: row.typeName }
        : null,
    calibrationIntervalDays: gauge.calibrationIntervalDays,
    lastCalibratedAt: gauge.lastCalibratedAt,
    lastResult: gauge.lastResult,
    nextCalibrationDue: gauge.nextCalibrationDue,
    owner:
      gauge.ownerId && row.ownerName !== null
        ? { id: gauge.ownerId, name: row.ownerName, image: row.ownerImage }
        : null,
    dueTaskId: gauge.dueTaskId,
  };
}

export function emptyStatusCounts(): Record<GaugeStatus, number> {
  return Object.fromEntries(
    GAUGE_STATUSES.map((status) => [status, 0]),
  ) as Record<GaugeStatus, number>;
}

/**
 * The workspace's gauges, soonest due first, with a count per status. Retired
 * ones are out of use: they are counted apart and listed only when asked for.
 */
export async function listGauges(
  workspaceId: string,
  filter: {
    status?: GaugeStatus;
    q?: string;
    retired?: "true" | "false";
    typeId?: string;
  },
  now: Date = new Date(),
) {
  const clock = await gaugeClock(workspaceId);
  const pattern = filter.q
    ? `%${filter.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`
    : null;
  const rows = await selectGauges(
    and(
      eq(gaugeTable.workspaceId, workspaceId),
      filter.typeId ? eq(gaugeTable.gaugeTypeId, filter.typeId) : undefined,
      pattern
        ? or(
            ilike(gaugeTable.number, pattern),
            ilike(registerItemTable.code, pattern),
            ilike(registerItemTable.name, pattern),
          )
        : undefined,
    ),
  ).orderBy(asc(gaugeTable.nextCalibrationDue), asc(registerItemTable.name));
  const all = rows.map((row) => toGauge(row, now, clock));
  const inUse = all.filter((gauge) => gauge.registerStatus !== "retired");
  const counts = emptyStatusCounts();
  for (const gauge of inUse) counts[gauge.status] += 1;
  const listed =
    filter.retired === "true"
      ? all.filter((gauge) => gauge.registerStatus === "retired")
      : inUse;
  return {
    gauges: filter.status
      ? listed.filter((gauge) => gauge.status === filter.status)
      : listed,
    counts,
    retiredCount: all.length - inUse.length,
  };
}

async function peopleById(ids: readonly (string | null)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (wanted.length === 0) {
    return new Map<
      string,
      { id: string; name: string; image: string | null }
    >();
  }
  const rows = await db
    .select({ id: userTable.id, name: userTable.name, image: userTable.image })
    .from(userTable)
    .where(inArray(userTable.id, wanted));
  return new Map(rows.map((row) => [row.id, row]));
}

/** A register item's calibration records, newest first. */
export async function listCalibrations(registerItemId: string) {
  const rows = await db
    .select()
    .from(calibrationRecordTable)
    .where(eq(calibrationRecordTable.registerItemId, registerItemId))
    .orderBy(
      desc(calibrationRecordTable.calibratedAt),
      desc(calibrationRecordTable.createdAt),
    );
  const people = await peopleById(
    rows.flatMap((row) => [row.performedBy, row.createdBy]),
  );
  const personOf = (id: string | null) =>
    id ? (people.get(id) ?? null) : null;
  return {
    records: rows.map((row) => ({
      id: row.id,
      registerItemId: row.registerItemId,
      calibratedAt: row.calibratedAt,
      result: row.result,
      asFound: row.asFound,
      asLeft: row.asLeft,
      standardUsed: row.standardUsed,
      temperature: row.temperature,
      humidity: row.humidity,
      performedBy: personOf(row.performedBy),
      performedByText: row.performedByText,
      taskId: row.taskId,
      certificateAttachmentId: row.certificateAttachmentId,
      note: row.note,
      createdBy: personOf(row.createdBy),
      createdAt: row.createdAt,
    })),
  };
}

export type WorkspaceCalibrationFilter = {
  from?: string;
  to?: string;
  result?: CalibrationResult;
  q?: string;
  limit?: number;
};

/**
 * Calibration records of every gauge in the workspace, newest first, each
 * with its gauge's number and name. Days are calendar days (UTC); `to`
 * includes its day. Retired gauges and gauges no longer tracked keep their
 * records, so they list too.
 */
export async function listWorkspaceCalibrations(
  workspaceId: string,
  filter: WorkspaceCalibrationFilter,
) {
  const where: SQL[] = [eq(calibrationRecordTable.workspaceId, workspaceId)];
  if (filter.from) {
    where.push(
      gte(
        calibrationRecordTable.calibratedAt,
        new Date(`${filter.from}T00:00:00Z`),
      ),
    );
  }
  if (filter.to) {
    const end = new Date(`${filter.to}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 1);
    where.push(lt(calibrationRecordTable.calibratedAt, end));
  }
  if (filter.result) {
    where.push(eq(calibrationRecordTable.result, filter.result));
  }
  const text = filter.q?.trim();
  if (text) {
    const pattern = `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    const match = or(
      ilike(gaugeTable.number, pattern),
      ilike(registerItemTable.name, pattern),
      ilike(registerItemTable.code, pattern),
      ilike(calibrationRecordTable.standardUsed, pattern),
      ilike(calibrationRecordTable.performedByText, pattern),
    );
    if (match) where.push(match);
  }
  const rows = await db
    .select({
      record: calibrationRecordTable,
      number: gaugeTable.number,
      name: registerItemTable.name,
    })
    .from(calibrationRecordTable)
    .innerJoin(
      registerItemTable,
      eq(registerItemTable.id, calibrationRecordTable.registerItemId),
    )
    .leftJoin(
      gaugeTable,
      eq(gaugeTable.registerItemId, calibrationRecordTable.registerItemId),
    )
    .where(and(...where))
    .orderBy(
      desc(calibrationRecordTable.calibratedAt),
      desc(calibrationRecordTable.createdAt),
    )
    .limit(Math.min(Math.max(filter.limit ?? 200, 1), 500));
  const people = await peopleById(rows.map((row) => row.record.performedBy));
  return {
    records: rows.map(({ record, number, name }) => ({
      id: record.id,
      registerItemId: record.registerItemId,
      gaugeNumber: number,
      gaugeName: name,
      calibratedAt: record.calibratedAt,
      result: record.result,
      standardUsed: record.standardUsed,
      performedBy: record.performedBy
        ? (people.get(record.performedBy) ?? null)
        : null,
      performedByText: record.performedByText,
      certificateAttachmentId: record.certificateAttachmentId,
      note: record.note,
    })),
  };
}

/** The open calibration task, unless it sits in a project the caller can't see. */
async function dueTaskOf(taskId: string | null, hidden: readonly string[]) {
  if (!taskId) return null;
  const [task] = await db
    .select({
      id: taskTable.id,
      number: taskTable.number,
      title: taskTable.title,
      projectId: taskTable.projectId,
      slug: projectTable.slug,
      deletedAt: taskTable.deletedAt,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(eq(taskTable.id, taskId))
    .limit(1);
  if (!task || task.deletedAt) return null;
  if ((await withUnreadTasks(hidden)).includes(task.projectId)) return null;
  return {
    id: task.id,
    key: formatTaskKey(task.slug, task.number),
    title: task.title,
    projectId: task.projectId,
  };
}

export async function gaugeDetail(
  item: ItemRow,
  hidden: readonly string[],
  now: Date = new Date(),
) {
  const clock = await gaugeClock(item.workspaceId);
  const [row] = await selectGauges(
    eq(gaugeTable.registerItemId, item.id),
  ).limit(1);
  if (!row) throw new HTTPException(404, { message: GAUGE_NOT_FOUND });
  const { records } = await listCalibrations(item.id);
  return {
    ...toGauge(row, now, clock),
    dueTask: await dueTaskOf(row.gauge.dueTaskId, hidden),
    records,
  };
}

async function assertMember(
  workspaceId: string,
  userId: string | null | undefined,
) {
  if (!userId) return;
  const allowed = await filterAssignableUsers([userId], workspaceId);
  if (!allowed.has(userId)) {
    throw new HTTPException(400, { message: "Not a member of this workspace" });
  }
}

/**
 * Makes a register item a gauge, or changes its gauge fields. A new gauge
 * takes the next gauge number; a changed interval moves the due date of
 * the newest passed calibration.
 */
export async function upsertGauge(
  item: ItemRow,
  userId: string,
  body: {
    gaugeRole?: GaugeRole;
    calibrationIntervalDays?: number;
    ownerId?: string | null;
    gaugeTypeId?: string | null;
  },
  hidden: readonly string[] = [],
) {
  if (item.kind !== "asset") {
    throw new HTTPException(400, { message: "Only an asset can be a gauge" });
  }
  await assertMember(item.workspaceId, body.ownerId);
  const created = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(gaugeTable)
      .where(eq(gaugeTable.registerItemId, item.id))
      .for("update");
    if (!existing) {
      if (body.gaugeTypeId) {
        await assertGaugeType(item.workspaceId, body.gaugeTypeId, null);
      }
      const number = await nextNumber(tx, item.workspaceId, SEQUENCE.gauge);
      await tx.insert(gaugeTable).values({
        registerItemId: item.id,
        workspaceId: item.workspaceId,
        number,
        gaugeRole: body.gaugeRole ?? "working",
        gaugeTypeId: body.gaugeTypeId ?? null,
        calibrationIntervalDays: body.calibrationIntervalDays ?? 180,
        ownerId: body.ownerId ?? null,
        createdBy: userId,
      });
      // Calibrations recorded while it was not a gauge still count.
      await syncFromRecords(tx, item.id, body.calibrationIntervalDays ?? 180);
      await writeHistory(tx, {
        workspaceId: item.workspaceId,
        recordType: RECORD_TYPE.gauge,
        recordId: item.id,
        action: "created",
        actorId: userId,
        changes: { number },
      });
      return true;
    }
    const changes: Partial<typeof gaugeTable.$inferInsert> = {};
    if (body.gaugeRole !== undefined && body.gaugeRole !== existing.gaugeRole) {
      changes.gaugeRole = body.gaugeRole;
    }
    if (body.ownerId !== undefined && body.ownerId !== existing.ownerId) {
      changes.ownerId = body.ownerId;
    }
    if (
      body.gaugeTypeId !== undefined &&
      body.gaugeTypeId !== existing.gaugeTypeId
    ) {
      if (body.gaugeTypeId) {
        await assertGaugeType(
          item.workspaceId,
          body.gaugeTypeId,
          existing.gaugeTypeId,
        );
      }
      changes.gaugeTypeId = body.gaugeTypeId;
    }
    // The history names the type, not its id.
    const { gaugeTypeId: typeChange, ...logged } = changes;
    const typeName =
      typeChange === undefined
        ? undefined
        : typeChange
          ? ((
              await tx
                .select({ name: gaugeTypeTable.name })
                .from(gaugeTypeTable)
                .where(eq(gaugeTypeTable.id, typeChange))
                .limit(1)
            )[0]?.name ?? null)
          : null;
    if (
      body.calibrationIntervalDays !== undefined &&
      body.calibrationIntervalDays !== existing.calibrationIntervalDays
    ) {
      changes.calibrationIntervalDays = body.calibrationIntervalDays;
      if (existing.lastCalibratedAt && existing.lastResult) {
        changes.nextCalibrationDue = nextCalibrationDue(
          existing.lastCalibratedAt,
          existing.lastResult,
          body.calibrationIntervalDays,
        );
      }
    }
    if (Object.keys(changes).length > 0) {
      await tx
        .update(gaugeTable)
        .set(changes)
        .where(eq(gaugeTable.registerItemId, item.id));
      await writeHistory(tx, {
        workspaceId: item.workspaceId,
        recordType: RECORD_TYPE.gauge,
        recordId: item.id,
        action: "updated",
        actorId: userId,
        changes: {
          ...logged,
          ...(typeName === undefined ? {} : { gaugeType: typeName }),
        },
      });
    }
    return false;
  });
  await publishEvent("quality.gauge_changed", {
    workspaceId: item.workspaceId,
    registerItemId: item.id,
    userId,
    created,
  });
  return gaugeDetail(item, hidden);
}

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Points the gauge's last-calibration fields at its newest record. */
async function syncFromRecords(
  tx: Transaction,
  registerItemId: string,
  intervalDays: number,
) {
  const [newest] = await tx
    .select({
      calibratedAt: calibrationRecordTable.calibratedAt,
      result: calibrationRecordTable.result,
    })
    .from(calibrationRecordTable)
    .where(eq(calibrationRecordTable.registerItemId, registerItemId))
    .orderBy(
      desc(calibrationRecordTable.calibratedAt),
      desc(calibrationRecordTable.createdAt),
    )
    .limit(1);
  if (!newest) return;
  await tx
    .update(gaugeTable)
    .set({
      lastCalibratedAt: newest.calibratedAt,
      lastResult: newest.result,
      nextCalibrationDue: nextCalibrationDue(
        newest.calibratedAt,
        newest.result,
        intervalDays,
      ),
    })
    .where(eq(gaugeTable.registerItemId, registerItemId));
}

/**
 * Stops treating the item as a gauge. Its calibration records stay on the
 * register item, so making it a gauge again brings its history back.
 */
export async function removeGauge(item: ItemRow, userId: string) {
  await db.transaction(async (tx) => {
    const [removed] = await tx
      .delete(gaugeTable)
      .where(eq(gaugeTable.registerItemId, item.id))
      .returning({ number: gaugeTable.number });
    if (!removed) throw new HTTPException(404, { message: GAUGE_NOT_FOUND });
    await writeHistory(tx, {
      workspaceId: item.workspaceId,
      recordType: RECORD_TYPE.gauge,
      recordId: item.id,
      action: "removed",
      actorId: userId,
      changes: { number: removed.number },
    });
  });
  await publishEvent("quality.gauge_changed", {
    workspaceId: item.workspaceId,
    registerItemId: item.id,
    userId,
    removed: true,
  });
  return { id: item.id };
}

type ReadingInput = {
  label: string;
  nominal?: number | null;
  reading?: number | null;
  unit?: string | null;
};

const readings = (input: ReadingInput[] | undefined): CalibrationReading[] =>
  (input ?? []).map((row) => ({
    label: row.label,
    nominal: row.nominal ?? null,
    reading: row.reading ?? null,
    unit: row.unit?.trim() || null,
  }));

/**
 * Finishes the calibration task the hourly job opened, once the calibration
 * passed. The record is what counts: a caller without task:update there, a
 * project without a completed column or a column that waits for approval
 * leaves the task open.
 */
async function finishDueTask(
  taskId: string,
  userId: string,
  mayUpdate: (projectId: string) => Promise<boolean>,
) {
  const [task] = await db
    .select({
      projectId: taskTable.projectId,
      completedAt: taskTable.completedAt,
      deletedAt: taskTable.deletedAt,
    })
    .from(taskTable)
    .where(eq(taskTable.id, taskId))
    .limit(1);
  if (!task || task.completedAt || task.deletedAt) return;
  if (!(await mayUpdate(task.projectId))) return;
  const [column] = await db
    .select({ slug: columnTable.slug })
    .from(columnTable)
    .where(
      and(
        eq(columnTable.projectId, task.projectId),
        eq(columnTable.group, "completed"),
      ),
    )
    .orderBy(asc(columnTable.position))
    .limit(1);
  if (!column) return;
  try {
    await updateTaskStatus({
      id: taskId,
      status: column.slug,
      currentUserId: userId,
    });
  } catch (error) {
    if (!(error instanceof HTTPException)) throw error;
  }
}

/**
 * Appends a calibration record. A record older than the newest one is
 * history only; the newest one sets the gauge's result and due date (a
 * fail makes it due at once). Records are never edited or deleted. A gauge
 * with an open calibration task links the record to it, and a pass finishes
 * that task.
 */
export async function recordCalibration(
  item: ItemRow,
  userId: string,
  body: {
    calibratedAt: string;
    result: CalibrationResult;
    asFound?: ReadingInput[];
    asLeft?: ReadingInput[];
    standardUsed?: string | null;
    temperature?: number | null;
    humidity?: number | null;
    performedBy?: string | null;
    performedByText?: string | null;
    taskId?: string | null;
    certificateAttachmentId?: string | null;
    note?: string | null;
  },
  caller: {
    hidden?: readonly string[];
    mayUpdateTask?: (projectId: string) => Promise<boolean>;
    /** The e-signature, when the workspace asks one for calibrations. */
    sign?: SigningStep;
  } = {},
  now: Date = new Date(),
) {
  const calibratedAt = new Date(body.calibratedAt);
  if (calibratedAt.getTime() > now.getTime() + FUTURE_SKEW_MS) {
    throw new HTTPException(400, {
      message: "A calibration cannot be dated in the future",
    });
  }
  const performedBy =
    body.performedBy === undefined
      ? body.performedByText
        ? null
        : userId
      : body.performedBy;
  await assertMember(item.workspaceId, performedBy);
  if (body.taskId) {
    const [link] = await db
      .select({ taskId: taskRegisterItemTable.taskId })
      .from(taskRegisterItemTable)
      .innerJoin(taskTable, eq(taskTable.id, taskRegisterItemTable.taskId))
      .where(
        and(
          eq(taskRegisterItemTable.taskId, body.taskId),
          eq(taskRegisterItemTable.registerItemId, item.id),
        ),
      )
      .limit(1);
    if (!link) {
      throw new HTTPException(400, {
        message: "The calibration task must be linked to this gauge",
      });
    }
  }
  if (body.certificateAttachmentId) {
    if (!body.taskId) {
      throw new HTTPException(400, {
        message: "A certificate is an attachment of the calibration task",
      });
    }
    const [attachment] = await db
      .select({ id: assetTable.id })
      .from(assetTable)
      .where(
        and(
          eq(assetTable.id, body.certificateAttachmentId),
          eq(assetTable.taskId, body.taskId),
          eq(assetTable.surface, ATTACHMENT_SURFACE),
        ),
      )
      .limit(1);
    if (!attachment) {
      throw new HTTPException(400, {
        message: "The certificate is not an attachment of the calibration task",
      });
    }
  }

  const signed = (recordId: string | null) => ({
    gauge: item.id,
    record: recordId,
    calibratedAt,
    result: body.result,
    asFound: readings(body.asFound),
    asLeft: readings(body.asLeft),
    standardUsed: body.standardUsed || null,
    performedBy: performedBy ?? null,
    performedByText: body.performedByText || null,
  });
  await caller.sign?.check(signed(null));

  const outcome = await db.transaction(async (tx) => {
    const [gauge] = await tx
      .select()
      .from(gaugeTable)
      .where(eq(gaugeTable.registerItemId, item.id))
      .for("update");
    if (!gauge) throw new HTTPException(404, { message: GAUGE_NOT_FOUND });
    const [record] = await tx
      .insert(calibrationRecordTable)
      .values({
        workspaceId: item.workspaceId,
        registerItemId: item.id,
        calibratedAt,
        result: body.result,
        asFound: readings(body.asFound),
        asLeft: readings(body.asLeft),
        standardUsed: body.standardUsed || null,
        temperature: body.temperature ?? null,
        humidity: body.humidity ?? null,
        performedBy: performedBy ?? null,
        performedByText: body.performedByText || null,
        taskId: body.taskId === undefined ? gauge.dueTaskId : body.taskId,
        certificateAttachmentId: body.certificateAttachmentId ?? null,
        note: body.note || null,
        createdBy: userId,
      })
      .returning({ id: calibrationRecordTable.id });
    const newest =
      !gauge.lastCalibratedAt ||
      calibratedAt.getTime() >= gauge.lastCalibratedAt.getTime();
    if (newest) {
      await tx
        .update(gaugeTable)
        .set({
          lastCalibratedAt: calibratedAt,
          lastResult: body.result,
          nextCalibrationDue: nextCalibrationDue(
            calibratedAt,
            body.result,
            gauge.calibrationIntervalDays,
          ),
          // A pass re-arms the due alert for the next due date.
          ...(body.result === "pass"
            ? { dueTaskId: null, alertedDueAt: null }
            : {}),
        })
        .where(eq(gaugeTable.registerItemId, item.id));
    }
    await writeHistory(tx, {
      workspaceId: item.workspaceId,
      recordType: RECORD_TYPE.gauge,
      recordId: item.id,
      action: "calibration_recorded",
      actorId: userId,
      changes: { recordId: record?.id ?? null, result: body.result },
    });
    await caller.sign?.save(tx, signed(record?.id ?? null));
    return {
      recordId: record?.id ?? null,
      newest,
      number: gauge.number,
      dueTaskId: gauge.dueTaskId,
    };
  });

  const event = {
    workspaceId: item.workspaceId,
    registerItemId: item.id,
    gaugeNumber: outcome.number,
    recordId: outcome.recordId,
    result: body.result,
    taskId: body.taskId ?? null,
    userId,
  };
  await publishEvent("quality.calibration_recorded", event);
  if (body.result === "fail" && outcome.newest) {
    await publishEvent("quality.gauge_failed", event);
  }
  if (
    body.result === "pass" &&
    outcome.newest &&
    outcome.dueTaskId &&
    caller.mayUpdateTask
  ) {
    await finishDueTask(outcome.dueTaskId, userId, caller.mayUpdateTask);
  }
  return gaugeDetail(item, caller.hidden ?? [], now);
}
