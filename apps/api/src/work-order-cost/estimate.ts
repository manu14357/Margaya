import { addDecimal, multiplyDecimal } from "@margaya/apps";
import { and, eq, inArray, ne } from "drizzle-orm";
import {
  itemCostTable,
  workOrderEstimateTable,
  workOrderMaterialTable,
  workOrderOperationTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import type { Transaction } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import type { WorkOrderRow } from "../work-order/service";
import { AMOUNT_SCALE, quantityAmount, timeAmount } from "./amounts";
import { NO_RATES, orderCurrency, rateReader, timePricing } from "./rates";

/** Item costs in the order's currency; items left out can't be priced. */
export async function itemCostsIn(
  executor: Executor,
  workspaceId: string,
  itemIds: readonly string[],
  currency: string,
): Promise<Map<string, string>> {
  if (itemIds.length === 0) return new Map();
  const rows = await executor
    .select({ itemId: itemCostTable.itemId, unitCost: itemCostTable.unitCost })
    .from(itemCostTable)
    .where(
      and(
        eq(itemCostTable.workspaceId, workspaceId),
        inArray(itemCostTable.itemId, [...new Set(itemIds)]),
        eq(itemCostTable.currency, currency),
      ),
    );
  return new Map(rows.map((row) => [row.itemId, row.unitCost]));
}

/**
 * Writes what the order should cost, from its own operations and material at
 * today's rates and item costs. The same rules as the actual cost: people set
 * up and run, machines only run, overhead once per hour of work.
 */
export async function writeEstimate(
  tx: Transaction,
  order: WorkOrderRow,
): Promise<void> {
  const currency = await orderCurrency(tx, order);
  const pricing = await timePricing(tx, order.workspaceId, currency);
  const rates = rateReader(tx, order.workspaceId, currency);
  const today = await workspaceToday(order.workspaceId, tx);
  const operations = await tx
    .select()
    .from(workOrderOperationTable)
    .where(
      and(
        eq(workOrderOperationTable.workOrderId, order.id),
        ne(workOrderOperationTable.status, "cancelled"),
      ),
    )
    .orderBy(workOrderOperationTable.position, workOrderOperationTable.id);
  const materials = await tx
    .select()
    .from(workOrderMaterialTable)
    .where(eq(workOrderMaterialTable.workOrderId, order.id))
    .orderBy(workOrderMaterialTable.position, workOrderMaterialTable.id);
  const costs = await itemCostsIn(
    tx,
    order.workspaceId,
    materials.map((line) => line.itemId),
    currency,
  );

  const totals = { labour: "0", machine: "0", overhead: "0", material: "0" };
  const add = (kind: keyof typeof totals, amount: string | null) => {
    if (amount === null) return;
    totals[kind] = addDecimal(totals[kind], amount, AMOUNT_SCALE);
  };
  let incomplete = false;

  const plannedOperations = [];
  for (const operation of operations) {
    const runMinutes = multiplyDecimal(
      operation.runMinutes,
      operation.targetQuantity,
      4,
    );
    const runSeconds = Number(multiplyDecimal(runMinutes, "60", 0));
    const setupSeconds = Number(
      multiplyDecimal(operation.setupMinutes, "60", 0),
    );
    const workSeconds = runSeconds + setupSeconds;
    const rate = pricing === "on" ? await rates(today, operation) : NO_RATES;
    // Overhead alone prices no work: the hours themselves are missing.
    if (workSeconds > 0 && rate.labour === null && rate.machine === null) {
      incomplete = true;
    }
    const price = (seconds: number, hourly: string | null) =>
      hourly === null ? null : timeAmount(seconds, hourly);
    const planned = {
      operationId: operation.id,
      setupMinutes: operation.setupMinutes,
      runMinutes,
      labour: price(workSeconds, rate.labour),
      machine: price(runSeconds, rate.machine),
      overhead: price(workSeconds, rate.overhead),
    };
    add("labour", planned.labour);
    add("machine", planned.machine);
    add("overhead", planned.overhead);
    plannedOperations.push(planned);
  }
  const plannedMaterials = materials.map((line) => {
    const unitCost = costs.get(line.itemId) ?? null;
    const amount =
      unitCost === null
        ? null
        : quantityAmount(line.requiredQuantity, unitCost);
    if (amount === null) incomplete = true;
    add("material", amount);
    return {
      materialId: line.id,
      quantity: line.requiredQuantity,
      unitCost,
      amount,
    };
  });

  const values = {
    workspaceId: order.workspaceId,
    currency,
    quantity: order.quantity,
    ...totals,
    incomplete,
    detail: { operations: plannedOperations, materials: plannedMaterials },
    createdAt: new Date(),
  };
  await tx
    .insert(workOrderEstimateTable)
    .values({ workOrderId: order.id, ...values })
    .onConflictDoUpdate({
      target: workOrderEstimateTable.workOrderId,
      set: values,
    });
}
