import { roundDecimal } from "@margaya/apps";
import { and, asc, count, desc, eq, inArray, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  changeRequestTable,
  inspectionChecklistTable,
  itemMethodLineTable,
  itemMethodOperationTable,
  itemMethodTable,
  itemOperationParameterTable,
  itemOperationStepTable,
  itemOperationToolTable,
  itemTable,
  processTable,
  skillTable,
  taskTable,
  unitTable,
  workCenterTable,
  workInstructionTable,
} from "../database/schema";
import { picturesOfItems } from "../item/pictures";
import { lockVerdict, readReleaseControl } from "./lock";
import { ITEM_NOT_FOUND, METHOD_NOT_FOUND } from "./types";

// Reads of methods for the editor. Decimal columns come back as decimal
// strings without trailing zeros (the shared precision rule), never floats.

export function decimalText(value: unknown, scale = 6): string {
  return roundDecimal(String(value), scale);
}

export function nullableDecimal(value: unknown, scale = 6): string | null {
  return value === null || value === undefined
    ? null
    : decimalText(value, scale);
}

export async function loadItemSummary(itemId: string) {
  const [item] = await db
    .select({
      id: itemTable.id,
      workspaceId: itemTable.workspaceId,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
      kind: itemTable.kind,
      supply: itemTable.supply,
      unitId: itemTable.unitId,
      active: itemTable.active,
      revisionStatus: itemTable.revisionStatus,
      createdByChangeId: itemTable.createdByChangeId,
    })
    .from(itemTable)
    .where(eq(itemTable.id, itemId))
    .limit(1);
  return item;
}

/** Every version of an item, newest first, with how much each holds. */
export async function listMethods(
  itemId: string,
  hiddenProjectIds: readonly string[],
) {
  const hidden = new Set(hiddenProjectIds);
  const item = await loadItemSummary(itemId);
  if (!item) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  const rows = await db
    .select({
      id: itemMethodTable.id,
      version: itemMethodTable.version,
      status: itemMethodTable.status,
      note: itemMethodTable.note,
      changeId: itemMethodTable.changeId,
      changeNumber: changeRequestTable.number,
      changeStage: changeRequestTable.stage,
      changeProjectId: taskTable.projectId,
      changeTaskDeletedAt: taskTable.deletedAt,
      activatedAt: itemMethodTable.activatedAt,
      activatedBy: itemMethodTable.activatedBy,
      archivedAt: itemMethodTable.archivedAt,
      createdAt: itemMethodTable.createdAt,
      updatedAt: itemMethodTable.updatedAt,
    })
    .from(itemMethodTable)
    .leftJoin(
      changeRequestTable,
      eq(changeRequestTable.id, itemMethodTable.changeId),
    )
    .leftJoin(taskTable, eq(taskTable.id, changeRequestTable.taskId))
    .where(eq(itemMethodTable.itemId, itemId))
    .orderBy(desc(itemMethodTable.version));
  const ids = rows.map((row) => row.id);
  const [lineCounts, operationCounts] = ids.length
    ? await Promise.all([
        db
          .select({ methodId: itemMethodLineTable.methodId, n: count() })
          .from(itemMethodLineTable)
          .where(inArray(itemMethodLineTable.methodId, ids))
          .groupBy(itemMethodLineTable.methodId),
        db
          .select({ methodId: itemMethodOperationTable.methodId, n: count() })
          .from(itemMethodOperationTable)
          .where(inArray(itemMethodOperationTable.methodId, ids))
          .groupBy(itemMethodOperationTable.methodId),
      ])
    : [[], []];
  const lines = new Map(lineCounts.map((row) => [row.methodId, row.n]));
  const operations = new Map(
    operationCounts.map((row) => [row.methodId, row.n]),
  );
  return {
    itemId,
    methods: rows.map((row) => ({
      id: row.id,
      version: row.version,
      status: row.status,
      note: row.note,
      changeRequest:
        row.changeId &&
        row.changeNumber &&
        changeVisible(row.changeProjectId, row.changeTaskDeletedAt, hidden)
          ? {
              id: row.changeId,
              number: row.changeNumber,
              stage: row.changeStage ?? "draft",
            }
          : null,
      lineCount: lines.get(row.id) ?? 0,
      operationCount: operations.get(row.id) ?? 0,
      activatedAt: row.activatedAt,
      activatedBy: row.activatedBy,
      archivedAt: row.archivedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    })),
  };
}

/**
 * Whether the caller may see a change request: its task is out of the trash
 * and in a project not hidden from them. A hidden one stays unnamed.
 */
function changeVisible(
  projectId: string | null,
  deletedAt: Date | null,
  hidden: ReadonlySet<string>,
) {
  return Boolean(projectId && !deletedAt && !hidden.has(projectId));
}

/**
 * One method with its BOM lines, operations and their children.
 * `hiddenProjectIds` are the caller's restricted projects: a change request
 * or an inspection checklist there is left unnamed (a checklist keeps its
 * id, so the operation still shows one is set).
 */
export async function getMethodDetail(
  methodId: string,
  hiddenProjectIds: readonly string[],
) {
  const hidden = new Set(hiddenProjectIds);
  const [method] = await db
    .select()
    .from(itemMethodTable)
    .where(eq(itemMethodTable.id, methodId))
    .limit(1);
  if (!method) throw new HTTPException(404, { message: METHOD_NOT_FOUND });
  const item = await loadItemSummary(method.itemId);
  if (!item) throw new HTTPException(404, { message: METHOD_NOT_FOUND });

  const [change] = method.changeId
    ? await db
        .select({
          id: changeRequestTable.id,
          number: changeRequestTable.number,
          stage: changeRequestTable.stage,
          taskId: changeRequestTable.taskId,
          projectId: taskTable.projectId,
          deletedAt: taskTable.deletedAt,
        })
        .from(changeRequestTable)
        .innerJoin(taskTable, eq(taskTable.id, changeRequestTable.taskId))
        .where(eq(changeRequestTable.id, method.changeId))
        .limit(1)
    : [];

  const lineRows = await db
    .select({
      id: itemMethodLineTable.id,
      position: itemMethodLineTable.position,
      quantity: itemMethodLineTable.quantity,
      unitId: itemMethodLineTable.unitId,
      unitCode: unitTable.code,
      conversionFactor: itemMethodLineTable.conversionFactor,
      scrapPercent: itemMethodLineTable.scrapPercent,
      lineType: itemMethodLineTable.lineType,
      operationId: itemMethodLineTable.operationId,
      note: itemMethodLineTable.note,
      consume: itemMethodLineTable.consume,
      componentMethodId: itemMethodLineTable.componentMethodId,
      componentItemId: itemTable.id,
      componentNumber: itemTable.number,
      componentRevision: itemTable.revision,
      componentName: itemTable.name,
      componentKind: itemTable.kind,
      componentSupply: itemTable.supply,
      componentUnitId: itemTable.unitId,
      componentActive: itemTable.active,
      componentRevisionStatus: itemTable.revisionStatus,
      componentIsCurrent: itemTable.isCurrentRevision,
    })
    .from(itemMethodLineTable)
    .innerJoin(itemTable, eq(itemTable.id, itemMethodLineTable.componentItemId))
    .leftJoin(unitTable, eq(unitTable.id, itemMethodLineTable.unitId))
    .where(eq(itemMethodLineTable.methodId, methodId))
    .orderBy(asc(itemMethodLineTable.position), asc(itemMethodLineTable.id));

  const pictures = await picturesOfItems(
    method.workspaceId,
    lineRows.map((row) => row.componentItemId),
  );
  const unitIds = [
    ...new Set(lineRows.map((row) => row.componentUnitId)),
  ].filter((id) => id);
  const componentMethodIds = [
    ...new Set(
      lineRows
        .map((row) => row.componentMethodId)
        .filter((id): id is string => id !== null),
    ),
  ];
  const [componentUnits, componentMethods] = await Promise.all([
    unitIds.length
      ? db
          .select({ id: unitTable.id, code: unitTable.code })
          .from(unitTable)
          .where(inArray(unitTable.id, unitIds))
      : Promise.resolve([]),
    componentMethodIds.length
      ? db
          .select({
            id: itemMethodTable.id,
            version: itemMethodTable.version,
            status: itemMethodTable.status,
          })
          .from(itemMethodTable)
          .where(inArray(itemMethodTable.id, componentMethodIds))
      : Promise.resolve([]),
  ]);
  const unitCode = new Map(componentUnits.map((row) => [row.id, row.code]));
  const methodRef = new Map(componentMethods.map((row) => [row.id, row]));

  const operationRows = await db
    .select({
      id: itemMethodOperationTable.id,
      position: itemMethodOperationTable.position,
      name: itemMethodOperationTable.name,
      type: itemMethodOperationTable.type,
      processId: itemMethodOperationTable.processId,
      processName: processTable.name,
      workCenterId: itemMethodOperationTable.workCenterId,
      workCenterName: workCenterTable.name,
      workCenterText: itemMethodOperationTable.workCenterText,
      setupMinutes: itemMethodOperationTable.setupMinutes,
      runMinutes: itemMethodOperationTable.runMinutes,
      parallel: itemMethodOperationTable.parallel,
      instruction: itemMethodOperationTable.instruction,
      inspectionChecklistId: itemMethodOperationTable.inspectionChecklistId,
      inspectionChecklistName: inspectionChecklistTable.name,
      inspectionChecklistProjectId: inspectionChecklistTable.projectId,
      workInstructionId: workInstructionTable.id,
      workInstructionNumber: workInstructionTable.number,
      workInstructionName: workInstructionTable.name,
      workInstructionArchivedAt: workInstructionTable.archivedAt,
      workInstructionRequired: itemMethodOperationTable.workInstructionRequired,
      skillId: skillTable.id,
      skillName: skillTable.name,
    })
    .from(itemMethodOperationTable)
    .leftJoin(
      processTable,
      eq(processTable.id, itemMethodOperationTable.processId),
    )
    .leftJoin(
      workCenterTable,
      eq(workCenterTable.id, itemMethodOperationTable.workCenterId),
    )
    .leftJoin(
      inspectionChecklistTable,
      eq(
        inspectionChecklistTable.id,
        itemMethodOperationTable.inspectionChecklistId,
      ),
    )
    .leftJoin(
      workInstructionTable,
      eq(workInstructionTable.id, itemMethodOperationTable.workInstructionId),
    )
    .leftJoin(skillTable, eq(skillTable.id, itemMethodOperationTable.skillId))
    .where(eq(itemMethodOperationTable.methodId, methodId))
    .orderBy(
      asc(itemMethodOperationTable.position),
      asc(itemMethodOperationTable.id),
    );
  const operationIds = operationRows.map((row) => row.id);
  const [steps, tools, parameters] = operationIds.length
    ? await Promise.all([
        db
          .select()
          .from(itemOperationStepTable)
          .where(inArray(itemOperationStepTable.operationId, operationIds))
          .orderBy(
            asc(itemOperationStepTable.position),
            asc(itemOperationStepTable.id),
          ),
        db
          .select({
            id: itemOperationToolTable.id,
            operationId: itemOperationToolTable.operationId,
            quantity: itemOperationToolTable.quantity,
            note: itemOperationToolTable.note,
            position: itemOperationToolTable.position,
            toolItemId: itemTable.id,
            toolNumber: itemTable.number,
            toolRevision: itemTable.revision,
            toolName: itemTable.name,
          })
          .from(itemOperationToolTable)
          .innerJoin(
            itemTable,
            eq(itemTable.id, itemOperationToolTable.toolItemId),
          )
          .where(inArray(itemOperationToolTable.operationId, operationIds))
          .orderBy(
            asc(itemOperationToolTable.position),
            asc(itemOperationToolTable.id),
          ),
        db
          .select()
          .from(itemOperationParameterTable)
          .where(inArray(itemOperationParameterTable.operationId, operationIds))
          .orderBy(
            asc(itemOperationParameterTable.position),
            asc(itemOperationParameterTable.id),
          ),
      ])
    : [[], [], []];

  const verdict = lockVerdict({
    status: method.status,
    changeStage: change ? change.stage : null,
    revisionStatus: item.revisionStatus,
    releaseControl:
      method.changeId === null
        ? await readReleaseControl(db, method.workspaceId)
        : "off",
  });

  return {
    method: {
      id: method.id,
      itemId: method.itemId,
      version: method.version,
      status: method.status,
      note: method.note,
      activatedAt: method.activatedAt,
      activatedBy: method.activatedBy,
      archivedAt: method.archivedAt,
      createdAt: method.createdAt,
      updatedAt: method.updatedAt,
    },
    item: {
      id: item.id,
      number: item.number,
      revision: item.revision,
      name: item.name,
      kind: item.kind,
      supply: item.supply,
      revisionStatus: item.revisionStatus,
    },
    changeRequest:
      change && changeVisible(change.projectId, change.deletedAt, hidden)
        ? {
            id: change.id,
            number: change.number,
            stage: change.stage,
            taskId: change.taskId,
          }
        : null,
    lock: {
      editable: verdict.kind !== "locked",
      reason: verdict.kind === "locked" ? verdict.reason : null,
      needsAcknowledgement: verdict.kind === "warn",
    },
    lines: lineRows.map((row) => ({
      id: row.id,
      position: row.position,
      component: {
        id: row.componentItemId,
        number: row.componentNumber,
        revision: row.componentRevision,
        name: row.componentName,
        kind: row.componentKind,
        supply: row.componentSupply,
        unitId: row.componentUnitId,
        unitCode: unitCode.get(row.componentUnitId) ?? null,
        active: row.componentActive,
        revisionStatus: row.componentRevisionStatus,
        // Another revision took its place. A draft revision is not current
        // yet either, but it is the newer one.
        outdated:
          !row.componentIsCurrent && row.componentRevisionStatus !== "draft",
        picture: pictures.get(row.componentItemId) ?? null,
      },
      componentMethod: row.componentMethodId
        ? (methodRef.get(row.componentMethodId) ?? null)
        : null,
      quantity: decimalText(row.quantity),
      unitId: row.unitId,
      unitCode: row.unitCode ?? null,
      conversionFactor: nullableDecimal(row.conversionFactor, 12),
      scrapPercent: decimalText(row.scrapPercent, 3),
      lineType: row.lineType,
      operationId: row.operationId,
      note: row.note,
      consume: row.consume,
    })),
    operations: operationRows.map((row) => ({
      id: row.id,
      position: row.position,
      name: row.name,
      type: row.type,
      process:
        row.processId && row.processName
          ? { id: row.processId, name: row.processName }
          : null,
      workCenter:
        row.workCenterId && row.workCenterName
          ? { id: row.workCenterId, name: row.workCenterName }
          : null,
      workCenterText: row.workCenterText,
      setupMinutes: decimalText(row.setupMinutes, 3),
      runMinutes: decimalText(row.runMinutes, 4),
      parallel: row.parallel,
      instruction: row.instruction,
      inspectionChecklist:
        row.inspectionChecklistId && row.inspectionChecklistName
          ? {
              id: row.inspectionChecklistId,
              name:
                row.inspectionChecklistProjectId &&
                hidden.has(row.inspectionChecklistProjectId)
                  ? null
                  : row.inspectionChecklistName,
            }
          : null,
      workInstruction: row.workInstructionId
        ? {
            id: row.workInstructionId,
            number: row.workInstructionNumber ?? "",
            name: row.workInstructionName ?? "",
            archived: row.workInstructionArchivedAt !== null,
          }
        : null,
      workInstructionRequired: row.workInstructionRequired,
      skill: row.skillId
        ? { id: row.skillId, name: row.skillName ?? "" }
        : null,
      steps: steps
        .filter((step) => step.operationId === row.id)
        .map((step) => ({
          id: step.id,
          position: step.position,
          kind: step.kind,
          label: step.label,
          help: step.help,
          required: step.required,
          min: nullableDecimal(step.min),
          max: nullableDecimal(step.max),
          unit: step.unit,
          options: step.options,
        })),
      tools: tools
        .filter((tool) => tool.operationId === row.id)
        .map((tool) => ({
          id: tool.id,
          position: tool.position,
          quantity: decimalText(tool.quantity),
          note: tool.note,
          tool: {
            id: tool.toolItemId,
            number: tool.toolNumber,
            revision: tool.toolRevision,
            name: tool.toolName,
          },
        })),
      parameters: parameters
        .filter((parameter) => parameter.operationId === row.id)
        .map((parameter) => ({
          id: parameter.id,
          position: parameter.position,
          key: parameter.key,
          value: parameter.value,
          unit: parameter.unit,
        })),
    })),
  };
}

export type MethodDetail = Awaited<ReturnType<typeof getMethodDetail>>;

/** Pickers for the routing: names only, never rates. */
export async function methodOptions(
  workspaceId: string,
  options: { workCenters: boolean; hiddenProjectIds: readonly string[] },
) {
  const [workCenters, processes, checklists] = await Promise.all([
    options.workCenters
      ? db
          .select({ id: workCenterTable.id, name: workCenterTable.name })
          .from(workCenterTable)
          .where(
            and(
              eq(workCenterTable.workspaceId, workspaceId),
              eq(workCenterTable.active, true),
            ),
          )
          .orderBy(asc(workCenterTable.name))
          .limit(500)
      : Promise.resolve([]),
    options.workCenters
      ? db
          .select({
            id: processTable.id,
            name: processTable.name,
            type: processTable.type,
          })
          .from(processTable)
          .where(
            and(
              eq(processTable.workspaceId, workspaceId),
              eq(processTable.active, true),
            ),
          )
          .orderBy(asc(processTable.name))
          .limit(500)
      : Promise.resolve([]),
    db
      .select({
        id: inspectionChecklistTable.id,
        name: inspectionChecklistTable.name,
        projectId: inspectionChecklistTable.projectId,
      })
      .from(inspectionChecklistTable)
      .where(
        and(
          eq(inspectionChecklistTable.workspaceId, workspaceId),
          isNull(inspectionChecklistTable.archivedAt),
        ),
      )
      .orderBy(asc(inspectionChecklistTable.name))
      .limit(1000),
  ]);
  const hidden = new Set(options.hiddenProjectIds);
  return {
    workCenters,
    processes,
    inspectionChecklists: checklists
      .filter((row) => !hidden.has(row.projectId))
      .slice(0, 500)
      .map(({ id, name }) => ({ id, name })),
  };
}
