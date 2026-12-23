import { and, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getAppRecordType } from "../app-record/registry";
import db from "../database";
import {
  gaugeTable,
  itemTable,
  registerItemTable,
  siteTable,
  toolTable,
  unitTable,
  workCenterTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { registerLabelSource } from "./label-data";

// Labels of plant records: a work order's traveler label, an operation's,
// and the asset, gauge and tool labels that go on the thing itself. Each
// carries a link to the record's page in its QR code, which the scan
// lookup opens. Display text only: never a cost or a price.

const text = (value: string | null | undefined) => value ?? "";

/** A stored quantity without the zeros after its point ("25.000" is "25"). */
export function plainQuantity(value: string): string {
  return value.includes(".") ? value.replace(/\.?0+$/, "") : value;
}

/** The web address of a page below /dashboard/workspace/{workspaceId}/. */
export function pageLink(workspaceId: string, path: string): string {
  const origin = (
    process.env.MARGAYA_CLIENT_URL || "http://localhost:5173"
  ).replace(/\/+$/, "");
  return `${origin}/dashboard/workspace/${workspaceId}/${path}`;
}

/** The page of an app record, as its app names it. */
async function recordPath(
  type: string,
  workspaceId: string,
  recordId: string,
  fallback: string,
) {
  const definition = getAppRecordType(type);
  const summary = definition
    ? (await definition.load(workspaceId, [recordId])).get(recordId)
    : undefined;
  return summary?.path ?? fallback;
}

const orderSite = alias(siteTable, "label_order_site");

registerLabelSource("work_order", {
  recordType: "work_order",
  load: async (workspaceId, recordId) => {
    const [row] = await db
      .select({
        number: workOrderTable.number,
        quantity: workOrderTable.quantity,
        dueDate: workOrderTable.dueDate,
        customer: workOrderTable.customerName,
        itemNumber: itemTable.number,
        itemName: itemTable.name,
        unit: unitTable.code,
        site: orderSite.code,
      })
      .from(workOrderTable)
      .innerJoin(itemTable, eq(itemTable.id, workOrderTable.itemId))
      .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
      .leftJoin(orderSite, eq(orderSite.id, workOrderTable.siteId))
      .where(
        and(
          eq(workOrderTable.id, recordId),
          eq(workOrderTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!row) return null;
    return {
      label: row.number,
      fields: {
        number: row.number,
        item_number: row.itemNumber,
        item_name: row.itemName,
        quantity: plainQuantity(row.quantity),
        unit: row.unit,
        due_date: text(row.dueDate),
        customer: text(row.customer),
        site: text(row.site),
        link: pageLink(workspaceId, `production/orders/${recordId}`),
      },
    };
  },
});

registerLabelSource("operation", {
  recordType: "work_order_operation",
  load: async (workspaceId, recordId) => {
    const [row] = await db
      .select({
        name: workOrderOperationTable.name,
        position: workOrderOperationTable.position,
        quantity: workOrderOperationTable.targetQuantity,
        workCenter: workCenterTable.name,
        workCenterText: workOrderOperationTable.workCenterText,
        orderNumber: workOrderTable.number,
        itemNumber: itemTable.number,
        itemName: itemTable.name,
        unit: unitTable.code,
      })
      .from(workOrderOperationTable)
      .innerJoin(
        workOrderTable,
        eq(workOrderTable.id, workOrderOperationTable.workOrderId),
      )
      .innerJoin(itemTable, eq(itemTable.id, workOrderTable.itemId))
      .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
      .leftJoin(
        workCenterTable,
        eq(workCenterTable.id, workOrderOperationTable.workCenterId),
      )
      .where(
        and(
          eq(workOrderOperationTable.id, recordId),
          eq(workOrderOperationTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!row) return null;
    // Counted from 1, as the traveler counts them.
    const number = `${row.orderNumber} · ${row.position + 1}`;
    return {
      label: `${row.orderNumber} ${row.name}`,
      fields: {
        number,
        operation: row.name,
        work_center: text(row.workCenter ?? row.workCenterText),
        order_number: row.orderNumber,
        item_number: row.itemNumber,
        item_name: row.itemName,
        quantity: plainQuantity(row.quantity),
        unit: row.unit,
        link: pageLink(workspaceId, `production/floor/operations/${recordId}`),
      },
    };
  },
});

const assetParent = alias(registerItemTable, "label_asset_parent");

registerLabelSource("asset", {
  // The register is no app: reading it needs asset:read.
  recordType: null,
  permission: { asset: ["read"] },
  load: async (workspaceId, recordId) => {
    const [row] = await db
      .select({
        code: registerItemTable.code,
        name: registerItemTable.name,
        location: assetParent.name,
      })
      .from(registerItemTable)
      .leftJoin(assetParent, eq(assetParent.id, registerItemTable.parentId))
      .where(
        and(
          eq(registerItemTable.id, recordId),
          eq(registerItemTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!row) return null;
    return {
      label: row.code,
      fields: {
        code: row.code,
        name: row.name,
        location: text(row.location),
        link: pageLink(workspaceId, `assets/${recordId}`),
      },
    };
  },
});

registerLabelSource("gauge", {
  recordType: "gauge",
  load: async (workspaceId, recordId) => {
    const [row] = await db
      .select({
        number: gaugeTable.number,
        nextDue: gaugeTable.nextCalibrationDue,
        code: registerItemTable.code,
        name: registerItemTable.name,
      })
      .from(gaugeTable)
      .innerJoin(
        registerItemTable,
        eq(registerItemTable.id, gaugeTable.registerItemId),
      )
      .where(
        and(
          eq(gaugeTable.registerItemId, recordId),
          eq(gaugeTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!row) return null;
    return {
      label: row.number,
      fields: {
        number: row.number,
        code: row.code,
        name: row.name,
        next_due: row.nextDue ? row.nextDue.toISOString().slice(0, 10) : "",
        link: pageLink(
          workspaceId,
          await recordPath(
            "gauge",
            workspaceId,
            recordId,
            `assets/${recordId}`,
          ),
        ),
      },
    };
  },
});

const toolSite = alias(siteTable, "label_tool_site");

registerLabelSource("tool", {
  recordType: "tool",
  load: async (workspaceId, recordId) => {
    const [row] = await db
      .select({
        number: toolTable.number,
        name: toolTable.name,
        serial: toolTable.serialNumber,
        location: toolTable.location,
        site: toolSite.code,
      })
      .from(toolTable)
      .leftJoin(toolSite, eq(toolSite.id, toolTable.siteId))
      .where(
        and(eq(toolTable.id, recordId), eq(toolTable.workspaceId, workspaceId)),
      )
      .limit(1);
    if (!row) return null;
    return {
      label: row.number,
      fields: {
        number: row.number,
        name: row.name,
        serial: text(row.serial),
        location: text(row.location),
        site: text(row.site),
        link: pageLink(
          workspaceId,
          await recordPath("tool", workspaceId, recordId, "maintenance"),
        ),
      },
    };
  },
});
