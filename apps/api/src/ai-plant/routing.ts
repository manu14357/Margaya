import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  itemMethodLineTable,
  itemMethodOperationTable,
  itemMethodTable,
  itemOperationParameterTable,
  itemOperationStepTable,
  itemOperationToolTable,
  itemTable,
  processTable,
  unitTable,
  workCenterTable,
} from "../database/schema";
import type { Evidence } from "./ask";
import { factLines } from "./ask";

// An item and its routing as evidence: what is done, with which tools,
// settings, checks and materials. No cost, rate or price is read.

const MAX_OPERATIONS = 40;

/** A number as people write it: "2.500000" is "2.5". */
const plain = (value: string | null) =>
  value === null ? null : String(Number(value));

export async function loadItem(workspaceId: string, itemId: string) {
  const [item] = await db
    .select({
      id: itemTable.id,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
      description: itemTable.description,
      kind: itemTable.kind,
    })
    .from(itemTable)
    .where(
      and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!item) throw new HTTPException(404, { message: "Item not found" });
  return item;
}

/** The item's active method, else its newest draft. */
async function currentMethod(itemId: string) {
  const [method] = await db
    .select({ id: itemMethodTable.id })
    .from(itemMethodTable)
    .where(eq(itemMethodTable.itemId, itemId))
    .orderBy(
      sql`case ${itemMethodTable.status} when 'active' then 0 when 'draft' then 1 else 2 end`,
      sql`${itemMethodTable.version} desc`,
    )
    .limit(1);
  return method;
}

/** Item facts, and one piece of evidence per operation of its routing. */
export async function itemEvidence(
  workspaceId: string,
  itemId: string,
  options: { routing: boolean; operation?: { id: string; methodId: string } },
): Promise<{
  item: Awaited<ReturnType<typeof loadItem>>;
  evidence: Evidence[];
  operations: number;
}> {
  const item = await loadItem(workspaceId, itemId);
  const about: Evidence = {
    id: `item:${item.number}`,
    text: factLines({
      Item: `${item.number}${item.revision ? ` rev ${item.revision}` : ""} ${item.name}`,
      Kind: item.kind,
      Description: item.description,
    }),
  };
  const methodId = !options.routing
    ? undefined
    : (options.operation?.methodId ?? (await currentMethod(item.id))?.id);
  if (!methodId) return { item, evidence: [about], operations: 0 };

  const operations = await db
    .select({
      id: itemMethodOperationTable.id,
      position: itemMethodOperationTable.position,
      name: itemMethodOperationTable.name,
      type: itemMethodOperationTable.type,
      process: processTable.name,
      workCenter: sql<
        string | null
      >`coalesce(${workCenterTable.name}, ${itemMethodOperationTable.workCenterText})`,
      setupMinutes: itemMethodOperationTable.setupMinutes,
      runMinutes: itemMethodOperationTable.runMinutes,
      instruction: itemMethodOperationTable.instruction,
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
    .where(
      and(
        eq(itemMethodOperationTable.methodId, methodId),
        options.operation
          ? eq(itemMethodOperationTable.id, options.operation.id)
          : undefined,
      ),
    )
    .orderBy(
      asc(itemMethodOperationTable.position),
      asc(itemMethodOperationTable.id),
    )
    .limit(MAX_OPERATIONS);
  const ids = operations.map(({ id }) => id);
  const [steps, tools, parameters, lines] =
    ids.length === 0
      ? [[], [], [], []]
      : await Promise.all([
          db
            .select()
            .from(itemOperationStepTable)
            .where(inArray(itemOperationStepTable.operationId, ids))
            .orderBy(asc(itemOperationStepTable.position)),
          db
            .select({
              operationId: itemOperationToolTable.operationId,
              number: itemTable.number,
              name: itemTable.name,
              quantity: itemOperationToolTable.quantity,
              note: itemOperationToolTable.note,
            })
            .from(itemOperationToolTable)
            .innerJoin(
              itemTable,
              eq(itemTable.id, itemOperationToolTable.toolItemId),
            )
            .where(inArray(itemOperationToolTable.operationId, ids))
            .orderBy(asc(itemOperationToolTable.position)),
          db
            .select()
            .from(itemOperationParameterTable)
            .where(inArray(itemOperationParameterTable.operationId, ids))
            .orderBy(asc(itemOperationParameterTable.position)),
          db
            .select({
              operationId: itemMethodLineTable.operationId,
              number: itemTable.number,
              name: itemTable.name,
              quantity: itemMethodLineTable.quantity,
              unit: unitTable.code,
              note: itemMethodLineTable.note,
            })
            .from(itemMethodLineTable)
            .innerJoin(
              itemTable,
              eq(itemTable.id, itemMethodLineTable.componentItemId),
            )
            .leftJoin(unitTable, eq(unitTable.id, itemMethodLineTable.unitId))
            .where(eq(itemMethodLineTable.methodId, methodId))
            .orderBy(asc(itemMethodLineTable.position))
            .limit(200),
        ]);

  const material = (operationId: string | null) =>
    lines
      .filter((row) => row.operationId === operationId)
      .map(
        (row) =>
          `- ${plain(row.quantity)} ${row.unit ?? ""} ${row.number} ${row.name}${row.note ? ` (${row.note})` : ""}`,
      )
      .join("\n");
  const evidence = operations.map((operation, index): Evidence => {
    const own = <T extends { operationId: string | null }>(
      rows: readonly T[],
    ) => rows.filter((row) => row.operationId === operation.id);
    return {
      id: `operation:${index + 1}`,
      text: factLines({
        Operation: operation.name,
        Type: operation.type,
        Process: operation.process,
        "Work center": operation.workCenter,
        "Setup minutes": plain(operation.setupMinutes),
        "Run minutes per piece": plain(operation.runMinutes),
        Instruction: operation.instruction,
        Settings: own(parameters)
          .map((row) => `${row.key} ${row.value} ${row.unit ?? ""}`.trim())
          .join("; "),
        Tools: own(tools)
          .map(
            (row) =>
              `${plain(row.quantity)} × ${row.number} ${row.name}${row.note ? ` (${row.note})` : ""}`,
          )
          .join("; "),
        "Checks on the floor": own(steps)
          .map(
            (row) =>
              `${row.label} [${row.kind}${row.min !== null ? ` from ${plain(row.min)}` : ""}${row.max !== null ? ` to ${plain(row.max)}` : ""}${row.unit ? ` ${row.unit}` : ""}${row.options.length ? `: ${row.options.join(", ")}` : ""}]${row.help ? ` ${row.help}` : ""}`,
          )
          .join("; "),
        Materials: material(operation.id),
      }),
    };
  });
  const loose = options.operation ? "" : material(null);
  return {
    item,
    operations: operations.length,
    evidence: [
      about,
      ...evidence,
      ...(loose ? [{ id: "materials", text: loose }] : []),
    ],
  };
}

/** The item and the method version an operation belongs to. */
export async function ownerOfOperation(
  workspaceId: string,
  operationId: string,
) {
  const [row] = await db
    .select({ itemId: itemMethodTable.itemId, methodId: itemMethodTable.id })
    .from(itemMethodOperationTable)
    .innerJoin(
      itemMethodTable,
      eq(itemMethodTable.id, itemMethodOperationTable.methodId),
    )
    .where(
      and(
        eq(itemMethodOperationTable.id, operationId),
        eq(itemMethodOperationTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: "Operation not found" });
  return row;
}
