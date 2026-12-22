import { and, desc, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type { ItemRow } from "../asset-register/service";
import db from "../database";
import { gaugeStudyTable, gaugeTable, userTable } from "../database/schema";
import { publishEvent } from "../events";
import {
  analyseStudy,
  averageRangeFits,
  filledCount,
  isComplete,
  MsaError,
  type MsaMethod,
  type MsaReadings,
} from "./msa";
import { RECORD_TYPE, writeHistory } from "./platform";

// Gauge R&R studies on one gauge. The results are worked out on every save
// and kept with the study, so lists and the PDF read them without redoing
// the math; they stay null while readings are missing.

export const GAUGE_STUDY_NOT_FOUND = "Gauge R&R study not found";
const NOT_A_GAUGE = "This asset is not a gauge";
const LIST_MAX = 100;

type StudyRow = typeof gaugeStudyTable.$inferSelect;

export type StudyInput = {
  name?: string;
  method?: MsaMethod;
  studiedOn?: string;
  operators?: string[];
  partCount?: number;
  trialCount?: number;
  unit?: string | null;
  tolerance?: number | null;
  note?: string | null;
  readings?: MsaReadings;
};

const today = () => new Date().toISOString().slice(0, 10);

/** An empty grid, or the old one cut or padded to a new shape. */
export function reshape(
  readings: MsaReadings | null,
  operators: number,
  parts: number,
  trials: number,
): MsaReadings {
  return Array.from({ length: operators }, (_, o) =>
    Array.from({ length: parts }, (_, p) =>
      Array.from({ length: trials }, (_, t) => readings?.[o]?.[p]?.[t] ?? null),
    ),
  );
}

function badRequest(message: string): never {
  throw new HTTPException(400, { message });
}

function matches(
  readings: MsaReadings,
  operators: number,
  parts: number,
  trials: number,
) {
  return (
    readings.length === operators &&
    readings.every(
      (operator) =>
        operator.length === parts &&
        operator.every((part) => part.length === trials),
    )
  );
}

/** Checks a whole study and works out its results. */
function settle(study: {
  method: MsaMethod;
  operators: string[];
  partCount: number;
  trialCount: number;
  readings: MsaReadings;
  tolerance: number | null;
}) {
  const shape = {
    operators: study.operators.length,
    parts: study.partCount,
    trials: study.trialCount,
  };
  if (!matches(study.readings, shape.operators, shape.parts, shape.trials)) {
    badRequest(
      `readings: expected ${shape.operators} operators x ${shape.parts} parts x ${shape.trials} trials`,
    );
  }
  if (study.method === "average_range" && !averageRangeFits(shape)) {
    badRequest(
      "method: the average and range method takes 2 or 3 operators, 2 or 3 trials and 2 to 10 parts; use ANOVA",
    );
  }
  if (!isComplete(study.readings)) return null;
  try {
    return analyseStudy(study.method, study.readings, study.tolerance);
  } catch (error) {
    if (error instanceof MsaError) badRequest(error.message);
    throw error;
  }
}

async function assertGauge(item: ItemRow) {
  const [gauge] = await db
    .select({ id: gaugeTable.registerItemId })
    .from(gaugeTable)
    .where(eq(gaugeTable.registerItemId, item.id))
    .limit(1);
  if (!gauge) throw new HTTPException(404, { message: NOT_A_GAUGE });
}

function summary(row: StudyRow) {
  const { filled, total } = filledCount(row.readings);
  return {
    id: row.id,
    registerItemId: row.registerItemId,
    name: row.name,
    method: row.method,
    studiedOn: row.studiedOn,
    operators: row.operators,
    partCount: row.partCount,
    trialCount: row.trialCount,
    unit: row.unit,
    tolerance: row.tolerance,
    filled,
    total,
    grrPercent: row.results?.grrPercent ?? null,
    ndc: row.results?.ndc ?? null,
    verdict: row.results?.verdict ?? null,
    basis: row.results?.basis ?? null,
    updatedAt: row.updatedAt,
  };
}

/** A gauge's studies, newest first. */
export async function listGaugeStudies(item: ItemRow) {
  await assertGauge(item);
  const rows = await db
    .select()
    .from(gaugeStudyTable)
    .where(eq(gaugeStudyTable.registerItemId, item.id))
    .orderBy(desc(gaugeStudyTable.studiedOn), desc(gaugeStudyTable.createdAt))
    .limit(LIST_MAX);
  return { studies: rows.map(summary) };
}

async function findStudy(item: ItemRow, studyId: string) {
  const [row] = await db
    .select()
    .from(gaugeStudyTable)
    .where(
      and(
        eq(gaugeStudyTable.id, studyId),
        eq(gaugeStudyTable.registerItemId, item.id),
        eq(gaugeStudyTable.workspaceId, item.workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: GAUGE_STUDY_NOT_FOUND });
  return row;
}

async function detail(row: StudyRow) {
  const ids = [row.createdBy, row.updatedBy].filter(
    (id): id is string => id !== null,
  );
  const people =
    ids.length === 0
      ? []
      : await db
          .select({
            id: userTable.id,
            name: userTable.name,
            image: userTable.image,
          })
          .from(userTable)
          .where(inArray(userTable.id, ids));
  const person = (id: string | null) =>
    people.find((entry) => entry.id === id) ?? null;
  return {
    ...summary(row),
    readings: row.readings,
    results: row.results,
    note: row.note,
    createdBy: person(row.createdBy),
    updatedBy: person(row.updatedBy),
    createdAt: row.createdAt,
  };
}

export async function getGaugeStudy(item: ItemRow, studyId: string) {
  await assertGauge(item);
  return detail(await findStudy(item, studyId));
}

async function changed(item: ItemRow, userId: string) {
  // The Quality screens' hint; it names only the workspace.
  await publishEvent("quality.gauge_changed", {
    workspaceId: item.workspaceId,
    registerItemId: item.id,
    userId,
    created: false,
  });
}

export async function createGaugeStudy(
  item: ItemRow,
  userId: string,
  input: StudyInput & {
    name: string;
    method: MsaMethod;
    operators: string[];
    partCount: number;
    trialCount: number;
  },
) {
  await assertGauge(item);
  const readings =
    input.readings ??
    reshape(null, input.operators.length, input.partCount, input.trialCount);
  const tolerance = input.tolerance ?? null;
  const results = settle({ ...input, readings, tolerance });
  const row = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(gaugeStudyTable)
      .values({
        workspaceId: item.workspaceId,
        registerItemId: item.id,
        name: input.name,
        method: input.method,
        studiedOn: input.studiedOn ?? today(),
        operators: input.operators,
        partCount: input.partCount,
        trialCount: input.trialCount,
        readings,
        unit: input.unit?.trim() || null,
        tolerance,
        results,
        note: input.note?.trim() || null,
        createdBy: userId,
        updatedBy: userId,
      })
      .returning();
    await writeHistory(tx, {
      workspaceId: item.workspaceId,
      recordType: RECORD_TYPE.gauge,
      recordId: item.id,
      action: "study_added",
      actorId: userId,
      changes: { studyId: created?.id ?? null, name: input.name },
    });
    return created as StudyRow;
  });
  await changed(item, userId);
  return detail(row);
}

export async function updateGaugeStudy(
  item: ItemRow,
  studyId: string,
  userId: string,
  input: StudyInput,
) {
  await assertGauge(item);
  const row = await db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(gaugeStudyTable)
      .where(
        and(
          eq(gaugeStudyTable.id, studyId),
          eq(gaugeStudyTable.registerItemId, item.id),
        ),
      )
      .for("update");
    if (!current) {
      throw new HTTPException(404, { message: GAUGE_STUDY_NOT_FOUND });
    }
    const operators = input.operators ?? current.operators;
    const partCount = input.partCount ?? current.partCount;
    const trialCount = input.trialCount ?? current.trialCount;
    // A new size keeps the readings that still have a place.
    const readings =
      input.readings ??
      reshape(current.readings, operators.length, partCount, trialCount);
    const method = input.method ?? current.method;
    const tolerance =
      input.tolerance === undefined ? current.tolerance : input.tolerance;
    const results = settle({
      method,
      operators,
      partCount,
      trialCount,
      readings,
      tolerance,
    });
    const [updated] = await tx
      .update(gaugeStudyTable)
      .set({
        name: input.name ?? current.name,
        method,
        studiedOn: input.studiedOn ?? current.studiedOn,
        operators,
        partCount,
        trialCount,
        readings,
        unit:
          input.unit === undefined ? current.unit : input.unit?.trim() || null,
        tolerance,
        results,
        note:
          input.note === undefined ? current.note : input.note?.trim() || null,
        updatedBy: userId,
      })
      .where(eq(gaugeStudyTable.id, current.id))
      .returning();
    return updated as StudyRow;
  });
  await changed(item, userId);
  return detail(row);
}

export async function deleteGaugeStudy(
  item: ItemRow,
  studyId: string,
  userId: string,
) {
  await assertGauge(item);
  const study = await findStudy(item, studyId);
  await db.transaction(async (tx) => {
    await tx.delete(gaugeStudyTable).where(eq(gaugeStudyTable.id, study.id));
    await writeHistory(tx, {
      workspaceId: item.workspaceId,
      recordType: RECORD_TYPE.gauge,
      recordId: item.id,
      action: "study_removed",
      actorId: userId,
      changes: { studyId: study.id, name: study.name },
    });
  });
  await changed(item, userId);
  return { id: study.id };
}

/** The newest studies with results, for the gauge's PDF. */
export async function studiesForPdf(registerItemId: string) {
  const rows = await db
    .select()
    .from(gaugeStudyTable)
    .where(eq(gaugeStudyTable.registerItemId, registerItemId))
    .orderBy(desc(gaugeStudyTable.studiedOn), desc(gaugeStudyTable.createdAt))
    .limit(20);
  return rows;
}
