import { desc, eq } from "drizzle-orm";
import {
  type WorkOrderRecordStatus,
  workOrderRecordTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import type { WorkOrderRow } from "../work-order/service";
import { buildFacts, type RecordFacts, sameFacts } from "./facts";

/**
 * The newest version of an order's production record, and whether the order
 * still is as it says. Null: no record was saved yet.
 */
export async function recordState(
  executor: Executor,
  order: WorkOrderRow,
): Promise<{
  id: string;
  version: number;
  status: WorkOrderRecordStatus;
  current: boolean;
} | null> {
  const [latest] = await executor
    .select({
      id: workOrderRecordTable.id,
      version: workOrderRecordTable.version,
      status: workOrderRecordTable.status,
      snapshot: workOrderRecordTable.snapshot,
    })
    .from(workOrderRecordTable)
    .where(eq(workOrderRecordTable.workOrderId, order.id))
    .orderBy(desc(workOrderRecordTable.version))
    .limit(1);
  if (!latest) return null;
  const { snapshot, ...record } = latest;
  return {
    ...record,
    current: sameFacts(
      snapshot as unknown as RecordFacts,
      await buildFacts(executor, order),
    ),
  };
}
