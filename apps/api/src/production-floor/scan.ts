import { and, eq, inArray, or, sql } from "drizzle-orm";
import db from "../database";
import {
  lotTable,
  projectTable,
  taskTable,
  workOrderOperationTable,
  workOrderTable,
  workOrderUnitTable,
} from "../database/schema";
import { normalizeScanCode, workspacePathOf } from "../scan/resolve";
import { type FloorReader, visibleOrder } from "./cards";

// What a code scanned on the floor opens: the label of a unit, an operation
// or a work order, or their printed number. Reading only.

const MAX_MATCHES = 20;

export type FloorMatch =
  | { type: "unit"; id: string; label: string; detail: string }
  | { type: "operation"; id: string; label: string; detail: string };

type Wanted = { lot?: string; operation?: string; order?: string };

/** The record a label's link names; null for another page. */
export function floorLink(path: string): Wanted | null {
  const [page = ""] = path.split("?");
  const id = (pattern: RegExp) => pattern.exec(page)?.[1];
  const lot = id(/^(?:production\/floor\/units|lots\/lot)\/([^/]+)$/);
  if (lot) return { lot };
  const operation = id(/^production\/floor\/operations\/([^/]+)$/);
  if (operation) return { operation };
  const order = id(/^production\/orders\/([^/]+)$/);
  return order ? { order } : null;
}

async function unitsBy(reader: FloorReader, code: string, id?: string) {
  const rows = await db
    .select({
      id: lotTable.id,
      label: lotTable.number,
      detail: workOrderTable.number,
    })
    .from(workOrderUnitTable)
    .innerJoin(lotTable, eq(lotTable.id, workOrderUnitTable.lotId))
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderUnitTable.workOrderId),
    )
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        visibleOrder(reader),
        id
          ? eq(lotTable.id, id)
          : sql`lower(${lotTable.number}) = lower(${code})`,
      ),
    )
    .limit(MAX_MATCHES);
  return rows.map((row) => ({ type: "unit" as const, ...row }));
}

async function operationsBy(reader: FloorReader, code: string, by: Wanted) {
  const rows = await db
    .select({
      id: workOrderOperationTable.id,
      label: workOrderOperationTable.name,
      detail: workOrderTable.number,
    })
    .from(workOrderOperationTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        visibleOrder(reader),
        by.operation
          ? eq(workOrderOperationTable.id, by.operation)
          : and(
              by.order
                ? eq(workOrderTable.id, by.order)
                : or(
                    sql`lower(${workOrderTable.number}) = lower(${code})`,
                    sql`lower(${workOrderTable.reference}) = lower(${code})`,
                  ),
              // An order opens where its work is now.
              inArray(workOrderOperationTable.status, [
                "ready",
                "in_progress",
                "paused",
                "waiting",
              ]),
            ),
      ),
    )
    .orderBy(workOrderTable.number, workOrderOperationTable.position)
    .limit(MAX_MATCHES);
  return rows.map((row) => ({ type: "operation" as const, ...row }));
}

export async function scanOnFloor(
  reader: FloorReader,
  input: { code: string; allowedOrigins: readonly string[] },
): Promise<FloorMatch[]> {
  const code = normalizeScanCode(input.code);
  if (!code) return [];
  const path = workspacePathOf(code, reader.workspaceId, input.allowedOrigins);
  const link = path === null ? null : floorLink(path);
  if (path !== null && !link) return [];
  if (link?.lot) return unitsBy(reader, code, link.lot);
  if (link) return operationsBy(reader, code, link);
  const [units, operations] = await Promise.all([
    unitsBy(reader, code),
    operationsBy(reader, code, {}),
  ]);
  return [...units, ...operations];
}
