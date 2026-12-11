import { addDecimal, roundDecimal } from "@margaya/apps";
import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  notExists,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  inspectionChecklistTable,
  inspectionRunTable,
  inventoryDocumentLineLotTable,
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  itemTable,
  lotTable,
  productionReasonTable,
  type StepAnswer,
  timeEntryTable,
  unitTable,
  userTable,
  workCenterTable,
  workInstructionRunTable,
  workInstructionTable,
  workInstructionVersionTable,
  workOrderOperationTable,
  workOrderQuantityTable,
  workOrderStepRecordTable,
  workOrderStepTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import type { WorkOrderRow } from "../work-order/service";

// What a production record says: who made what, from which lots, checked how.
// Read from the order as it is now; a saved version is a frozen copy of it.
// Never a cost, a rate or a price: people without cost:read open records.
//
// People and items are named once, in `names`, and by id everywhere else, so
// someone changing their name doesn't make a confirmed record look changed.

export type RecordFacts = {
  order: {
    number: string;
    itemId: string;
    quantity: string;
    scrapAllowance: string;
    completed: string;
    scrapped: string;
    received: string;
    reference: string | null;
    customer: string | null;
    startedAt: string | null;
    completedAt: string | null;
  };
  operations: {
    id: string;
    name: string;
    workCenterId: string | null;
    status: string;
    target: string;
    good: string;
    scrapped: string;
    reworked: string;
    startedAt: string | null;
    finishedAt: string | null;
    finishedBy: string | null;
    shortReason: string | null;
    /** Hours worked, by person and kind; machine time has no person. */
    time: { userId: string | null; kind: string; seconds: number }[];
  }[];
  /** Pieces reported, corrections already taken off. */
  reports: {
    id: string;
    operationId: string;
    kind: "good" | "scrap" | "rework";
    quantity: string;
    reason: string | null;
    lot: string | null;
    note: string | null;
    userId: string | null;
    at: string;
  }[];
  /** The last answer to each step, per unit on serial orders. */
  steps: {
    id: string;
    operationId: string;
    label: string;
    unit: string | null;
    lot: string | null;
    value: string | number | boolean | null;
    file: boolean;
    passed: boolean | null;
    note: string | null;
    userId: string | null;
    at: string | null;
  }[];
  inspections: {
    id: string;
    operationId: string | null;
    name: string;
    status: string;
    outcome: string | null;
    failed: number;
    userId: string | null;
    at: string | null;
  }[];
  instructions: {
    id: string;
    operationId: string | null;
    number: string;
    name: string;
    version: number;
    lot: string | null;
    userId: string | null;
    finishedAt: string | null;
    overrideReason: string | null;
  }[];
  /** Used, returns taken off; one line per lot. */
  materials: { itemId: string; lot: string | null; quantity: string }[];
  /** Received into stock; one line per lot. */
  output: {
    document: string;
    date: string | null;
    lot: string | null;
    expiresOn: string | null;
    quantity: string;
  }[];
  names: {
    people: Record<string, string>;
    items: Record<
      string,
      { number: string; revision: string; name: string; unit: string }
    >;
    workCenters: Record<string, string>;
  };
};

const iso = (value: Date | null) => value?.toISOString() ?? null;

const effective = (corrected: string | null, quantity: string): string =>
  corrected ?? quantity;

export async function buildFacts(
  executor: Executor,
  order: WorkOrderRow,
): Promise<RecordFacts> {
  const operations = await executor
    .select()
    .from(workOrderOperationTable)
    .where(eq(workOrderOperationTable.workOrderId, order.id))
    .orderBy(
      asc(workOrderOperationTable.position),
      asc(workOrderOperationTable.id),
    );
  const operationIds = operations.map((operation) => operation.id);
  const ofOperations = operationIds.length > 0;

  const time = ofOperations
    ? await executor
        .select({
          operationId: timeEntryTable.operationId,
          userId: timeEntryTable.userId,
          kind: timeEntryTable.workKind,
          seconds: sql<number>`coalesce(sum(${timeEntryTable.duration}), 0)::float8`,
        })
        .from(timeEntryTable)
        .where(
          and(
            inArray(timeEntryTable.operationId, operationIds),
            isNotNull(timeEntryTable.endTime),
          ),
        )
        .groupBy(
          timeEntryTable.operationId,
          timeEntryTable.userId,
          timeEntryTable.workKind,
        )
    : [];

  const reversal = alias(workOrderQuantityTable, "reversal");
  const reports = await executor
    .select({
      id: workOrderQuantityTable.id,
      operationId: workOrderQuantityTable.operationId,
      kind: workOrderQuantityTable.kind,
      quantity: workOrderQuantityTable.quantity,
      reason: productionReasonTable.name,
      lot: lotTable.number,
      note: workOrderQuantityTable.note,
      userId: workOrderQuantityTable.recordedBy,
      at: workOrderQuantityTable.recordedAt,
    })
    .from(workOrderQuantityTable)
    .leftJoin(
      productionReasonTable,
      eq(productionReasonTable.id, workOrderQuantityTable.reasonId),
    )
    .leftJoin(lotTable, eq(lotTable.id, workOrderQuantityTable.lotId))
    .where(
      and(
        eq(workOrderQuantityTable.workOrderId, order.id),
        isNull(workOrderQuantityTable.reversesId),
        notExists(
          executor
            .select({ id: reversal.id })
            .from(reversal)
            .where(eq(reversal.reversesId, workOrderQuantityTable.id)),
        ),
      ),
    )
    .orderBy(
      asc(workOrderQuantityTable.recordedAt),
      asc(workOrderQuantityTable.id),
    );

  const steps = ofOperations
    ? await executor
        .select({
          id: workOrderStepTable.id,
          operationId: workOrderStepTable.operationId,
          label: workOrderStepTable.label,
          unit: workOrderStepTable.unit,
          recordId: workOrderStepRecordTable.id,
          lot: lotTable.number,
          answer: workOrderStepRecordTable.answer,
          passed: workOrderStepRecordTable.passed,
          note: workOrderStepRecordTable.note,
          userId: workOrderStepRecordTable.recordedBy,
          at: workOrderStepRecordTable.recordedAt,
        })
        .from(workOrderStepTable)
        .innerJoin(
          workOrderOperationTable,
          eq(workOrderOperationTable.id, workOrderStepTable.operationId),
        )
        .leftJoin(
          workOrderStepRecordTable,
          eq(workOrderStepRecordTable.stepId, workOrderStepTable.id),
        )
        .leftJoin(lotTable, eq(lotTable.id, workOrderStepRecordTable.lotId))
        .where(eq(workOrderOperationTable.workOrderId, order.id))
        .orderBy(
          asc(workOrderOperationTable.position),
          asc(workOrderStepTable.position),
          asc(workOrderStepTable.id),
          asc(workOrderStepRecordTable.recordedAt),
          asc(workOrderStepRecordTable.id),
        )
    : [];
  // Older answers stay in the database; the last one per unit counts.
  const lastAnswers = new Map<string, (typeof steps)[number]>();
  for (const step of steps) {
    lastAnswers.set(`${step.id}:${step.lot ?? ""}`, step);
  }

  const inspections = await executor
    .select({
      id: inspectionRunTable.id,
      operationId: inspectionRunTable.operationId,
      name: inspectionChecklistTable.name,
      status: inspectionRunTable.status,
      outcome: inspectionRunTable.outcome,
      failed: inspectionRunTable.failedCount,
      userId: inspectionRunTable.performedBy,
      at: inspectionRunTable.completedAt,
    })
    .from(inspectionRunTable)
    .innerJoin(
      inspectionChecklistTable,
      eq(inspectionChecklistTable.id, inspectionRunTable.checklistId),
    )
    .where(eq(inspectionRunTable.taskId, order.taskId))
    .orderBy(asc(inspectionRunTable.createdAt), asc(inspectionRunTable.id));

  const instructions = ofOperations
    ? await executor
        .select({
          id: workInstructionRunTable.id,
          operationId: workInstructionRunTable.operationId,
          number: workInstructionTable.number,
          name: workInstructionTable.name,
          version: workInstructionVersionTable.version,
          lot: lotTable.number,
          startedBy: workInstructionRunTable.startedBy,
          finishedBy: workInstructionRunTable.finishedBy,
          finishedAt: workInstructionRunTable.finishedAt,
          overrideReason: workInstructionRunTable.overrideReason,
        })
        .from(workInstructionRunTable)
        .innerJoin(
          workInstructionVersionTable,
          eq(workInstructionVersionTable.id, workInstructionRunTable.versionId),
        )
        .innerJoin(
          workInstructionTable,
          eq(
            workInstructionTable.id,
            workInstructionVersionTable.instructionId,
          ),
        )
        .leftJoin(lotTable, eq(lotTable.id, workInstructionRunTable.lotId))
        .where(inArray(workInstructionRunTable.operationId, operationIds))
        .orderBy(
          asc(workInstructionRunTable.startedAt),
          asc(workInstructionRunTable.id),
        )
    : [];

  const moves = await executor
    .select({
      lineId: inventoryDocumentLineTable.id,
      kind: inventoryDocumentTable.kind,
      document: inventoryDocumentTable.number,
      date: inventoryDocumentTable.postingDate,
      itemId: inventoryDocumentLineTable.itemId,
      direction: inventoryDocumentLineTable.direction,
      quantity: inventoryDocumentLineTable.quantity,
      corrected: inventoryDocumentLineTable.correctedQuantity,
      lot: inventoryDocumentLineLotTable.lotNumber,
      lotExpiresOn: lotTable.expiresOn,
      lotQuantity: inventoryDocumentLineLotTable.quantity,
      lotCorrected: inventoryDocumentLineLotTable.correctedQuantity,
    })
    .from(inventoryDocumentTable)
    .innerJoin(
      inventoryDocumentLineTable,
      eq(inventoryDocumentLineTable.documentId, inventoryDocumentTable.id),
    )
    .leftJoin(
      inventoryDocumentLineLotTable,
      eq(inventoryDocumentLineLotTable.lineId, inventoryDocumentLineTable.id),
    )
    .leftJoin(lotTable, eq(lotTable.id, inventoryDocumentLineLotTable.lotId))
    .where(
      and(
        eq(inventoryDocumentTable.workspaceId, order.workspaceId),
        eq(inventoryDocumentTable.sourceType, "work_order"),
        eq(inventoryDocumentTable.sourceId, order.id),
        eq(inventoryDocumentTable.status, "posted"),
      ),
    )
    .orderBy(
      asc(inventoryDocumentTable.createdAt),
      asc(inventoryDocumentTable.id),
      asc(inventoryDocumentLineTable.position),
      asc(inventoryDocumentLineTable.id),
      asc(inventoryDocumentLineLotTable.position),
      asc(inventoryDocumentLineLotTable.id),
    );
  const used = new Map<string, RecordFacts["materials"][number]>();
  const output: RecordFacts["output"] = [];
  for (const move of moves) {
    const quantity = roundDecimal(
      move.lotQuantity === null
        ? effective(move.corrected, move.quantity)
        : effective(move.lotCorrected, move.lotQuantity),
    );
    if (Number(quantity) === 0) continue;
    if (move.kind === "receipt") {
      output.push({
        document: move.document,
        date: move.date,
        lot: move.lot,
        expiresOn: move.lotExpiresOn,
        quantity,
      });
    } else if (move.kind === "issue" && move.itemId) {
      const key = `${move.itemId}:${move.lot ?? ""}`;
      const line = used.get(key) ?? {
        itemId: move.itemId,
        lot: move.lot,
        quantity: "0",
      };
      line.quantity = addDecimal(
        line.quantity,
        move.direction === "in" ? `-${quantity}` : quantity,
      );
      used.set(key, line);
    }
  }
  const materials = [...used.values()].filter(
    (line) => Number(line.quantity) !== 0,
  );

  const facts: Omit<RecordFacts, "names"> = {
    order: {
      number: order.number,
      itemId: order.itemId,
      quantity: roundDecimal(order.quantity),
      scrapAllowance: roundDecimal(order.scrapAllowance),
      completed: roundDecimal(order.completedQuantity),
      scrapped: roundDecimal(order.scrappedQuantity),
      received: roundDecimal(order.receivedQuantity),
      reference: order.reference,
      customer: order.customerName,
      startedAt: iso(order.startedAt),
      completedAt: iso(order.completedAt),
    },
    operations: operations.map((operation) => ({
      id: operation.id,
      name: operation.name,
      workCenterId: operation.workCenterId,
      status: operation.status,
      target: roundDecimal(operation.targetQuantity),
      good: roundDecimal(operation.goodQuantity),
      scrapped: roundDecimal(operation.scrappedQuantity),
      reworked: roundDecimal(operation.reworkedQuantity),
      startedAt: iso(operation.startedAt),
      finishedAt: iso(operation.finishedAt),
      finishedBy: operation.finishedBy,
      shortReason: operation.shortReason,
      time: time
        .filter((row) => row.operationId === operation.id)
        .map((row) => ({
          userId: row.userId,
          kind: row.kind ?? "labour",
          seconds: row.seconds,
        }))
        .sort(
          (a, b) =>
            a.kind.localeCompare(b.kind) ||
            (a.userId ?? "").localeCompare(b.userId ?? ""),
        ),
    })),
    reports: reports.map((report) => ({
      ...report,
      quantity: roundDecimal(report.quantity),
      at: report.at.toISOString(),
    })),
    steps: [...lastAnswers.values()].map((step) => {
      const answer: StepAnswer = step.answer ?? {};
      return {
        id: step.id,
        operationId: step.operationId,
        label: step.label,
        unit: step.unit,
        lot: step.lot,
        value: answer.value ?? null,
        file: Boolean(answer.fileId),
        passed: step.passed,
        note: step.note,
        userId: step.userId,
        at: iso(step.at),
      };
    }),
    inspections: inspections.map((run) => ({ ...run, at: iso(run.at) })),
    instructions: instructions.map(
      ({ startedBy, finishedBy, finishedAt, ...run }) => ({
        ...run,
        userId: finishedBy ?? startedBy,
        finishedAt: iso(finishedAt),
      }),
    ),
    materials,
    output,
  };
  return { ...facts, names: await loadNames(executor, facts) };
}

async function loadNames(
  executor: Executor,
  facts: Omit<RecordFacts, "names">,
): Promise<RecordFacts["names"]> {
  const userIds = new Set<string>();
  const addUser = (id: string | null) => {
    if (id) userIds.add(id);
  };
  for (const operation of facts.operations) {
    addUser(operation.finishedBy);
    for (const worked of operation.time) addUser(worked.userId);
  }
  for (const list of [
    facts.reports,
    facts.steps,
    facts.inspections,
    facts.instructions,
  ]) {
    for (const row of list) addUser(row.userId);
  }
  const itemIds = new Set([
    facts.order.itemId,
    ...facts.materials.map((line) => line.itemId),
  ]);
  const centerIds = new Set(
    facts.operations.flatMap((operation) => operation.workCenterId ?? []),
  );
  const people = userIds.size
    ? await executor
        .select({ id: userTable.id, name: userTable.name })
        .from(userTable)
        .where(inArray(userTable.id, [...userIds]))
    : [];
  const items = await executor
    .select({
      id: itemTable.id,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
      unit: unitTable.code,
    })
    .from(itemTable)
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(inArray(itemTable.id, [...itemIds]));
  const centers = centerIds.size
    ? await executor
        .select({ id: workCenterTable.id, name: workCenterTable.name })
        .from(workCenterTable)
        .where(inArray(workCenterTable.id, [...centerIds]))
    : [];
  return {
    people: Object.fromEntries(people.map((row) => [row.id, row.name])),
    items: Object.fromEntries(items.map(({ id, ...item }) => [id, item])),
    workCenters: Object.fromEntries(centers.map((row) => [row.id, row.name])),
  };
}

/**
 * The saved facts with the people the order no longer names left open. When an
 * account is deleted, or a restored backup comes without its people, the order
 * loses the name everywhere; the saved copy still has it. That is no change of
 * what was made, so it must not make a confirmed record look out of date.
 */
export function withoutGonePeople(
  saved: RecordFacts,
  now: RecordFacts,
): RecordFacts {
  const people = new Set<string | null>();
  for (const operation of now.operations) {
    people.add(operation.finishedBy);
    for (const worked of operation.time) people.add(worked.userId);
  }
  for (const list of [
    now.reports,
    now.steps,
    now.inspections,
    now.instructions,
  ]) {
    for (const row of list) people.add(row.userId);
  }
  const known = (id: string | null) => (people.has(id) ? id : null);
  const named = <Row extends { userId: string | null }>(rows: Row[]) =>
    rows.map((row) => ({ ...row, userId: known(row.userId) }));
  return {
    ...saved,
    operations: saved.operations.map((operation) => {
      // Time is one line per person: those without a name become one.
      const time = new Map<string, (typeof operation.time)[number]>();
      for (const worked of named(operation.time)) {
        const key = `${worked.kind}:${worked.userId ?? ""}`;
        const seconds = (time.get(key)?.seconds ?? 0) + worked.seconds;
        time.set(key, { ...worked, seconds });
      }
      return {
        ...operation,
        finishedBy: known(operation.finishedBy),
        time: [...time.values()],
      };
    }),
    reports: named(saved.reports),
    steps: named(saved.steps),
    inspections: named(saved.inspections),
    instructions: named(saved.instructions),
  };
}

/**
 * JSON that reads the same for equal facts: the database gives keys back in
 * its own order, and rows of one moment are sorted by ids that a restore
 * replaces. No list says anything by its order.
 */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).sort().join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * Whether the order still is as a saved version says, names left out. Read
 * from the saved facts themselves: a restored backup gives every row a new id
 * and rewrites them there, so a hash kept from before would never match.
 */
export function sameFacts(saved: RecordFacts, now: RecordFacts): boolean {
  const content = ({ names: _names, ...facts }: RecordFacts) =>
    canonical(facts);
  return content(withoutGonePeople(saved, now)) === content(now);
}
