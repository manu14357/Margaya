import { and, desc, eq, gt, notInArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  calibrationRecordTable,
  gaugeTable,
  inspectionAnswerTable,
  inspectionChecklistVersionTable,
  inspectionLotTable,
  inspectionMeasurementTable,
  inspectionPlanCharacteristicTable,
  inspectionRunTable,
  itemTable,
  taskTable,
} from "../database/schema";
import { lotInView } from "../inspection-lot/project";
import { withUnreadTasks } from "../project/visibility";

// What a failed calibration puts in doubt: the inspection results measured
// with the gauge since its last good calibration. Derived on every read, so
// a passing calibration clears it. Work in projects the caller can't see is
// left out.

const ROWS_MAX = 500;

export type ImpactResult = {
  kind: "lot" | "inspection";
  /** The inspection lot, or the inspection's task. */
  recordId: string;
  projectId: string | null;
  number: string;
  subject: string | null;
  characteristic: string;
  value: string | null;
  result: "pass" | "fail" | null;
  recordedAt: Date;
};

/** The newest failure still standing, and the last pass before it. */
async function failedPeriod(registerItemId: string) {
  const records = await db
    .select({
      id: calibrationRecordTable.id,
      at: calibrationRecordTable.calibratedAt,
      result: calibrationRecordTable.result,
    })
    .from(calibrationRecordTable)
    .where(eq(calibrationRecordTable.registerItemId, registerItemId))
    .orderBy(
      desc(calibrationRecordTable.calibratedAt),
      desc(calibrationRecordTable.createdAt),
    );
  // Nothing in doubt unless the newest calibration failed. Several failures
  // in a row still reach back to the last pass.
  if (records[0]?.result !== "fail") return null;
  const lastPass = records.find(({ result }) => result === "pass");
  return { failedAt: records[0].at, since: lastPass?.at ?? null };
}

export async function calibrationImpact(
  registerItemId: string,
  hidden: readonly string[],
) {
  const [gauge] = await db
    .select({ id: gaugeTable.registerItemId })
    .from(gaugeTable)
    .where(eq(gaugeTable.registerItemId, registerItemId))
    .limit(1);
  if (!gauge) {
    throw new HTTPException(404, { message: "This asset is not a gauge" });
  }
  const period = await failedPeriod(registerItemId);
  const unread = await withUnreadTasks(hidden);
  if (!period) {
    return { failedAt: null, since: null, results: [], more: false };
  }
  const [measured, answered] = await Promise.all([
    db
      .select({
        lotId: inspectionLotTable.id,
        number: inspectionLotTable.number,
        itemNumber: itemTable.number,
        itemName: itemTable.name,
        characteristic: inspectionPlanCharacteristicTable.name,
        unit: inspectionPlanCharacteristicTable.unit,
        numberValue: inspectionMeasurementTable.numberValue,
        choiceValue: inspectionMeasurementTable.choiceValue,
        result: inspectionMeasurementTable.result,
        recordedAt: inspectionMeasurementTable.recordedAt,
      })
      .from(inspectionMeasurementTable)
      .innerJoin(
        inspectionLotTable,
        eq(inspectionLotTable.id, inspectionMeasurementTable.lotId),
      )
      .innerJoin(
        inspectionPlanCharacteristicTable,
        eq(
          inspectionPlanCharacteristicTable.id,
          inspectionMeasurementTable.characteristicId,
        ),
      )
      .leftJoin(itemTable, eq(itemTable.id, inspectionLotTable.itemId))
      .where(
        and(
          eq(inspectionMeasurementTable.gaugeId, registerItemId),
          period.since
            ? gt(inspectionMeasurementTable.recordedAt, period.since)
            : undefined,
          lotInView(hidden),
        ),
      )
      .orderBy(desc(inspectionMeasurementTable.recordedAt))
      .limit(ROWS_MAX + 1),
    db
      .select({
        taskId: inspectionRunTable.taskId,
        projectId: inspectionRunTable.projectId,
        title: taskTable.title,
        sections: inspectionChecklistVersionTable.sections,
        itemId: inspectionAnswerTable.itemId,
        numberValue: inspectionAnswerTable.numberValue,
        result: inspectionAnswerTable.result,
        recordedAt: inspectionAnswerTable.updatedAt,
      })
      .from(inspectionAnswerTable)
      .innerJoin(
        inspectionRunTable,
        eq(inspectionRunTable.id, inspectionAnswerTable.runId),
      )
      .innerJoin(taskTable, eq(taskTable.id, inspectionRunTable.taskId))
      .leftJoin(
        inspectionChecklistVersionTable,
        eq(inspectionChecklistVersionTable.id, inspectionRunTable.versionId),
      )
      .where(
        and(
          eq(inspectionAnswerTable.gaugeId, registerItemId),
          period.since
            ? gt(inspectionAnswerTable.updatedAt, period.since)
            : undefined,
          // Checks of a checklist belong to their task.
          unread.length > 0
            ? notInArray(taskTable.projectId, unread)
            : undefined,
        ),
      )
      .orderBy(desc(inspectionAnswerTable.updatedAt))
      .limit(ROWS_MAX + 1),
  ]);
  const amount = (value: number | null, unit: string | null | undefined) =>
    value === null ? null : unit ? `${value} ${unit}` : String(value);
  const results: ImpactResult[] = [
    ...measured.map(
      (row): ImpactResult => ({
        kind: "lot",
        recordId: row.lotId,
        projectId: null,
        number: row.number,
        subject: row.itemNumber ? `${row.itemNumber} · ${row.itemName}` : null,
        characteristic: row.characteristic,
        value: amount(row.numberValue, row.unit) ?? row.choiceValue,
        result: row.result,
        recordedAt: row.recordedAt,
      }),
    ),
    ...answered.map((row): ImpactResult => {
      const item = row.sections
        ?.flatMap((section) => section.items)
        .find(({ id }) => id === row.itemId);
      return {
        kind: "inspection",
        recordId: row.taskId,
        projectId: row.projectId,
        number: row.title,
        subject: null,
        characteristic: item?.label ?? row.itemId,
        value: amount(row.numberValue, item?.unit),
        result:
          row.result === "pass" || row.result === "fail" ? row.result : null,
        recordedAt: row.recordedAt,
      };
    }),
  ].sort((a, b) => b.recordedAt.getTime() - a.recordedAt.getTime());
  return {
    failedAt: period.failedAt,
    since: period.since,
    results: results.slice(0, ROWS_MAX),
    more: results.length > ROWS_MAX,
  };
}
