import { and, eq, inArray, sql } from "drizzle-orm";
import {
  itemConfigurationTable,
  itemConfigurationUseTable,
  salesOrderLineTable,
  salesOrderWorkTable,
  workOrderTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import type { PartLine } from "./engine";

// Order lines sold with chosen options: what planning reads of them. Parts
// and quantities only; the prices of a configuration stay out.

const round6 = (value: number) => Math.round(value * 1e6) / 1e6;

/**
 * The parts the chosen options of each line take, by line id. Lines of the
 * same configuration get the same list, so the plan makes them together.
 */
export async function chosenPartsOf(
  executor: Executor,
  lineIds: readonly string[],
  isPlanned: (itemId: string) => boolean,
): Promise<Map<string, readonly PartLine[]>> {
  if (lineIds.length === 0) return new Map();
  const uses = await executor
    .select({
      lineId: itemConfigurationUseTable.recordId,
      configurationId: itemConfigurationUseTable.configurationId,
    })
    .from(itemConfigurationUseTable)
    .where(
      and(
        eq(itemConfigurationUseTable.recordType, "sales_order_line"),
        inArray(itemConfigurationUseTable.recordId, [...lineIds]),
      ),
    );
  if (uses.length === 0) return new Map();
  const configurations = await executor
    .select({
      id: itemConfigurationTable.id,
      materials: itemConfigurationTable.materials,
    })
    .from(itemConfigurationTable)
    .where(
      inArray(itemConfigurationTable.id, [
        ...new Set(uses.map((use) => use.configurationId)),
      ]),
    );
  const partsById = new Map(
    configurations.map((row) => [
      row.id,
      row.materials
        .filter((material) => isPlanned(material.itemId))
        .map((material) => ({
          componentId: material.itemId,
          quantityPer: round6(Number(material.quantityPer)),
          scrapPercent: Number(material.scrapPercent),
        })),
    ]),
  );
  return new Map(
    uses.flatMap((use) => {
      const parts = partsById.get(use.configurationId);
      return parts ? [[use.lineId, parts] as const] : [];
    }),
  );
}

/**
 * How many pieces work orders make, or made, for each line and that it has
 * not shipped yet. A finished order counts with what it really made.
 */
export async function inWorkOf(
  executor: Executor,
  lineIds: readonly string[],
): Promise<Map<string, number>> {
  if (lineIds.length === 0) return new Map();
  const rows = await executor
    .select({
      lineId: salesOrderWorkTable.lineId,
      shipped: salesOrderLineTable.shippedQuantity,
      quantity: sql<string>`sum(case
        when ${workOrderTable.status} in ('completed', 'closed')
          then least(${salesOrderWorkTable.quantity}, ${workOrderTable.completedQuantity})
        else ${salesOrderWorkTable.quantity}
      end)`,
    })
    .from(salesOrderWorkTable)
    .innerJoin(
      salesOrderLineTable,
      eq(salesOrderLineTable.id, salesOrderWorkTable.lineId),
    )
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, salesOrderWorkTable.workOrderId),
    )
    .where(
      and(
        inArray(salesOrderWorkTable.lineId, [...lineIds]),
        sql`${workOrderTable.status} not in ('draft', 'cancelled')`,
      ),
    )
    .groupBy(salesOrderWorkTable.lineId, salesOrderLineTable.shippedQuantity);
  return new Map(
    rows.map((row) => [
      row.lineId,
      Math.max(0, round6(Number(row.quantity) - Number(row.shipped))),
    ]),
  );
}
