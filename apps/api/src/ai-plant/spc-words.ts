import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
} from "drizzle-orm";
import { aiOnForApp } from "../ai/apps";
import { loadWorkspaceAiPolicy } from "../ai/workspace-settings";
import db from "../database";
import {
  calibrationRecordTable,
  gaugeTable,
  inspectionLotTable,
  inspectionMeasurementTable,
  inspectionPlanTable,
  itemMethodTable,
  maintenanceOrderTable,
  taskTable,
  workCenterTable,
  workOrderOperationTable,
} from "../database/schema";
import { MAINTENANCE_APP_KEY } from "../maintenance/types";
import { notHiddenProject } from "../project/visibility";
import type { SpcPoint } from "../quality/spc";
import { spcChart } from "../quality/spc-queries";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import type { PlantReader } from "./ask";
import { explainFacts, type FactInput } from "./facts";
import { restrictedOrderProjects } from "./restricted";

// A control chart in words: which rule was broken, since when, and what
// changed around that time. The chart's own maths finds the signals; the
// changes come from history. Being near in time is all that is claimed.

const INSTRUCTIONS = `You explain a control chart to someone who checks parts.
Say which rule was broken and since when, then what changed around that time, if a fact says so. "next" lists what is worth checking first.
Control limits come from the process; tolerance limits come from the plan. Being out of control does not mean parts are out of tolerance.`;

const DAY = 86_400_000;
/** History this long before the first point of a signal counts as near. */
const BEFORE_DAYS = 14;
const AFTER_DAYS = 2;
const RUN_LENGTH = 8;

const round = (value: number) => Number(value.toPrecision(6));
const day = (date: Date) => date.toISOString().slice(0, 10);

/** Each stretch of points in a row that carry a run signal, newest last. */
export function runsOf(points: readonly Pick<SpcPoint, "signal">[]) {
  const runs: { from: number; to: number }[] = [];
  points.forEach((point, index) => {
    if (point.signal !== "run") return;
    const last = runs.at(-1);
    if (last && last.to === index - 1) last.to = index;
    // The rule speaks at the eighth point; the shift began with the first.
    else runs.push({ from: Math.max(0, index - RUN_LENGTH + 1), to: index });
  });
  return runs;
}

export async function explainSpc(
  reader: PlantReader,
  input: { familyId: string; key: string; lots?: number; locale?: string },
) {
  const { workspaceId, can } = reader;
  const hidden = await reader.leftOut({ inspection_plan: ["read"] });
  const { characteristic, analysis } = await spcChart(
    workspaceId,
    input,
    hidden,
  );
  const unit = characteristic.unit ?? "";
  const facts: FactInput[] = [];
  const plan = {
    type: "inspection_plan" as const,
    id: characteristic.planId,
    label: characteristic.planNumber,
  };
  if (!analysis) {
    // Two readings are the least a chart can be drawn from.
    return { explanation: null, facts: [], since: null };
  }
  const { points } = analysis;
  const last = points.at(-1);
  facts.push({
    key: "chart",
    values: {
      name: characteristic.name,
      readings: analysis.readings,
      mean: round(analysis.mean),
      lower: last ? round(last.lower) : null,
      upper: last ? round(last.upper) : null,
      unit: characteristic.unit,
    },
    record: plan,
    text: `${characteristic.name}: ${analysis.readings} readings, mean ${round(analysis.mean)} ${unit}, control limits ${last ? `${round(last.lower)} to ${round(last.upper)}` : "none"} ${unit}, tolerance ${characteristic.lowerLimit ?? "open"} to ${characteristic.upperLimit ?? "open"} ${unit}`,
  });
  if (!analysis.enough) {
    facts.push({
      key: "few_readings",
      values: { readings: analysis.readings },
      text: `Only ${analysis.readings} readings: the control limits are a first impression`,
    });
  }

  const lotRecord = (point: SpcPoint) => ({
    type: "inspection_lot" as const,
    id: point.lotId,
    label: point.lotNumber,
  });
  const starts: Date[] = [];
  for (const run of runsOf(points).slice(-2)) {
    const first = points[run.from] as SpcPoint;
    const count = run.to - run.from + 1;
    const above = first.value > analysis.mean;
    starts.push(first.at);
    facts.push({
      key: "signal_run",
      values: {
        count,
        side: above ? "above" : "below",
        since: first.at.toISOString(),
        goesOn: run.to === points.length - 1 ? 1 : 0,
      },
      record: lotRecord(first),
      text: `Rule broken: ${count} points in a row ${above ? "above" : "below"} the mean, since inspection ${first.lotNumber} on ${day(first.at)}${run.to === points.length - 1 ? ", still going on" : ""}`,
    });
  }
  const outside = points.filter((point) => point.signal === "outside");
  for (const point of outside.slice(-5)) {
    const above = point.value > point.upper;
    starts.push(point.at);
    facts.push({
      key: "signal_outside",
      values: {
        value: round(point.value),
        limit: round(above ? point.upper : point.lower),
        side: above ? "above" : "below",
        unit: characteristic.unit,
        since: point.at.toISOString(),
      },
      record: lotRecord(point),
      text: `Rule broken: a point outside the control limits in inspection ${point.lotNumber} on ${day(point.at)}: ${round(point.value)} ${unit}, ${above ? "above the upper" : "below the lower"} limit ${round(above ? point.upper : point.lower)}`,
    });
  }
  for (const point of points
    .filter((entry) => entry.rangeSignal && entry.range !== null)
    .slice(-3)) {
    starts.push(point.at);
    facts.push({
      key: "signal_spread",
      values: {
        value: round(point.range as number),
        limit: round(point.rangeUpper),
        unit: characteristic.unit,
        since: point.at.toISOString(),
      },
      record: lotRecord(point),
      text: `Rule broken: the spread in inspection ${point.lotNumber} on ${day(point.at)} is ${round(point.range as number)} ${unit}, above its limit ${round(point.rangeUpper)}`,
    });
  }
  if (analysis.cpk !== null) {
    facts.push({
      key: "capability",
      values: {
        cp: analysis.cp === null ? null : Number(analysis.cp.toFixed(2)),
        cpk: Number(analysis.cpk.toFixed(2)),
      },
      text: `Capability: Cpk ${analysis.cpk.toFixed(2)}${analysis.cp === null ? "" : `, Cp ${analysis.cp.toFixed(2)}`} (1.33 or more is usually wanted)`,
    });
  }

  const since =
    starts.length > 0 ? new Date(Math.min(...starts.map(Number))) : null;
  if (!since) {
    facts.push({
      key: "no_signal",
      values: {},
      text: "No rule is broken: every point is inside the limits and there is no run on one side",
    });
  } else {
    const latest = new Date(Math.max(...starts.map(Number)));
    facts.push(
      ...(await changesAround(reader, {
        from: new Date(+since - BEFORE_DAYS * DAY),
        to: new Date(+latest + AFTER_DAYS * DAY),
        familyId: input.familyId,
        itemId: characteristic.itemId,
        lotIds: [...new Set(points.map(({ lotId }) => lotId))],
        mayRoute: can({ item: ["read"], item_method: ["read"] }),
      })),
    );
  }
  const result = await explainFacts(reader, {
    feature: "quality_assist",
    instructions: INSTRUCTIONS,
    request: "Explain this control chart.",
    facts,
    projectIds: await restrictedOrderProjects(reader),
    locale: input.locale,
  });
  return { ...result, since: since?.toISOString() ?? null };
}

/** What history says happened in a span: plan, gauge, machine, method. */
async function changesAround(
  reader: PlantReader,
  span: {
    from: Date;
    to: Date;
    familyId: string;
    itemId: string | null;
    lotIds: string[];
    mayRoute: boolean;
  },
): Promise<FactInput[]> {
  const { workspaceId, can } = reader;
  const facts: FactInput[] = [];

  const revisions = await db
    .select({
      id: inspectionPlanTable.id,
      number: inspectionPlanTable.number,
      revision: inspectionPlanTable.revision,
      at: inspectionPlanTable.activatedAt,
    })
    .from(inspectionPlanTable)
    .where(
      and(
        eq(inspectionPlanTable.workspaceId, workspaceId),
        eq(inspectionPlanTable.familyId, span.familyId),
        gte(inspectionPlanTable.activatedAt, span.from),
        lte(inspectionPlanTable.activatedAt, span.to),
      ),
    )
    .limit(5);
  for (const row of revisions) {
    if (!row.at) continue;
    facts.push({
      key: "plan_revised",
      values: { revision: row.revision, at: row.at.toISOString() },
      record: { type: "inspection_plan", id: row.id, label: row.number },
      text: `Around that time: revision ${row.revision} of inspection plan ${row.number} became active on ${day(row.at)}`,
    });
  }

  if (can({ gauge: ["read"] }) && span.lotIds.length > 0) {
    const used = await db
      .selectDistinct({ gaugeId: inspectionMeasurementTable.gaugeId })
      .from(inspectionMeasurementTable)
      .where(
        and(
          inArray(inspectionMeasurementTable.lotId, span.lotIds),
          isNotNull(inspectionMeasurementTable.gaugeId),
        ),
      )
      .limit(20);
    const gaugeIds = used.flatMap(({ gaugeId }) => gaugeId ?? []);
    const records = gaugeIds.length
      ? await db
          .select({
            id: gaugeTable.registerItemId,
            number: gaugeTable.number,
            at: calibrationRecordTable.calibratedAt,
            result: calibrationRecordTable.result,
          })
          .from(calibrationRecordTable)
          .innerJoin(
            gaugeTable,
            eq(
              gaugeTable.registerItemId,
              calibrationRecordTable.registerItemId,
            ),
          )
          .where(
            and(
              eq(calibrationRecordTable.workspaceId, workspaceId),
              inArray(calibrationRecordTable.registerItemId, gaugeIds),
              gte(calibrationRecordTable.calibratedAt, span.from),
              lte(calibrationRecordTable.calibratedAt, span.to),
            ),
          )
          .orderBy(desc(calibrationRecordTable.calibratedAt))
          .limit(5)
      : [];
    for (const row of records) {
      facts.push({
        key: "calibrated",
        values: { result: row.result, at: row.at.toISOString() },
        record: { type: "gauge", id: row.id, label: row.number },
        text: `Around that time: gauge ${row.number}, used for these readings, was calibrated on ${day(row.at)}, result ${row.result}`,
      });
    }
  }

  if (span.itemId && span.mayRoute) {
    const methods = await db
      .select({
        version: itemMethodTable.version,
        at: itemMethodTable.activatedAt,
      })
      .from(itemMethodTable)
      .where(
        and(
          eq(itemMethodTable.itemId, span.itemId),
          gte(itemMethodTable.activatedAt, span.from),
          lte(itemMethodTable.activatedAt, span.to),
        ),
      )
      .limit(5);
    for (const row of methods) {
      if (!row.at) continue;
      facts.push({
        key: "method_changed",
        values: { version: row.version, at: row.at.toISOString() },
        record: { type: "item", id: span.itemId, label: `v${row.version}` },
        text: `Around that time: version ${row.version} of the item's make method became active on ${day(row.at)}`,
      });
    }
  }

  const policy = await loadWorkspaceAiPolicy(workspaceId);
  if (
    span.lotIds.length > 0 &&
    can({ maintenance: ["read"] }) &&
    aiOnForApp(policy, MAINTENANCE_APP_KEY) &&
    (await isWorkspaceAppEnabled(workspaceId, MAINTENANCE_APP_KEY))
  ) {
    const centers = await db
      .selectDistinct({ id: workOrderOperationTable.workCenterId })
      .from(inspectionLotTable)
      .innerJoin(
        workOrderOperationTable,
        eq(workOrderOperationTable.id, inspectionLotTable.operationId),
      )
      .where(
        and(
          inArray(inspectionLotTable.id, span.lotIds),
          isNotNull(workOrderOperationTable.workCenterId),
        ),
      )
      .limit(20);
    const centerIds = centers.flatMap(({ id }) => id ?? []);
    const hidden = await reader.leftOut({ maintenance: ["read"] });
    const orders = centerIds.length
      ? await db
          .select({
            id: maintenanceOrderTable.id,
            number: maintenanceOrderTable.number,
            title: taskTable.title,
            projectId: taskTable.projectId,
            machine: workCenterTable.name,
            start: maintenanceOrderTable.actualStart,
            end: maintenanceOrderTable.actualEnd,
            raised: maintenanceOrderTable.createdAt,
          })
          .from(maintenanceOrderTable)
          .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
          .innerJoin(
            workCenterTable,
            eq(workCenterTable.id, maintenanceOrderTable.workCenterId),
          )
          .where(
            and(
              eq(maintenanceOrderTable.workspaceId, workspaceId),
              isNull(taskTable.deletedAt),
              notHiddenProject(taskTable.projectId, hidden),
              inArray(maintenanceOrderTable.workCenterId, centerIds),
              or(
                and(
                  gte(maintenanceOrderTable.actualEnd, span.from),
                  lte(maintenanceOrderTable.actualEnd, span.to),
                ),
                and(
                  gte(maintenanceOrderTable.createdAt, span.from),
                  lte(maintenanceOrderTable.createdAt, span.to),
                ),
              ),
            ),
          )
          .orderBy(desc(maintenanceOrderTable.createdAt))
          .limit(6)
      : [];
    for (const row of orders) {
      const at = row.end ?? row.start ?? row.raised;
      facts.push({
        key: "maintenance_done",
        values: {
          machine: row.machine,
          title: row.title,
          at: at.toISOString(),
          finished: row.end ? 1 : 0,
        },
        record: { type: "maintenance_order", id: row.id, label: row.number },
        projectId: row.projectId,
        text: `Around that time: maintenance order ${row.number} (${row.title}) on ${row.machine} was ${row.end ? "finished" : "raised"} on ${day(at)}`,
      });
    }
  }
  return facts;
}
