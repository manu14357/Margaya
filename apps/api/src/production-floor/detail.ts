import { roundDecimal } from "@margaya/apps";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { documentsInForce } from "../controlled-document/in-force";
import type { Viewer } from "../controlled-document/service";
import db from "../database";
import {
  itemTable,
  lotTable,
  type ProductionReasonKind,
  productionReasonTable,
  timeEntryTable,
  unitTable,
  userTable,
  workCenterTable,
  workInstructionTable,
  workInstructionVersionTable,
  workOrderOperationTable,
  workOrderQuantityTable,
  workOrderStepTable,
  workOrderUnitTable,
} from "../database/schema";
import { operationSkillProblems } from "../skill/gate";
import { OPERATION_NOT_FOUND } from "../work-order/service";
import { loadProductionSettings } from "../work-order/settings";
import { isRunning } from "../work-order/status";
import { entrySeconds, type FloorReader, operationCard } from "./cards";
import { newestStepRecords, operationInspection, operationLot } from "./checks";
import { startProblems } from "./gates";
import { finishProblems } from "./operations";
import { loadOrderOperations } from "./reports";
import { openStop } from "./stops";

// Everything the operation screen shows, in one answer: the screen works
// from it while the signal is gone.

const MAX_REPORTS = 100;

export type Abilities = {
  report: boolean;
  update: boolean;
};

const roundedOrNull = (value: string | null) =>
  value === null ? null : roundDecimal(value);

/** The active reasons to choose from, by kind. */
export async function activeReasons(workspaceId: string) {
  const rows = await db
    .select({
      id: productionReasonTable.id,
      name: productionReasonTable.name,
      kind: productionReasonTable.kind,
    })
    .from(productionReasonTable)
    .where(
      and(
        eq(productionReasonTable.workspaceId, workspaceId),
        eq(productionReasonTable.active, true),
      ),
    )
    .orderBy(
      asc(productionReasonTable.position),
      asc(productionReasonTable.name),
    );
  const of = (kind: ProductionReasonKind) =>
    rows
      .filter((row) => row.kind === kind)
      .map(({ id, name }) => ({ id, name }));
  return { scrap: of("scrap"), rework: of("rework"), stop: of("stop") };
}

async function stepsOf(operationId: string) {
  const steps = await db
    .select()
    .from(workOrderStepTable)
    .where(eq(workOrderStepTable.operationId, operationId))
    .orderBy(asc(workOrderStepTable.position), asc(workOrderStepTable.id));
  const records = await newestStepRecords(
    db,
    steps.map(({ id }) => id),
  );
  return { steps, records };
}

async function reportsOf(operationId: string, limit: number) {
  return db
    .select({
      id: workOrderQuantityTable.id,
      kind: workOrderQuantityTable.kind,
      quantity: workOrderQuantityTable.quantity,
      reason: productionReasonTable.name,
      lotId: workOrderQuantityTable.lotId,
      lotNumber: lotTable.number,
      note: workOrderQuantityTable.note,
      recordedBy: workOrderQuantityTable.recordedBy,
      recordedAt: workOrderQuantityTable.recordedAt,
      reversesId: workOrderQuantityTable.reversesId,
      reversed: sql<boolean>`exists (
        select 1 from ${workOrderQuantityTable} taken
        where taken.reverses_id = ${workOrderQuantityTable.id}
      )`,
    })
    .from(workOrderQuantityTable)
    .leftJoin(
      productionReasonTable,
      eq(productionReasonTable.id, workOrderQuantityTable.reasonId),
    )
    .leftJoin(lotTable, eq(lotTable.id, workOrderQuantityTable.lotId))
    .where(eq(workOrderQuantityTable.operationId, operationId))
    .orderBy(
      desc(workOrderQuantityTable.recordedAt),
      desc(workOrderQuantityTable.id),
    )
    .limit(limit);
}

/** Units reported good here: the sum of each one's reports is over zero. */
async function goodUnits(operationId: string): Promise<Set<string>> {
  const rows = await db
    .select({ lotId: workOrderQuantityTable.lotId })
    .from(workOrderQuantityTable)
    .where(
      and(
        eq(workOrderQuantityTable.operationId, operationId),
        eq(workOrderQuantityTable.kind, "good"),
      ),
    )
    .groupBy(workOrderQuantityTable.lotId)
    .having(sql`sum(${workOrderQuantityTable.quantity}) > 0`);
  return new Set(rows.flatMap(({ lotId }) => lotId ?? []));
}

async function unitsOf(orderId: string, operationId: string) {
  const [rows, good] = await Promise.all([
    db
      .select({
        lotId: workOrderUnitTable.lotId,
        number: lotTable.number,
        position: workOrderUnitTable.position,
        status: workOrderUnitTable.status,
        lotStatus: lotTable.status,
      })
      .from(workOrderUnitTable)
      .innerJoin(lotTable, eq(lotTable.id, workOrderUnitTable.lotId))
      .where(eq(workOrderUnitTable.workOrderId, orderId))
      .orderBy(asc(workOrderUnitTable.position), asc(workOrderUnitTable.id)),
    goodUnits(operationId),
  ]);
  return rows.map((row) => ({ ...row, good: good.has(row.lotId) }));
}

async function timeOf(operationId: string, userId: string) {
  const rows = await db
    .select({
      machine: sql<boolean>`${timeEntryTable.workKind} is not distinct from 'machine'`,
      mine: sql<boolean>`${timeEntryTable.userId} is not distinct from ${userId}`,
      seconds: entrySeconds,
    })
    .from(timeEntryTable)
    .where(eq(timeEntryTable.operationId, operationId))
    .groupBy(sql`1`, sql`2`);
  const total = (keep: (row: (typeof rows)[number]) => boolean) =>
    rows.filter(keep).reduce((sum, row) => sum + row.seconds, 0);
  return {
    mySeconds: total((row) => row.mine && !row.machine),
    totalSeconds: total((row) => !row.machine),
    machineSeconds: total((row) => row.machine),
  };
}

export async function namesOf(ids: readonly (string | null)[]) {
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  const rows = wanted.length
    ? await db
        .select({ id: userTable.id, name: userTable.name })
        .from(userTable)
        .where(inArray(userTable.id, wanted))
    : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  return (id: string | null) => (id ? (byId.get(id) ?? null) : null);
}

/** The operations of an order in short, with what each waits for. */
export async function shortOperations(orderId: string) {
  const [{ operations, links }, centers] = await Promise.all([
    loadOrderOperations(db, orderId),
    db
      .selectDistinct({ id: workCenterTable.id, name: workCenterTable.name })
      .from(workCenterTable)
      .innerJoin(
        workOrderOperationTable,
        eq(workOrderOperationTable.workCenterId, workCenterTable.id),
      )
      .where(eq(workOrderOperationTable.workOrderId, orderId)),
  ]);
  const centerOf = new Map(centers.map((center) => [center.id, center]));
  const short = (operation: (typeof operations)[number]) => ({
    id: operation.id,
    name: operation.name,
    status: operation.status,
    workCenter: centerOf.get(operation.workCenterId ?? "") ?? null,
  });
  const pick = (ids: readonly string[]) =>
    operations.filter(({ id }) => ids.includes(id)).map(short);
  return {
    operations,
    links,
    short,
    before: (id: string) =>
      pick(
        links
          .filter((link) => link.operationId === id)
          .map((link) => link.dependsOnId),
      ),
    after: (id: string) =>
      pick(
        links
          .filter((link) => link.dependsOnId === id)
          .map((link) => link.operationId),
      ),
  };
}

export async function floorOperation(
  reader: FloorReader,
  operationId: string,
  can: Abilities,
  /** Who reads controlled documents; null when they may not. */
  documentReader: Viewer | null,
) {
  const found = await operationCard(reader, operationId);
  if (!found) throw new HTTPException(404, { message: OPERATION_NOT_FOUND });
  const { card } = found;
  const { operation, order: plainOrder } = found.row;
  const order = { ...plainOrder, projectId: found.row.project.id };
  const place = { order, operation };
  const settings = await loadProductionSettings(db, reader.workspaceId);
  const [
    [item],
    { steps, records },
    reports,
    units,
    time,
    reasons,
    inspection,
    around,
    starting,
    finishing,
    stop,
    [instruction],
  ] = await Promise.all([
    db
      .select({ tracking: itemTable.tracking, decimals: unitTable.decimals })
      .from(itemTable)
      .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
      .where(eq(itemTable.id, order.itemId)),
    stepsOf(operation.id),
    reportsOf(operation.id, MAX_REPORTS),
    unitsOf(order.id, operation.id),
    timeOf(operation.id, reader.userId),
    activeReasons(reader.workspaceId),
    operationInspection(db, operation),
    shortOperations(order.id),
    Promise.all([
      startProblems(db, place, settings),
      operationSkillProblems(db, { ...place, userId: reader.userId }),
    ]).then((problems) => problems.flat()),
    finishProblems(db, place, {}),
    openStop(operation.id, {
      userId: reader.userId,
      mayExplainOthers: can.update,
    }),
    operation.instructionVersionId
      ? db
          .select({
            id: workInstructionTable.id,
            name: workInstructionTable.name,
            version: workInstructionVersionTable.version,
          })
          .from(workInstructionVersionTable)
          .innerJoin(
            workInstructionTable,
            eq(
              workInstructionTable.id,
              workInstructionVersionTable.instructionId,
            ),
          )
          .where(
            eq(workInstructionVersionTable.id, operation.instructionVersionId),
          )
      : [],
  ]);
  const person = await namesOf([
    operation.finishedBy,
    ...reports.map((row) => row.recordedBy),
    ...records.map((row) => row.recordedBy),
  ]);
  const open = isRunning(order.status) && operation.status !== "done";
  return {
    ...card,
    serverTime: new Date(),
    taskId: order.taskId,
    itemTracking: item?.tracking ?? "none",
    itemDecimals: item?.decimals ?? 0,
    orderQuantity: roundDecimal(order.quantity),
    orderNotes: order.notes,
    reworkedQuantity: roundDecimal(operation.reworkedQuantity),
    shortQuantity: roundDecimal(finishing.short),
    instruction: operation.instruction,
    workInstruction: instruction
      ? { ...instruction, required: operation.instructionRequired }
      : null,
    tools: operation.tools,
    parameters: operation.parameters,
    steps: steps.map((step) => ({
      id: step.id,
      kind: step.kind,
      label: step.label,
      help: step.help,
      required: step.required,
      min: roundedOrNull(step.min),
      max: roundedOrNull(step.max),
      unit: step.unit,
      options: step.options,
      answers: records
        .filter((record) => record.stepId === step.id)
        .map((record) => ({
          lotId: record.lotId,
          value: record.answer.value ?? null,
          fileId: record.answer.fileId ?? null,
          passed: record.passed,
          note: record.note,
          recordedBy: person(record.recordedBy),
          recordedAt: record.recordedAt,
        })),
    })),
    inspection,
    inspectionLot: await operationLot(db, operation.id),
    documents: documentReader
      ? await documentsInForce(reader.workspaceId, documentReader, {
          itemId: order.itemId,
          operationId: operation.methodOperationId,
          workInstructionId: instruction?.id,
        })
      : [],
    units,
    reports: reports.map(({ lotId: _lot, recordedBy, ...row }) => ({
      ...row,
      quantity: roundDecimal(row.quantity),
      recordedBy: person(recordedBy),
      canReverse:
        open &&
        can.report &&
        !row.reversed &&
        row.reversesId === null &&
        (recordedBy === reader.userId || can.update),
    })),
    reasons,
    stop,
    stopReasonRequired: settings.requireStopReason,
    ...time,
    before: around.before(operation.id),
    after: around.after(operation.id),
    startedAt: operation.startedAt,
    finishedAt: operation.finishedAt,
    finishedBy: person(operation.finishedBy),
    shortReason: operation.shortReason,
    startProblems: starting,
    finishProblems: finishing.problems,
    canReport: can.report,
    canOverride: can.update,
  };
}
