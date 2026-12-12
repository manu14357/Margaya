import {
  compareDecimal,
  fitsQuantityColumn,
  isDecimalString,
  roundDecimal,
} from "@margaya/apps";
import { and, eq, inArray, ne } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  serviceReturnLineTable,
  serviceReturnTable,
  serviceUnitTable,
} from "../database/schema";
import { type Executor, loadStockItems } from "../inventory/catalog";
import { assertQuantityFitsUnit } from "../unit/service";
import { bad, text } from "./core";

// What a typed return line becomes before it is saved.

export type ReturnLineInput = {
  unitId?: string | null;
  itemId?: string | null;
  description?: string | null;
  serialNumber?: string | null;
  quantity?: string;
  reason?: string | null;
};

type PreparedLine = Pick<
  typeof serviceReturnLineTable.$inferInsert,
  | "unitId"
  | "itemId"
  | "description"
  | "serialNumber"
  | "quantity"
  | "reason"
  | "position"
>;

export function checkedQuantity(
  value: string,
  field: string,
  unit?: Parameters<typeof assertQuantityFitsUnit>[1],
): string {
  if (
    !isDecimalString(value) ||
    !fitsQuantityColumn(value) ||
    compareDecimal(value, "0") <= 0
  ) {
    throw bad(`${field}: a number above zero`);
  }
  if (unit) assertQuantityFitsUnit(value, unit);
  return roundDecimal(value);
}

/**
 * Checks the lines and fills what was left out. Ids of another workspace or
 * customer are refused (400), and a unit that is on an open return already
 * (409).
 */
export async function prepareLines(
  executor: Executor,
  row: { workspaceId: string; customerId: string; returnId?: string },
  inputs: readonly ReturnLineInput[],
): Promise<PreparedLine[]> {
  const unitIds = inputs.flatMap((line) => line.unitId ?? []);
  if (new Set(unitIds).size !== unitIds.length) {
    throw bad("lines: a unit can be on one line only");
  }
  const units = new Map(
    (unitIds.length === 0
      ? []
      : await executor
          .select()
          .from(serviceUnitTable)
          .where(
            and(
              eq(serviceUnitTable.workspaceId, row.workspaceId),
              inArray(serviceUnitTable.id, unitIds),
            ),
          )
    ).map((unit) => [unit.id, unit]),
  );
  const items = await loadStockItems(
    executor,
    row.workspaceId,
    inputs.flatMap((line) =>
      line.unitId
        ? (units.get(line.unitId)?.itemId ?? [])
        : (line.itemId ?? []),
    ),
  );
  const lines = inputs.map((line, position): PreparedLine => {
    const field = `lines.${position}`;
    const reason = text(line.reason);
    if (line.unitId) {
      const unit = units.get(line.unitId);
      if (!unit || unit.customerId !== row.customerId) {
        throw bad(`${field}.unitId: not a unit of this customer`);
      }
      if (unit.status === "retired") {
        throw bad(`${field}.unitId: this unit is retired`);
      }
      return {
        unitId: unit.id,
        itemId: unit.itemId,
        description: text(line.description) ?? unit.name,
        serialNumber: unit.serialNumber,
        quantity: "1",
        reason,
        position,
      };
    }
    const item = line.itemId ? items.get(line.itemId) : undefined;
    if (line.itemId && !item) throw bad(`${field}.itemId: item not found`);
    const serialNumber = text(line.serialNumber);
    const description = text(line.description) ?? item?.name ?? serialNumber;
    if (!description) throw bad(`${field}.description: say what it is`);
    const quantity = checkedQuantity(
      line.quantity ?? "1",
      `${field}.quantity`,
      item && { code: item.unitCode, decimals: item.unitDecimals },
    );
    if (serialNumber && compareDecimal(quantity, "1") !== 0) {
      throw bad(`${field}.quantity: one piece has this serial number`);
    }
    return {
      unitId: null,
      itemId: item?.id ?? null,
      description,
      serialNumber,
      quantity,
      reason,
      position,
    };
  });
  await assertUnitsFree(executor, row.returnId, unitIds);
  return lines;
}

/** A unit can come back on one open return at a time. */
export async function assertUnitsFree(
  executor: Executor,
  returnId: string | undefined,
  unitIds: readonly string[],
) {
  if (unitIds.length === 0) return;
  const [taken] = await executor
    .select({
      number: serviceReturnTable.number,
      description: serviceReturnLineTable.description,
    })
    .from(serviceReturnLineTable)
    .innerJoin(
      serviceReturnTable,
      eq(serviceReturnTable.id, serviceReturnLineTable.returnId),
    )
    .where(
      and(
        inArray(serviceReturnLineTable.unitId, [...unitIds]),
        inArray(serviceReturnTable.status, ["draft", "authorized", "received"]),
        returnId ? ne(serviceReturnTable.id, returnId) : undefined,
      ),
    )
    .limit(1);
  if (taken) {
    throw new HTTPException(409, {
      message: `${taken.description} is on return ${taken.number} already`,
    });
  }
}
