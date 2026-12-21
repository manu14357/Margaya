import {
  compareDecimal,
  fitsQuantityColumn,
  isDecimalString,
  roundDecimal,
} from "@margaya/apps";
import { and, count, eq, isNull, max, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inspectionChecklistTable,
  itemMethodOperationTable,
  itemOperationParameterTable,
  itemOperationStepTable,
  itemOperationToolTable,
  itemTable,
  processTable,
  workCenterTable,
  workInstructionTable,
} from "../database/schema";
import { releaseOperations } from "../inspection-plan/method-operations";
import { loadSkill } from "../skill/skills";
import { assertSameSet, positiveDecimal, unreleasedUseProblem } from "./lines";
import {
  MAX_OPERATIONS_PER_METHOD,
  MAX_PARAMETERS_PER_OPERATION,
  MAX_STEPS_PER_OPERATION,
  MAX_TOOLS_PER_OPERATION,
  OPERATION_NOT_FOUND,
  PARAMETER_NOT_FOUND,
  STEP_NOT_FOUND,
  TOOL_NOT_FOUND,
  type Transaction,
} from "./types";
import { withMethodWrite } from "./write";

// The routing: operations, and at 2+ their typed steps, tools and process
// parameters. Times are minutes, zero or more (never "pieces per hour", which
// can divide by zero). Every write takes the owning method's lock.

export type OperationInput = {
  name: string;
  type?: "process" | "assembly" | "inspection";
  processId?: string | null;
  workCenterId?: string | null;
  workCenterText?: string | null;
  setupMinutes?: string;
  runMinutes?: string;
  parallel?: boolean;
  instruction?: string | null;
  inspectionChecklistId?: string | null;
  workInstructionId?: string | null;
  workInstructionRequired?: boolean;
  skillId?: string | null;
};

const MAX_MINUTES = "1000000";

export function minutesDecimal(field: string, value: string, scale: number) {
  if (!isDecimalString(value) || !fitsQuantityColumn(value)) {
    throw new HTTPException(400, { message: `${field}: Not a number` });
  }
  const rounded = roundDecimal(value, scale);
  if (
    compareDecimal(rounded, "0", scale) < 0 ||
    compareDecimal(rounded, MAX_MINUTES, scale) > 0
  ) {
    throw new HTTPException(422, {
      message: `${field}: Must be between 0 and ${MAX_MINUTES} minutes`,
    });
  }
  return rounded;
}

export async function assertInWorkspace(
  tx: Transaction,
  workspaceId: string,
  values: {
    processId?: string | null;
    workCenterId?: string | null;
    inspectionChecklistId?: string | null;
    skillId?: string | null;
  },
  checklistAccess: {
    /** The caller's restricted projects: their checklists are unknown. */
    hiddenProjectIds: readonly string[];
    /** Already on the operation: kept even when its project is hidden. */
    currentChecklistId?: string | null;
  },
) {
  if (values.processId) {
    const [row] = await tx
      .select({ id: processTable.id })
      .from(processTable)
      .where(
        and(
          eq(processTable.id, values.processId),
          eq(processTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!row)
      throw new HTTPException(422, { message: "processId: Unknown process" });
  }
  if (values.workCenterId) {
    const [row] = await tx
      .select({ id: workCenterTable.id })
      .from(workCenterTable)
      .where(
        and(
          eq(workCenterTable.id, values.workCenterId),
          eq(workCenterTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!row) {
      throw new HTTPException(422, {
        message: "workCenterId: Unknown work center",
      });
    }
  }
  if (values.skillId) await loadSkill(tx, workspaceId, values.skillId);
  if (values.inspectionChecklistId) {
    const [row] = await tx
      .select({
        id: inspectionChecklistTable.id,
        projectId: inspectionChecklistTable.projectId,
      })
      .from(inspectionChecklistTable)
      .where(
        and(
          eq(inspectionChecklistTable.id, values.inspectionChecklistId),
          eq(inspectionChecklistTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    const hidden =
      row &&
      row.id !== checklistAccess.currentChecklistId &&
      checklistAccess.hiddenProjectIds.includes(row.projectId);
    if (!row || hidden) {
      throw new HTTPException(422, {
        message: "inspectionChecklistId: Unknown checklist",
      });
    }
  }
}

/** The caller picks from the instructions in use; one set before may stay. */
async function assertInstruction(
  tx: Transaction,
  workspaceId: string,
  instructionId: string | null | undefined,
  currentId: string | null,
) {
  if (!instructionId || instructionId === currentId) return;
  const [row] = await tx
    .select({ id: workInstructionTable.id })
    .from(workInstructionTable)
    .where(
      and(
        eq(workInstructionTable.id, instructionId),
        eq(workInstructionTable.workspaceId, workspaceId),
        isNull(workInstructionTable.archivedAt),
      ),
    )
    .limit(1);
  if (!row) {
    throw new HTTPException(422, {
      message: "workInstructionId: Unknown or archived work instruction",
    });
  }
}

function operationValues(input: Partial<OperationInput>) {
  const set: Partial<typeof itemMethodOperationTable.$inferInsert> = {};
  if (input.name !== undefined) set.name = input.name.trim();
  if (input.type !== undefined) set.type = input.type;
  if (input.processId !== undefined) set.processId = input.processId;
  if (input.workCenterId !== undefined) set.workCenterId = input.workCenterId;
  if (input.workCenterText !== undefined) {
    set.workCenterText = input.workCenterText?.trim() || null;
  }
  if (input.setupMinutes !== undefined) {
    set.setupMinutes = minutesDecimal("setupMinutes", input.setupMinutes, 3);
  }
  if (input.runMinutes !== undefined) {
    set.runMinutes = minutesDecimal("runMinutes", input.runMinutes, 4);
  }
  if (input.parallel !== undefined) set.parallel = input.parallel;
  if (input.instruction !== undefined) {
    set.instruction = input.instruction?.trim() || null;
  }
  if (input.inspectionChecklistId !== undefined) {
    set.inspectionChecklistId = input.inspectionChecklistId;
  }
  if (input.workInstructionId !== undefined) {
    set.workInstructionId = input.workInstructionId;
  }
  if (input.workInstructionRequired !== undefined) {
    set.workInstructionRequired = input.workInstructionRequired;
  }
  if (input.skillId !== undefined) set.skillId = input.skillId;
  // Nothing to follow, nothing to require.
  if (input.workInstructionId === null) set.workInstructionRequired = false;
  // A work center picked from the list replaces typed text, and back.
  if (set.workCenterId) set.workCenterText = null;
  if (set.workCenterText) set.workCenterId = null;
  return set;
}

export async function addOperation(input: {
  methodId: string;
  actorId: string;
  operation: OperationInput;
  acknowledgedWarnings?: string[];
  hiddenProjectIds: readonly string[];
}) {
  const values = operationValues(input.operation);
  return withMethodWrite(input, async (tx, { method }) => {
    await assertInWorkspace(tx, method.workspaceId, input.operation, {
      hiddenProjectIds: input.hiddenProjectIds,
    });
    await assertInstruction(
      tx,
      method.workspaceId,
      input.operation.workInstructionId,
      null,
    );
    const [stats] = await tx
      .select({ n: count(), last: max(itemMethodOperationTable.position) })
      .from(itemMethodOperationTable)
      .where(eq(itemMethodOperationTable.methodId, method.id));
    if ((stats?.n ?? 0) >= MAX_OPERATIONS_PER_METHOD) {
      throw new HTTPException(422, {
        message: `A method holds at most ${MAX_OPERATIONS_PER_METHOD} operations`,
      });
    }
    const [row] = await tx
      .insert(itemMethodOperationTable)
      .values({
        ...values,
        name: values.name ?? input.operation.name,
        workspaceId: method.workspaceId,
        methodId: method.id,
        position: (stats?.last ?? -1) + 1,
      })
      .returning({ id: itemMethodOperationTable.id });
    return { id: row?.id ?? "" };
  });
}

async function loadOperation(operationId: string) {
  const [row] = await db
    .select({
      id: itemMethodOperationTable.id,
      methodId: itemMethodOperationTable.methodId,
    })
    .from(itemMethodOperationTable)
    .where(eq(itemMethodOperationTable.id, operationId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: OPERATION_NOT_FOUND });
  return row;
}

export async function updateOperation(input: {
  operationId: string;
  actorId: string;
  patch: Partial<OperationInput>;
  acknowledgedWarnings?: string[];
  hiddenProjectIds: readonly string[];
}) {
  const operation = await loadOperation(input.operationId);
  const set = operationValues(input.patch);
  return withMethodWrite(
    {
      methodId: operation.methodId,
      actorId: input.actorId,
      acknowledgedWarnings: input.acknowledgedWarnings,
    },
    async (tx, { method }) => {
      const [current] = await tx
        .select({
          checklistId: itemMethodOperationTable.inspectionChecklistId,
          instructionId: itemMethodOperationTable.workInstructionId,
        })
        .from(itemMethodOperationTable)
        .where(eq(itemMethodOperationTable.id, operation.id))
        .limit(1);
      await assertInWorkspace(tx, method.workspaceId, input.patch, {
        hiddenProjectIds: input.hiddenProjectIds,
        currentChecklistId: current?.checklistId ?? null,
      });
      await assertInstruction(
        tx,
        method.workspaceId,
        input.patch.workInstructionId,
        current?.instructionId ?? null,
      );
      if (Object.keys(set).length > 0) {
        await tx
          .update(itemMethodOperationTable)
          .set(set)
          .where(
            and(
              eq(itemMethodOperationTable.id, operation.id),
              eq(itemMethodOperationTable.methodId, method.id),
            ),
          );
      }
      return { id: operation.id };
    },
  );
}

export async function deleteOperation(input: {
  operationId: string;
  actorId: string;
  acknowledgedWarnings?: string[];
}) {
  const operation = await loadOperation(input.operationId);
  return withMethodWrite(
    {
      methodId: operation.methodId,
      actorId: input.actorId,
      acknowledgedWarnings: input.acknowledgedWarnings,
    },
    async (tx, { method }) => {
      await releaseOperations(tx, { operationId: operation.id });
      // BOM lines consumed at it keep their place, linked to no operation.
      await tx
        .delete(itemMethodOperationTable)
        .where(
          and(
            eq(itemMethodOperationTable.id, operation.id),
            eq(itemMethodOperationTable.methodId, method.id),
          ),
        );
      return { id: operation.id, deleted: true as const };
    },
  );
}

export async function reorderOperations(input: {
  methodId: string;
  actorId: string;
  ids: string[];
  acknowledgedWarnings?: string[];
}) {
  return withMethodWrite(input, async (tx, { method }) => {
    const rows = await tx
      .select({ id: itemMethodOperationTable.id })
      .from(itemMethodOperationTable)
      .where(eq(itemMethodOperationTable.methodId, method.id));
    assertSameSet(
      input.ids,
      rows.map((row) => row.id),
    );
    for (const [position, id] of input.ids.entries()) {
      await tx
        .update(itemMethodOperationTable)
        .set({ position })
        .where(
          and(
            eq(itemMethodOperationTable.id, id),
            eq(itemMethodOperationTable.methodId, method.id),
          ),
        );
    }
    return { ids: input.ids };
  });
}

// ---------------------------------------------------------------------------
// Steps (2+): the inspection answer types plus a pick from a list.

export type StepInput = {
  kind: "pass_fail" | "number" | "text" | "photo" | "list";
  label: string;
  help?: string | null;
  required?: boolean;
  min?: string | null;
  max?: string | null;
  unit?: string | null;
  options?: string[];
};

/** Normalises a step for its kind: only a number keeps limits, only a list options. */
export function stepValues(input: StepInput) {
  const isNumber = input.kind === "number";
  const isList = input.kind === "list";
  const decimal = (field: string, value: string | null | undefined) => {
    if (!isNumber || value === null || value === undefined || value === "") {
      return null;
    }
    if (!isDecimalString(value) || !fitsQuantityColumn(value)) {
      throw new HTTPException(400, { message: `${field}: Not a number` });
    }
    return roundDecimal(value, 6);
  };
  const min = decimal("min", input.min);
  const max = decimal("max", input.max);
  if (min !== null && max !== null && compareDecimal(min, max) > 0) {
    throw new HTTPException(422, { message: "min: Must not be above max" });
  }
  const options = isList
    ? [...new Set((input.options ?? []).map((option) => option.trim()))].filter(
        Boolean,
      )
    : [];
  if (isList && options.length < 2) {
    throw new HTTPException(422, {
      message: "options: A list step needs at least two choices",
    });
  }
  return {
    kind: input.kind,
    label: input.label.trim(),
    help: input.help?.trim() || null,
    required: input.required ?? false,
    min,
    max,
    unit: isNumber ? input.unit?.trim() || null : null,
    options,
  };
}

async function loadStep(stepId: string) {
  const [row] = await db
    .select()
    .from(itemOperationStepTable)
    .where(eq(itemOperationStepTable.id, stepId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: STEP_NOT_FOUND });
  return row;
}

export async function addStep(input: {
  operationId: string;
  actorId: string;
  step: StepInput;
  acknowledgedWarnings?: string[];
}) {
  const operation = await loadOperation(input.operationId);
  const values = stepValues(input.step);
  return withMethodWrite(
    {
      methodId: operation.methodId,
      actorId: input.actorId,
      acknowledgedWarnings: input.acknowledgedWarnings,
    },
    async (tx, { method }) => {
      const [stats] = await tx
        .select({ n: count(), last: max(itemOperationStepTable.position) })
        .from(itemOperationStepTable)
        .where(eq(itemOperationStepTable.operationId, operation.id));
      if ((stats?.n ?? 0) >= MAX_STEPS_PER_OPERATION) {
        throw new HTTPException(422, {
          message: `An operation holds at most ${MAX_STEPS_PER_OPERATION} steps`,
        });
      }
      const [row] = await tx
        .insert(itemOperationStepTable)
        .values({
          ...values,
          workspaceId: method.workspaceId,
          operationId: operation.id,
          position: (stats?.last ?? -1) + 1,
        })
        .returning({ id: itemOperationStepTable.id });
      return { id: row?.id ?? "" };
    },
  );
}

export async function updateStep(input: {
  stepId: string;
  actorId: string;
  patch: Partial<StepInput>;
  acknowledgedWarnings?: string[];
}) {
  const step = await loadStep(input.stepId);
  const operation = await loadOperation(step.operationId);
  const values = stepValues({
    kind: input.patch.kind ?? step.kind,
    label: input.patch.label ?? step.label,
    help: input.patch.help !== undefined ? input.patch.help : step.help,
    required: input.patch.required ?? step.required,
    min:
      input.patch.min !== undefined
        ? input.patch.min
        : step.min === null
          ? null
          : String(step.min),
    max:
      input.patch.max !== undefined
        ? input.patch.max
        : step.max === null
          ? null
          : String(step.max),
    unit: input.patch.unit !== undefined ? input.patch.unit : step.unit,
    options: input.patch.options ?? step.options,
  });
  return withMethodWrite(
    {
      methodId: operation.methodId,
      actorId: input.actorId,
      acknowledgedWarnings: input.acknowledgedWarnings,
    },
    async (tx) => {
      await tx
        .update(itemOperationStepTable)
        .set(values)
        .where(eq(itemOperationStepTable.id, step.id));
      return { id: step.id };
    },
  );
}

export async function deleteStep(input: {
  stepId: string;
  actorId: string;
  acknowledgedWarnings?: string[];
}) {
  const step = await loadStep(input.stepId);
  const operation = await loadOperation(step.operationId);
  return withMethodWrite(
    {
      methodId: operation.methodId,
      actorId: input.actorId,
      acknowledgedWarnings: input.acknowledgedWarnings,
    },
    async (tx) => {
      await tx
        .delete(itemOperationStepTable)
        .where(eq(itemOperationStepTable.id, step.id));
      return { id: step.id, deleted: true as const };
    },
  );
}

export async function reorderSteps(input: {
  operationId: string;
  actorId: string;
  ids: string[];
  acknowledgedWarnings?: string[];
}) {
  const operation = await loadOperation(input.operationId);
  return withMethodWrite(
    {
      methodId: operation.methodId,
      actorId: input.actorId,
      acknowledgedWarnings: input.acknowledgedWarnings,
    },
    async (tx) => {
      const rows = await tx
        .select({ id: itemOperationStepTable.id })
        .from(itemOperationStepTable)
        .where(eq(itemOperationStepTable.operationId, operation.id));
      assertSameSet(
        input.ids,
        rows.map((row) => row.id),
      );
      for (const [position, id] of input.ids.entries()) {
        await tx
          .update(itemOperationStepTable)
          .set({ position })
          .where(
            and(
              eq(itemOperationStepTable.id, id),
              eq(itemOperationStepTable.operationId, operation.id),
            ),
          );
      }
      return { ids: input.ids };
    },
  );
}

// ---------------------------------------------------------------------------
// Tools (2+): a tool item of the workspace, once per operation.

async function assertToolItem(
  method: { workspaceId: string; changeId: string | null },
  toolItemId: string,
) {
  const [tool] = await db
    .select({
      kind: itemTable.kind,
      active: itemTable.active,
      createdByChangeId: itemTable.createdByChangeId,
      revisionStatus: itemTable.revisionStatus,
    })
    .from(itemTable)
    .where(
      and(
        eq(itemTable.id, toolItemId),
        eq(itemTable.workspaceId, method.workspaceId),
      ),
    )
    .limit(1);
  if (!tool)
    throw new HTTPException(422, { message: "toolItemId: Unknown item" });
  if (tool.kind !== "tool") {
    throw new HTTPException(422, { message: "toolItemId: Not a tool item" });
  }
  const refusal = unreleasedUseProblem(method, tool);
  if (refusal) {
    throw new HTTPException(422, { message: `toolItemId: ${refusal}` });
  }
}

async function loadTool(toolId: string) {
  const [row] = await db
    .select()
    .from(itemOperationToolTable)
    .where(eq(itemOperationToolTable.id, toolId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: TOOL_NOT_FOUND });
  return row;
}

export async function addTool(input: {
  operationId: string;
  actorId: string;
  tool: { toolItemId: string; quantity?: string; note?: string | null };
  acknowledgedWarnings?: string[];
}) {
  const operation = await loadOperation(input.operationId);
  const quantity = positiveDecimal("quantity", input.tool.quantity ?? "1");
  return withMethodWrite(
    {
      methodId: operation.methodId,
      actorId: input.actorId,
      acknowledgedWarnings: input.acknowledgedWarnings,
    },
    async (tx, { method }) => {
      await assertToolItem(method, input.tool.toolItemId);
      const [stats] = await tx
        .select({ n: count(), last: max(itemOperationToolTable.position) })
        .from(itemOperationToolTable)
        .where(eq(itemOperationToolTable.operationId, operation.id));
      if ((stats?.n ?? 0) >= MAX_TOOLS_PER_OPERATION) {
        throw new HTTPException(422, {
          message: `An operation holds at most ${MAX_TOOLS_PER_OPERATION} tools`,
        });
      }
      const [row] = await tx
        .insert(itemOperationToolTable)
        .values({
          workspaceId: method.workspaceId,
          operationId: operation.id,
          toolItemId: input.tool.toolItemId,
          quantity,
          note: input.tool.note?.trim() || null,
          position: (stats?.last ?? -1) + 1,
        })
        .onConflictDoNothing()
        .returning({ id: itemOperationToolTable.id });
      if (!row) {
        throw new HTTPException(409, {
          message: "This tool is already on the operation",
        });
      }
      return { id: row.id };
    },
  );
}

export async function updateTool(input: {
  toolId: string;
  actorId: string;
  patch: { quantity?: string; note?: string | null };
  acknowledgedWarnings?: string[];
}) {
  const tool = await loadTool(input.toolId);
  const operation = await loadOperation(tool.operationId);
  const set: Partial<typeof itemOperationToolTable.$inferInsert> = {};
  if (input.patch.quantity !== undefined) {
    set.quantity = positiveDecimal("quantity", input.patch.quantity);
  }
  if (input.patch.note !== undefined)
    set.note = input.patch.note?.trim() || null;
  return withMethodWrite(
    {
      methodId: operation.methodId,
      actorId: input.actorId,
      acknowledgedWarnings: input.acknowledgedWarnings,
    },
    async (tx) => {
      if (Object.keys(set).length > 0) {
        await tx
          .update(itemOperationToolTable)
          .set(set)
          .where(eq(itemOperationToolTable.id, tool.id));
      }
      return { id: tool.id };
    },
  );
}

export async function deleteTool(input: {
  toolId: string;
  actorId: string;
  acknowledgedWarnings?: string[];
}) {
  const tool = await loadTool(input.toolId);
  const operation = await loadOperation(tool.operationId);
  return withMethodWrite(
    {
      methodId: operation.methodId,
      actorId: input.actorId,
      acknowledgedWarnings: input.acknowledgedWarnings,
    },
    async (tx) => {
      await tx
        .delete(itemOperationToolTable)
        .where(eq(itemOperationToolTable.id, tool.id));
      return { id: tool.id, deleted: true as const };
    },
  );
}

// ---------------------------------------------------------------------------
// Parameters (2+): key/value pairs, keys unique per operation (any case).

async function loadParameter(parameterId: string) {
  const [row] = await db
    .select()
    .from(itemOperationParameterTable)
    .where(eq(itemOperationParameterTable.id, parameterId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: PARAMETER_NOT_FOUND });
  return row;
}

async function assertKeyFree(
  tx: Transaction,
  operationId: string,
  key: string,
  exceptId?: string,
) {
  const [taken] = await tx
    .select({ id: itemOperationParameterTable.id })
    .from(itemOperationParameterTable)
    .where(
      and(
        eq(itemOperationParameterTable.operationId, operationId),
        sql`lower(${itemOperationParameterTable.key}) = lower(${key})`,
        exceptId ? ne(itemOperationParameterTable.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  if (taken) {
    throw new HTTPException(409, {
      message: "key: The operation already has this parameter",
    });
  }
}

export async function addParameter(input: {
  operationId: string;
  actorId: string;
  parameter: { key: string; value: string; unit?: string | null };
  acknowledgedWarnings?: string[];
}) {
  const operation = await loadOperation(input.operationId);
  const key = input.parameter.key.trim();
  return withMethodWrite(
    {
      methodId: operation.methodId,
      actorId: input.actorId,
      acknowledgedWarnings: input.acknowledgedWarnings,
    },
    async (tx, { method }) => {
      await assertKeyFree(tx, operation.id, key);
      const [stats] = await tx
        .select({ n: count(), last: max(itemOperationParameterTable.position) })
        .from(itemOperationParameterTable)
        .where(eq(itemOperationParameterTable.operationId, operation.id));
      if ((stats?.n ?? 0) >= MAX_PARAMETERS_PER_OPERATION) {
        throw new HTTPException(422, {
          message: `An operation holds at most ${MAX_PARAMETERS_PER_OPERATION} parameters`,
        });
      }
      const [row] = await tx
        .insert(itemOperationParameterTable)
        .values({
          workspaceId: method.workspaceId,
          operationId: operation.id,
          key,
          value: input.parameter.value.trim(),
          unit: input.parameter.unit?.trim() || null,
          position: (stats?.last ?? -1) + 1,
        })
        .returning({ id: itemOperationParameterTable.id });
      return { id: row?.id ?? "" };
    },
  );
}

export async function updateParameter(input: {
  parameterId: string;
  actorId: string;
  patch: { key?: string; value?: string; unit?: string | null };
  acknowledgedWarnings?: string[];
}) {
  const parameter = await loadParameter(input.parameterId);
  const operation = await loadOperation(parameter.operationId);
  return withMethodWrite(
    {
      methodId: operation.methodId,
      actorId: input.actorId,
      acknowledgedWarnings: input.acknowledgedWarnings,
    },
    async (tx) => {
      const set: Partial<typeof itemOperationParameterTable.$inferInsert> = {};
      if (input.patch.key !== undefined) {
        set.key = input.patch.key.trim();
        await assertKeyFree(tx, operation.id, set.key, parameter.id);
      }
      if (input.patch.value !== undefined) set.value = input.patch.value.trim();
      if (input.patch.unit !== undefined) {
        set.unit = input.patch.unit?.trim() || null;
      }
      if (Object.keys(set).length > 0) {
        await tx
          .update(itemOperationParameterTable)
          .set(set)
          .where(eq(itemOperationParameterTable.id, parameter.id));
      }
      return { id: parameter.id };
    },
  );
}

export async function deleteParameter(input: {
  parameterId: string;
  actorId: string;
  acknowledgedWarnings?: string[];
}) {
  const parameter = await loadParameter(input.parameterId);
  const operation = await loadOperation(parameter.operationId);
  return withMethodWrite(
    {
      methodId: operation.methodId,
      actorId: input.actorId,
      acknowledgedWarnings: input.acknowledgedWarnings,
    },
    async (tx) => {
      await tx
        .delete(itemOperationParameterTable)
        .where(eq(itemOperationParameterTable.id, parameter.id));
      return { id: parameter.id, deleted: true as const };
    },
  );
}
