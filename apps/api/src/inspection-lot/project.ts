import { eq, notInArray, or, type SQL, sql } from "drizzle-orm";
import db from "../database";
import { inspectionLotTable } from "../database/schema";

// A lot belongs to a project when what it inspects does: the work order it
// checks, or the purchase order its receipt came from. Every read that leaves
// out projects the caller can't see goes through here.

/**
 * The lot's project. The outer columns are written with their table's name,
 * since a query of one table leaves it out and the names inside would win.
 */
export const lotProject = sql<string | null>`coalesce(
  (select t.project_id from work_order wo join task t on t.id = wo.task_id
    where wo.id = "inspection_lot"."work_order_id"),
  (select po.project_id from inventory_document d
    join purchase_order po on po.id = d.source_id
    where d.id = "inspection_lot"."document_id"
      and d.source_type = 'purchase_order'))`;

/** Leaves out lots of these projects; undefined when none is hidden. */
export function lotInView(hidden: readonly string[]): SQL | undefined {
  return hidden.length > 0
    ? or(sql`${lotProject} is null`, notInArray(lotProject, [...hidden]))
    : undefined;
}

export async function lotProjectId(lotId: string): Promise<string | null> {
  const [row] = await db
    .select({ projectId: lotProject })
    .from(inspectionLotTable)
    .where(eq(inspectionLotTable.id, lotId))
    .limit(1);
  return row?.projectId ?? null;
}
