import { addDecimal, compareDecimal, roundDecimal } from "@margaya/apps";
import { createId } from "@paralleldrive/cuid2";
import { and, eq, gt, inArray, notInArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  type ItemOperationType,
  itemTable,
  type ReworkOperation,
  workInstructionVersionTable,
  workOrderDependencyTable,
  workOrderOperationTable,
  workOrderStepRecordTable,
  workOrderStepTable,
} from "../database/schema";
import {
  assertInWorkspace,
  minutesDecimal,
  type StepInput,
  stepValues,
} from "../item-method/routing";
import {
  refreshOrderProgress,
  reportQuantity,
} from "../production-floor/operations";
import { subtract, sum } from "../production-floor/progress";
import { assertPieces, loadOrderOperations } from "../production-floor/reports";
import { diffFields } from "../record-event/service";
import { removeRecordData } from "../record-link/service";
import type { PostingContext } from "../utils/posting";
import { publishedVersions } from "../work-instruction/service";
import { type OrderCall, onOrder, orderHistory } from "./action";
import { assertEdit } from "./edit";
import { MAX_OPERATIONS } from "./limits";
import { plannedPieces } from "./quantities";
import { addReworkRouting } from "./rework-routing";
import {
  announce,
  OPERATION_NOT_FOUND,
  refreshOperationReadiness,
  type WorkOrderOperationRow,
  type WorkOrderRow,
} from "./service";
import {
  hasDependencyLoop,
  isUntouched,
  parallelFlags,
  routingDependencies,
} from "./status";

// Changing the operations of one order. The item's own routing never changes
// from here. What people did at an operation stays: one that started can't
// be removed, and a finished one can't change until it is opened again.

export type OperationPatch = {
  name?: string;
  type?: ItemOperationType;
  processId?: string | null;
  workCenterId?: string | null;
  workCenterText?: string | null;
  setupMinutes?: string;
  runMinutes?: string;
  instruction?: string | null;
  inspectionChecklistId?: string | null;
  workInstructionId?: string | null;
  instructionRequired?: boolean;
  skillId?: string | null;
  dependsOn?: string[];
  steps?: (StepInput & { id?: string })[];
  tools?: { itemId: string; quantity?: string; note?: string | null }[];
  parameters?: { key: string; value: string; unit?: string | null }[];
};

type Values = Partial<typeof workOrderOperationTable.$inferInsert>;
type Links = { operationId: string; dependsOnId: string }[];

/** The work instruction chosen for the operation, as its published version. */
async function instructionValues(
  { tx }: PostingContext,
  order: WorkOrderRow,
  current: WorkOrderOperationRow | null,
  patch: OperationPatch,
): Promise<Values> {
  const required = patch.instructionRequired ?? current?.instructionRequired;
  const now = current?.instructionVersionId ?? null;
  if (patch.workInstructionId === undefined) {
    if (patch.instructionRequired && !now) {
      throw new HTTPException(422, {
        message: "Choose a work instruction before making it required",
      });
    }
    return patch.instructionRequired === undefined
      ? {}
      : { instructionRequired: patch.instructionRequired };
  }
  if (patch.workInstructionId === null) {
    return { instructionVersionId: null, instructionRequired: false };
  }
  const [chosen] = now
    ? await tx
        .select({ id: workInstructionVersionTable.instructionId })
        .from(workInstructionVersionTable)
        .where(eq(workInstructionVersionTable.id, now))
    : [];
  // The same instruction keeps the version the order was released with.
  if (chosen?.id === patch.workInstructionId && order.status !== "draft") {
    return { instructionRequired: required ?? false };
  }
  const version = (
    await publishedVersions(tx, order.workspaceId, [patch.workInstructionId])
  ).get(patch.workInstructionId);
  if (!version) {
    throw new HTTPException(422, {
      message: "Publish the work instruction first",
    });
  }
  return {
    instructionVersionId: version.versionId,
    instructionRequired: required ?? false,
  };
}

async function toolValues(
  { tx }: PostingContext,
  order: WorkOrderRow,
  tools: NonNullable<OperationPatch["tools"]>,
) {
  const ids = [...new Set(tools.map((tool) => tool.itemId))];
  const items = ids.length
    ? await tx
        .select({
          id: itemTable.id,
          number: itemTable.number,
          name: itemTable.name,
        })
        .from(itemTable)
        .where(
          and(
            eq(itemTable.workspaceId, order.workspaceId),
            inArray(itemTable.id, ids),
          ),
        )
    : [];
  return tools.map((tool) => {
    const item = items.find(({ id }) => id === tool.itemId);
    if (!item) throw new HTTPException(422, { message: "tools: Unknown item" });
    return {
      itemId: item.id,
      number: item.number,
      name: item.name,
      quantity: roundDecimal(tool.quantity ?? "1"),
      note: tool.note?.trim() || null,
    };
  });
}

async function operationValues(
  context: PostingContext,
  order: WorkOrderRow,
  current: WorkOrderOperationRow | null,
  patch: OperationPatch,
  hiddenProjectIds: readonly string[],
): Promise<Values> {
  await assertInWorkspace(context.tx, order.workspaceId, patch, {
    hiddenProjectIds,
    currentChecklistId: current?.inspectionChecklistId ?? null,
  });
  const values: Values = await instructionValues(
    context,
    order,
    current,
    patch,
  );
  if (patch.name !== undefined) values.name = patch.name.trim();
  if (patch.type !== undefined) values.type = patch.type;
  if (patch.processId !== undefined) values.processId = patch.processId;
  if (patch.workCenterId !== undefined) {
    values.workCenterId = patch.workCenterId;
  }
  if (patch.workCenterText !== undefined) {
    values.workCenterText = patch.workCenterText?.trim() || null;
  }
  // A work center picked from the list replaces typed text, and back.
  if (values.workCenterId) values.workCenterText = null;
  if (values.workCenterText) values.workCenterId = null;
  if (patch.setupMinutes !== undefined) {
    values.setupMinutes = minutesDecimal("setupMinutes", patch.setupMinutes, 3);
  }
  if (patch.runMinutes !== undefined) {
    values.runMinutes = minutesDecimal("runMinutes", patch.runMinutes, 4);
  }
  if (patch.instruction !== undefined) {
    values.instruction = patch.instruction?.trim() || null;
  }
  if (patch.inspectionChecklistId !== undefined) {
    values.inspectionChecklistId = patch.inspectionChecklistId;
  }
  if (patch.skillId !== undefined) values.skillId = patch.skillId;
  if (patch.tools) values.tools = await toolValues(context, order, patch.tools);
  if (patch.parameters) {
    values.parameters = patch.parameters.map(({ key, value, unit }) => ({
      key,
      value,
      unit: unit?.trim() || null,
    }));
  }
  return values;
}

/** The operation's steps as given; one with answers can't be dropped. */
async function saveSteps(
  { tx }: PostingContext,
  operation: Pick<WorkOrderOperationRow, "id" | "workspaceId">,
  steps: NonNullable<OperationPatch["steps"]>,
) {
  const existing = await tx
    .select({ id: workOrderStepTable.id })
    .from(workOrderStepTable)
    .where(eq(workOrderStepTable.operationId, operation.id));
  const known = new Set(existing.map(({ id }) => id));
  const kept = new Set(steps.flatMap((step) => step.id ?? []));
  for (const id of kept) {
    if (!known.has(id)) {
      throw new HTTPException(422, { message: "steps: Unknown step" });
    }
  }
  const dropped = [...known].filter((id) => !kept.has(id));
  if (dropped.length > 0) {
    const [answered] = await tx
      .select({ id: workOrderStepRecordTable.id })
      .from(workOrderStepRecordTable)
      .where(inArray(workOrderStepRecordTable.stepId, dropped))
      .limit(1);
    if (answered) {
      throw new HTTPException(409, {
        message: "A step that was answered can't be removed",
      });
    }
    await tx
      .delete(workOrderStepTable)
      .where(inArray(workOrderStepTable.id, dropped));
  }
  for (const [position, { id, ...step }] of steps.entries()) {
    const values = { ...stepValues(step), position };
    if (id) {
      await tx
        .update(workOrderStepTable)
        .set(values)
        .where(eq(workOrderStepTable.id, id));
    } else {
      await tx.insert(workOrderStepTable).values({
        ...values,
        workspaceId: operation.workspaceId,
        operationId: operation.id,
      });
    }
  }
}

function refuse(message: string): never {
  throw new HTTPException(422, { message });
}

/** Replaces what the operation waits for. */
async function saveDependencies(
  { tx }: PostingContext,
  operation: Pick<WorkOrderOperationRow, "id" | "workspaceId">,
  dependsOn: readonly string[],
  order: { operations: { id: string }[]; links: Links },
) {
  const wanted = [...new Set(dependsOn)];
  const known = new Set(order.operations.map(({ id }) => id));
  if (wanted.includes(operation.id)) {
    refuse("dependsOn: An operation can't wait for itself");
  }
  if (wanted.some((id) => !known.has(id))) {
    refuse("dependsOn: Unknown operation");
  }
  const links = [
    ...order.links.filter((link) => link.operationId !== operation.id),
    ...wanted.map((dependsOnId) => ({
      operationId: operation.id,
      dependsOnId,
    })),
  ];
  if (hasDependencyLoop(links)) {
    refuse("dependsOn: These operations would wait for each other");
  }
  await tx
    .delete(workOrderDependencyTable)
    .where(
      and(
        eq(workOrderDependencyTable.operationId, operation.id),
        wanted.length > 0
          ? notInArray(workOrderDependencyTable.dependsOnId, wanted)
          : undefined,
      ),
    );
  if (wanted.length > 0) {
    await tx
      .insert(workOrderDependencyTable)
      .values(
        wanted.map((dependsOnId) => ({
          operationId: operation.id,
          dependsOnId,
          workspaceId: operation.workspaceId,
        })),
      )
      .onConflictDoNothing();
  }
}

/**
 * After an operation came, went or moved: who may start now, and how many
 * pieces the order's last operations have passed.
 */
async function settle(
  context: PostingContext,
  order: WorkOrderRow,
  userId: string,
) {
  await refreshOperationReadiness(context, order.id);
  const updated = await refreshOrderProgress(context, order);
  if (compareDecimal(updated.completedQuantity, updated.receivedQuantity) < 0) {
    throw new HTTPException(409, {
      message:
        "Finished pieces of this order were received already, so its last operation can't change like this",
    });
  }
  announce(context, updated, null, userId);
}

function operationOf(
  operations: WorkOrderOperationRow[],
  operationId: string,
): WorkOrderOperationRow {
  const operation = operations.find(({ id }) => id === operationId);
  if (!operation) {
    throw new HTTPException(404, { message: OPERATION_NOT_FOUND });
  }
  return operation;
}

type OperationCall = OrderCall & { hiddenProjectIds: readonly string[] };

/** Adds an operation at the end; it waits for the ones that were last. */
export async function addOperation(
  call: OperationCall & { operation: OperationPatch & { name: string } },
): Promise<{ id: string }> {
  return onOrder(call, "operation_add", async (order, context) => {
    assertEdit("update", order);
    const { tx } = context;
    const now = await loadOrderOperations(tx, order.id);
    if (now.operations.length >= MAX_OPERATIONS) {
      refuse(`An order has at most ${MAX_OPERATIONS} operations`);
    }
    const id = createId();
    const values = await operationValues(
      context,
      order,
      null,
      call.operation,
      call.hiddenProjectIds,
    );
    await tx.insert(workOrderOperationTable).values({
      ...values,
      id,
      name: call.operation.name.trim(),
      workspaceId: order.workspaceId,
      workOrderId: order.id,
      position:
        Math.max(-1, ...now.operations.map(({ position }) => position)) + 1,
      targetQuantity: plannedPieces(order),
    });
    const self = { id, workspaceId: order.workspaceId };
    const followed = new Set(now.links.map((link) => link.dependsOnId));
    await saveDependencies(
      context,
      self,
      call.operation.dependsOn ??
        now.operations
          .filter((one) => !one.reworkOfId && !followed.has(one.id))
          .map((one) => one.id),
      { operations: [...now.operations, { id }], links: now.links },
    );
    if (call.operation.steps) {
      await saveSteps(context, self, call.operation.steps);
    }
    await orderHistory(context, order, call.userId, "operation_added", {
      operation: call.operation.name.trim(),
    });
    await settle(context, order, call.userId);
    return { id };
  });
}

const HISTORY_FIELDS = [
  "name",
  "type",
  "workCenterText",
  "setupMinutes",
  "runMinutes",
  "instruction",
  "instructionRequired",
];

export async function updateOperation(
  call: OperationCall & { operationId: string; patch: OperationPatch },
): Promise<void> {
  await onOrder(call, "operation_update", async (order, context) => {
    assertEdit("update", order);
    const { tx } = context;
    const now = await loadOrderOperations(tx, order.id);
    const operation = operationOf(now.operations, call.operationId);
    if (operation.status === "done" || operation.status === "cancelled") {
      throw new HTTPException(409, {
        message: `"${operation.name}" is finished. Open it again to change it.`,
      });
    }
    const values = await operationValues(
      context,
      order,
      operation,
      call.patch,
      call.hiddenProjectIds,
    );
    if (Object.keys(values).length > 0) {
      await tx
        .update(workOrderOperationTable)
        .set(values)
        .where(eq(workOrderOperationTable.id, operation.id));
    }
    if (call.patch.dependsOn) {
      await saveDependencies(context, operation, call.patch.dependsOn, now);
    }
    if (call.patch.steps) {
      await saveSteps(context, operation, call.patch.steps);
    }
    const before = {
      ...operation,
      setupMinutes: roundDecimal(operation.setupMinutes, 3),
      runMinutes: roundDecimal(operation.runMinutes, 4),
    };
    await orderHistory(context, order, call.userId, "operation_changed", {
      operation: operation.name,
      ...diffFields(before, { ...before, ...values }, HISTORY_FIELDS),
    });
    await settle(context, order, call.userId);
  });
}

/** Removes an operation nobody worked at; the ones after it close the gap. */
export async function removeOperation(
  call: OrderCall & { operationId: string },
): Promise<void> {
  await onOrder(call, "operation_remove", async (order, context) => {
    assertEdit("update", order);
    const { tx } = context;
    const { operations, links } = await loadOrderOperations(tx, order.id);
    const operation = operationOf(operations, call.operationId);
    if (!isUntouched(operation)) {
      throw new HTTPException(409, {
        message: `Work on "${operation.name}" has started, so it can't be removed`,
      });
    }
    if (
      !operation.reworkOfId &&
      !operations.some(
        (one) =>
          one.id !== operation.id &&
          !one.reworkOfId &&
          one.status !== "cancelled",
      )
    ) {
      throw new HTTPException(409, {
        message: "An order needs at least one operation",
      });
    }
    const before = links
      .filter((link) => link.operationId === operation.id)
      .map((link) => link.dependsOnId);
    const bridged = links
      .filter((link) => link.dependsOnId === operation.id)
      .flatMap((link) =>
        before.map((dependsOnId) => ({
          operationId: link.operationId,
          dependsOnId,
          workspaceId: order.workspaceId,
        })),
      );
    if (bridged.length > 0) {
      await tx
        .insert(workOrderDependencyTable)
        .values(bridged)
        .onConflictDoNothing();
    }
    await tx
      .delete(workOrderOperationTable)
      .where(eq(workOrderOperationTable.id, operation.id));
    // The photos people added there go with it.
    await removeRecordData(tx, {
      workspaceId: order.workspaceId,
      recordType: "work_order_operation",
      recordId: operation.id,
    });
    await orderHistory(context, order, call.userId, "operation_removed", {
      operation: operation.name,
    });
    await settle(context, order, call.userId);
  });
}

/**
 * Puts the operations in another order. Ones that simply run one after the
 * other follow it; links somebody set by hand stay as they are.
 */
export async function sortOperations(
  call: OrderCall & { ids: string[] },
): Promise<void> {
  await onOrder(call, "operation_sort", async (order, context) => {
    assertEdit("update", order);
    const { tx } = context;
    const { operations, links } = await loadOrderOperations(tx, order.id);
    const byId = new Map(operations.map((one) => [one.id, one]));
    if (
      new Set(call.ids).size !== call.ids.length ||
      call.ids.length !== operations.length ||
      call.ids.some((id) => !byId.has(id))
    ) {
      refuse("ids: Name every operation of this order exactly once");
    }
    for (const [position, id] of call.ids.entries()) {
      if (byId.get(id)?.position === position) continue;
      await tx
        .update(workOrderOperationTable)
        .set({ position })
        .where(eq(workOrderOperationTable.id, id));
    }
    const planned = operations.filter((one) => !one.reworkOfId);
    const flags = parallelFlags(planned, links);
    if (flags) {
      const next = routingDependencies(
        call.ids
          .filter((id) => flags.has(id))
          .map((id) => ({ id, parallel: flags.get(id) ?? false })),
      );
      await tx.delete(workOrderDependencyTable).where(
        inArray(
          workOrderDependencyTable.operationId,
          operations.map(({ id }) => id),
        ),
      );
      if (next.length > 0) {
        await tx
          .insert(workOrderDependencyTable)
          .values(
            next.map((link) => ({ ...link, workspaceId: order.workspaceId })),
          );
      }
    }
    await orderHistory(context, order, call.userId, "operations_sorted", {});
    await settle(context, order, call.userId);
  });
}

/**
 * Sends pieces back: an operation of their own, for that many pieces, that
 * redoes the work. What it finishes counts where the pieces came from. They
 * are reported there as rework when nobody did that yet.
 */
export async function sendBack(
  call: OrderCall & {
    operationId: string;
    quantity: string;
    name?: string;
    reasonId?: string | null;
    note?: string | null;
    /**
     * A rework routing's operations, run one after the other. The
     * last one finishes the pieces; the ones before it lead up to it.
     */
    routing?: { name: string; operations: readonly ReworkOperation[] };
  },
): Promise<{ id: string }> {
  return onOrder(call, "operation_rework", async (order, context) => {
    assertEdit("send_back", order);
    const { tx } = context;
    const quantity = addDecimal(call.quantity, "0");
    await assertPieces(tx, order.itemId, quantity);
    const { operations } = await loadOrderOperations(tx, order.id);
    const operation = operationOf(operations, call.operationId);
    if (operation.status === "done" || operation.status === "cancelled") {
      throw new HTTPException(409, {
        message: `"${operation.name}" is finished. Open it again first.`,
      });
    }
    const planned = sum(
      operations
        .filter(
          (one) =>
            one.reworkOfId === operation.id && one.status !== "cancelled",
        )
        .map((one) => one.targetQuantity),
    );
    // Good and scrapped pieces are settled; a wrong report is taken back first.
    const left = subtract(
      operation.targetQuantity,
      sum([operation.goodQuantity, operation.scrappedQuantity, planned]),
    );
    if (compareDecimal(quantity, left) > 0) {
      throw new HTTPException(422, {
        message:
          compareDecimal(left, "0") > 0
            ? `Only ${left} pieces of "${operation.name}" are not reported good or scrapped yet.`
            : `All pieces of "${operation.name}" are reported good or scrapped. Correct the report first.`,
      });
    }
    const reported = subtract(operation.reworkedQuantity, planned);
    const unreported = subtract(quantity, reported);
    if (compareDecimal(unreported, "0") > 0) {
      await reportQuantity(context, {
        workspaceId: order.workspaceId,
        userId: call.userId,
        operationId: operation.id,
        kind: "rework",
        quantity: unreported,
        reasonId: call.reasonId,
        note: call.note,
        keepOpen: true,
        forOthers: true,
      });
    }
    const steps = call.routing?.operations ?? [];
    if (steps.length > 0) {
      return addReworkRouting(context, {
        order,
        operation,
        quantity,
        steps,
        routingName: call.routing?.name ?? operation.name,
        userId: call.userId,
        note: call.note,
        settle: () => settle(context, order, call.userId),
      });
    }
    // It stands right after the operation its pieces come from.
    await tx
      .update(workOrderOperationTable)
      .set({ position: sql`${workOrderOperationTable.position} + 1` })
      .where(
        and(
          eq(workOrderOperationTable.workOrderId, order.id),
          gt(workOrderOperationTable.position, operation.position),
        ),
      );
    const id = createId();
    const name = call.name?.trim() || operation.name;
    await tx.insert(workOrderOperationTable).values({
      id,
      workspaceId: order.workspaceId,
      workOrderId: order.id,
      position: operation.position + 1,
      name,
      type: operation.type,
      processId: operation.processId,
      workCenterId: operation.workCenterId,
      workCenterText: operation.workCenterText,
      setupMinutes: operation.setupMinutes,
      runMinutes: operation.runMinutes,
      targetQuantity: quantity,
      instruction: call.note?.trim() || operation.instruction,
      tools: operation.tools,
      parameters: operation.parameters,
      skillId: operation.skillId,
      reworkOfId: operation.id,
    });
    await orderHistory(context, order, call.userId, "sent_back", {
      operation: operation.name,
      quantity,
      ...(call.note?.trim() ? { note: call.note.trim() } : {}),
    });
    await settle(context, order, call.userId);
    return { id };
  });
}
