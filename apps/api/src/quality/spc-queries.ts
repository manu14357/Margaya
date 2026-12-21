import {
  and,
  asc,
  count,
  countDistinct,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  max,
  ne,
  or,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inspectionLotTable,
  inspectionMeasurementTable,
  inspectionPlanCharacteristicTable,
  inspectionPlanTable,
  itemTable,
} from "../database/schema";
import { lotInView } from "../inspection-lot/project";
import { escapeLikePattern } from "../search/like-pattern";
import { analyse } from "./spc";

// Reads for the SPC charts: the numeric characteristics that have readings,
// and one characteristic's readings across the revisions of its plan. Lots
// of projects the caller can't see are left out.

const LIST_MAX = 200;
const LOTS_DEFAULT = 50;

const numeric = and(
  eq(inspectionPlanCharacteristicTable.kind, "number"),
  isNotNull(inspectionMeasurementTable.numberValue),
  ne(inspectionLotTable.status, "cancelled"),
);

/** Characteristics with at least two readings, the latest measured first. */
export async function spcCharacteristics(
  workspaceId: string,
  query: { q?: string; itemId?: string },
  hidden: readonly string[],
) {
  const pattern = query.q?.trim() && `%${escapeLikePattern(query.q.trim())}%`;
  const last = max(inspectionMeasurementTable.recordedAt);
  const rows = await db
    .select({
      familyId: inspectionPlanTable.familyId,
      key: inspectionPlanCharacteristicTable.key,
      characteristicId: max(inspectionPlanCharacteristicTable.id),
      readings: count(),
      lots: countDistinct(inspectionMeasurementTable.lotId),
      lastAt: last,
    })
    .from(inspectionMeasurementTable)
    .innerJoin(
      inspectionPlanCharacteristicTable,
      eq(
        inspectionPlanCharacteristicTable.id,
        inspectionMeasurementTable.characteristicId,
      ),
    )
    .innerJoin(
      inspectionPlanTable,
      eq(inspectionPlanTable.id, inspectionPlanCharacteristicTable.planId),
    )
    .innerJoin(
      inspectionLotTable,
      eq(inspectionLotTable.id, inspectionMeasurementTable.lotId),
    )
    .leftJoin(itemTable, eq(itemTable.id, inspectionPlanTable.itemId))
    .where(
      and(
        eq(inspectionMeasurementTable.workspaceId, workspaceId),
        numeric,
        query.itemId ? eq(inspectionPlanTable.itemId, query.itemId) : undefined,
        pattern
          ? or(
              ilike(inspectionPlanCharacteristicTable.name, pattern),
              ilike(inspectionPlanTable.name, pattern),
              ilike(inspectionPlanTable.number, pattern),
              ilike(itemTable.number, pattern),
              ilike(itemTable.name, pattern),
            )
          : undefined,
        lotInView(hidden),
      ),
    )
    .groupBy(
      inspectionPlanTable.familyId,
      inspectionPlanCharacteristicTable.key,
    )
    .orderBy(desc(last))
    .limit(LIST_MAX);
  const charted = rows.filter((row) => row.readings >= 2);
  const names = await newestCharacteristics(
    workspaceId,
    charted.map((row) => row.familyId),
  );
  return charted.flatMap((row) => {
    const named = names.get(`${row.familyId}:${row.key}`);
    return named && row.lastAt
      ? [
          {
            ...named,
            readings: row.readings,
            lots: row.lots,
            lastMeasuredAt: row.lastAt,
          },
        ]
      : [];
  });
}

/**
 * Per plan family and key: the name, limits and unit of the newest revision
 * that has the characteristic (a draft's limits are not in force yet).
 */
async function newestCharacteristics(
  workspaceId: string,
  familyIds: readonly string[],
) {
  const found = new Map<string, Awaited<ReturnType<typeof read>>[number]>();
  const read = () =>
    db
      .select({
        familyId: inspectionPlanTable.familyId,
        key: inspectionPlanCharacteristicTable.key,
        name: inspectionPlanCharacteristicTable.name,
        unit: inspectionPlanCharacteristicTable.unit,
        nominal: inspectionPlanCharacteristicTable.nominal,
        lowerLimit: inspectionPlanCharacteristicTable.lowerLimit,
        upperLimit: inspectionPlanCharacteristicTable.upperLimit,
        planId: inspectionPlanTable.id,
        planNumber: inspectionPlanTable.number,
        planName: inspectionPlanTable.name,
        itemId: itemTable.id,
        itemNumber: itemTable.number,
        itemName: itemTable.name,
      })
      .from(inspectionPlanCharacteristicTable)
      .innerJoin(
        inspectionPlanTable,
        eq(inspectionPlanTable.id, inspectionPlanCharacteristicTable.planId),
      )
      .leftJoin(itemTable, eq(itemTable.id, inspectionPlanTable.itemId))
      .where(
        and(
          eq(inspectionPlanTable.workspaceId, workspaceId),
          inArray(inspectionPlanTable.familyId, [...new Set(familyIds)]),
          eq(inspectionPlanCharacteristicTable.kind, "number"),
          ne(inspectionPlanTable.status, "draft"),
        ),
      )
      .orderBy(desc(inspectionPlanTable.revision));
  if (familyIds.length === 0) return found;
  for (const row of await read()) {
    const key = `${row.familyId}:${row.key}`;
    if (!found.has(key)) found.set(key, row);
  }
  return found;
}

/** One characteristic's control chart over its newest lots. */
export async function spcChart(
  workspaceId: string,
  query: { familyId: string; key: string; lots?: number },
  hidden: readonly string[],
) {
  const characteristic = (
    await newestCharacteristics(workspaceId, [query.familyId])
  ).get(`${query.familyId}:${query.key}`);
  if (!characteristic) {
    throw new HTTPException(404, { message: "Characteristic not found" });
  }
  const newest = await db
    .selectDistinct({
      id: inspectionLotTable.id,
      createdAt: inspectionLotTable.createdAt,
    })
    .from(inspectionLotTable)
    .innerJoin(
      inspectionMeasurementTable,
      eq(inspectionMeasurementTable.lotId, inspectionLotTable.id),
    )
    .innerJoin(
      inspectionPlanCharacteristicTable,
      eq(
        inspectionPlanCharacteristicTable.id,
        inspectionMeasurementTable.characteristicId,
      ),
    )
    .where(
      and(
        eq(inspectionLotTable.workspaceId, workspaceId),
        eq(inspectionLotTable.familyId, query.familyId),
        eq(inspectionPlanCharacteristicTable.key, query.key),
        numeric,
        lotInView(hidden),
      ),
    )
    .orderBy(desc(inspectionLotTable.createdAt))
    .limit(query.lots ?? LOTS_DEFAULT);
  const rows =
    newest.length === 0
      ? []
      : await db
          .select({
            lotId: inspectionLotTable.id,
            lotNumber: inspectionLotTable.number,
            at: inspectionMeasurementTable.recordedAt,
            value: inspectionMeasurementTable.numberValue,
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
          .where(
            and(
              inArray(
                inspectionMeasurementTable.lotId,
                newest.map(({ id }) => id),
              ),
              eq(inspectionPlanCharacteristicTable.key, query.key),
              numeric,
            ),
          )
          .orderBy(
            asc(inspectionLotTable.createdAt),
            asc(inspectionLotTable.number),
            asc(inspectionMeasurementTable.sampleIndex),
          );
  const analysis = analyse(
    rows.flatMap((row) =>
      row.value === null ? [] : [{ ...row, value: row.value }],
    ),
    { lower: characteristic.lowerLimit, upper: characteristic.upperLimit },
  );
  return { characteristic, analysis };
}
