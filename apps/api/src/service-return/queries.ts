import { compareDecimal, roundDecimal } from "@margaya/apps";
import { and, desc, eq, inArray, isNull, type SQL, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  customerContactTable,
  customerTable,
  projectTable,
  type ServiceReturnStatus,
  salesInvoiceTable,
  salesOrderTable,
  serviceJobTable,
  serviceReturnLineTable,
  serviceReturnTable,
  taskTable,
  userTable,
} from "../database/schema";
import { loadStockItems, loadStockSites } from "../inventory/catalog";
import { isInventoryAppOn } from "../inventory/platform";
import { decodeCursor, encodeCursor } from "../inventory-stock/cursor";
import { notHiddenProject } from "../project/visibility";
import { isSalesAppOn } from "../sales/platform";
import { escapeLikePattern } from "../search/like-pattern";
import { loadUnitSummaries, type UnitReader } from "../service-unit/queries";
import { loadReturnLines } from "./core";
import { lineActions, returnActions } from "./status";
import { heldQuantity, heldStock, loadDocuments } from "./stock";
import { GOODS_TO, plainPercent, RETURN_NOT_FOUND } from "./types";

// Reading returns: the list and one return.

export type ReturnFilters = {
  q?: string;
  customerId?: string;
  status?: ServiceReturnStatus | "open";
};

const lineCount = (where?: SQL) =>
  sql<number>`(
  select count(*) from ${serviceReturnLineTable}
  where ${serviceReturnLineTable.returnId} = ${serviceReturnTable.id}
  ${where ? sql`and ${where}` : sql``}
)`.mapWith(Number);

const selectReturns = () =>
  db
    .select({
      row: serviceReturnTable,
      createdKey: sql<string>`${serviceReturnTable.createdAt}::text`,
      customerNumber: customerTable.number,
      customerName: customerTable.name,
      lineCount: lineCount(),
      waitingForDecision: lineCount(
        sql`${serviceReturnLineTable.receivedQuantity} > 0 and ${serviceReturnLineTable.disposition} is null`,
      ),
      firstLine: sql<string | null>`(
        select ${serviceReturnLineTable.description} from ${serviceReturnLineTable}
        where ${serviceReturnLineTable.returnId} = ${serviceReturnTable.id}
        order by ${serviceReturnLineTable.position} limit 1
      )`,
    })
    .from(serviceReturnTable)
    .innerJoin(
      customerTable,
      eq(customerTable.id, serviceReturnTable.customerId),
    )
    .$dynamic();

const summaryOf = (
  found: Awaited<ReturnType<typeof selectReturns>>[number],
) => ({
  id: found.row.id,
  number: found.row.number,
  status: found.row.status,
  customer: {
    id: found.row.customerId,
    number: found.customerNumber,
    name: found.customerName,
  },
  reference: found.row.reference,
  lineCount: found.lineCount,
  firstLine: found.firstLine,
  waitingForDecision: found.waitingForDecision,
  createdAt: found.row.createdAt,
  authorizedAt: found.row.authorizedAt,
  receivedAt: found.row.receivedAt,
  closedAt: found.row.closedAt,
});

function textMatch(text: string | undefined): SQL | undefined {
  const q = text?.trim();
  if (!q) return undefined;
  const pattern = `%${escapeLikePattern(q)}%`;
  return sql`(
    ${serviceReturnTable.number} ilike ${pattern}
    or ${serviceReturnTable.reference} ilike ${pattern}
    or ${customerTable.name} ilike ${pattern}
    or exists (
      select 1 from ${serviceReturnLineTable}
      where ${serviceReturnLineTable.returnId} = ${serviceReturnTable.id}
        and (${serviceReturnLineTable.description} ilike ${pattern}
          or ${serviceReturnLineTable.serialNumber} ilike ${pattern})
    )
  )`;
}

const conditionsOf = (workspaceId: string, filters: ReturnFilters) => [
  eq(serviceReturnTable.workspaceId, workspaceId),
  filters.customerId
    ? eq(serviceReturnTable.customerId, filters.customerId)
    : undefined,
  filters.status === "open"
    ? inArray(serviceReturnTable.status, ["draft", "authorized", "received"])
    : filters.status
      ? eq(serviceReturnTable.status, filters.status)
      : undefined,
  textMatch(filters.q),
];

const NEWEST_FIRST = [
  desc(serviceReturnTable.createdAt),
  desc(serviceReturnTable.id),
];

export async function listReturns(
  workspaceId: string,
  input: ReturnFilters & { cursor?: string; limit: number },
) {
  const after = input.cursor ? decodeCursor(input.cursor, 2) : null;
  const rows = await selectReturns()
    .where(
      and(
        ...conditionsOf(workspaceId, input),
        after
          ? sql`(${serviceReturnTable.createdAt}, ${serviceReturnTable.id}) < (${after[0]}::timestamptz, ${after[1]})`
          : undefined,
      ),
    )
    .orderBy(...NEWEST_FIRST)
    .limit(input.limit + 1);
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  return {
    returns: page.map(summaryOf),
    nextCursor:
      rows.length > input.limit && last
        ? encodeCursor([last.createdKey, last.row.id])
        : null,
  };
}

export async function hasReturns(workspaceId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: serviceReturnTable.id })
    .from(serviceReturnTable)
    .where(eq(serviceReturnTable.workspaceId, workspaceId))
    .limit(1);
  return row !== undefined;
}

export async function returnsToExport(
  workspaceId: string,
  filters: ReturnFilters,
  limit: number,
) {
  const rows = await selectReturns()
    .where(and(...conditionsOf(workspaceId, filters)))
    .orderBy(...NEWEST_FIRST)
    .limit(limit);
  return rows.map(summaryOf);
}

/** The repair jobs the reader may see, by id. */
async function visibleJobs(reader: UnitReader, jobIds: string[]) {
  if (jobIds.length === 0 || !reader.can({ service_job: ["read"] })) {
    return new Map();
  }
  const rows = await db
    .select({
      id: serviceJobTable.id,
      number: serviceJobTable.number,
      status: serviceJobTable.status,
    })
    .from(serviceJobTable)
    .innerJoin(taskTable, eq(taskTable.id, serviceJobTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        inArray(serviceJobTable.id, jobIds),
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
        notHiddenProject(taskTable.projectId, reader.hiddenProjectIds),
      ),
    );
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * The credit notes and replacement orders the lines made, each for callers
 * who may read it, and which of the two the caller may make now.
 */
async function salesDocuments(
  reader: UnitReader,
  lines: readonly {
    disposition: string | null;
    creditInvoiceId: string | null;
    replacementOrderId: string | null;
  }[],
) {
  const { can } = reader;
  const invoiceIds = lines.flatMap((line) => line.creditInvoiceId ?? []);
  const orderIds = lines.flatMap((line) => line.replacementOrderId ?? []);
  const salesOn = await isSalesAppOn(reader.workspaceId);
  const [invoices, orders] = await Promise.all([
    invoiceIds.length > 0 && can({ sales_invoice: ["read"] })
      ? db
          .select({
            id: salesInvoiceTable.id,
            number: salesInvoiceTable.number,
            status: salesInvoiceTable.status,
          })
          .from(salesInvoiceTable)
          .where(inArray(salesInvoiceTable.id, invoiceIds))
      : [],
    orderIds.length > 0 && can({ sales_order: ["read"] })
      ? db
          .select({
            id: salesOrderTable.id,
            number: salesOrderTable.number,
            status: salesOrderTable.status,
          })
          .from(salesOrderTable)
          .where(inArray(salesOrderTable.id, orderIds))
      : [],
  ]);
  const waiting = (
    disposition: string,
    made: "creditInvoiceId" | "replacementOrderId",
  ) => lines.some((line) => line.disposition === disposition && !line[made]);
  return {
    invoices: new Map(invoices.map((row) => [row.id, row])),
    orders: new Map(orders.map((row) => [row.id, row])),
    actions: (status: string) => {
      const out: ("credit_note" | "replacement_order")[] = [];
      if (!salesOn || (status !== "received" && status !== "closed")) {
        return out;
      }
      if (!can({ service_return: ["update"] })) return out;
      if (
        waiting("credit", "creditInvoiceId") &&
        can({ sales_invoice: ["create"], sales_price: ["read"] })
      ) {
        out.push("credit_note");
      }
      if (
        waiting("replace", "replacementOrderId") &&
        can({ sales_order: ["create"] })
      ) {
        out.push("replacement_order");
      }
      return out;
    },
  };
}

export async function returnDetail(reader: UnitReader, returnId: string) {
  const { workspaceId, can } = reader;
  const [found] = await selectReturns()
    .where(
      and(
        eq(serviceReturnTable.workspaceId, workspaceId),
        eq(serviceReturnTable.id, returnId),
      ),
    )
    .limit(1);
  if (!found) throw new HTTPException(404, { message: RETURN_NOT_FOUND });
  const { row } = found;
  const inventoryOn = await isInventoryAppOn(workspaceId);
  // With Inventory on, sending back and deciding move stock, and scrapping
  // adjusts it: offer only what the stock rights let the caller finish.
  const moves = !inventoryOn || can({ stock: ["move"] });
  const scraps = !inventoryOn || can({ stock: ["adjust"] });
  const decides = moves || scraps || can({ service_job: ["create"] });
  const lines = await loadReturnLines(db, returnId);
  const peopleIds = [
    row.createdBy,
    row.authorizedBy,
    row.receivedBy,
    row.closedBy,
  ].filter((id) => id !== null);
  const [items, units, jobs, held, documents, sites, contacts, orders, people] =
    await Promise.all([
      loadStockItems(
        db,
        workspaceId,
        lines.flatMap((line) => line.itemId ?? []),
      ),
      can({ service_unit: ["read"] })
        ? loadUnitSummaries(
            db,
            workspaceId,
            lines.flatMap((line) => line.unitId ?? []),
          )
        : new Map<string, never>(),
      visibleJobs(
        reader,
        lines.flatMap((line) => line.jobId ?? []),
      ),
      inventoryOn ? heldStock(db, returnId) : new Map<string, never>(),
      can({ stock: ["read"] }) ? loadDocuments(db, returnId) : [],
      loadStockSites(db, workspaceId, row.siteId ? [row.siteId] : []),
      row.contactId
        ? db
            .select({
              id: customerContactTable.id,
              name: customerContactTable.name,
            })
            .from(customerContactTable)
            .where(eq(customerContactTable.id, row.contactId))
        : [],
      row.orderId && can({ sales_order: ["read"] })
        ? db
            .select({ id: salesOrderTable.id, number: salesOrderTable.number })
            .from(salesOrderTable)
            .where(eq(salesOrderTable.id, row.orderId))
        : [],
      peopleIds.length > 0
        ? db
            .select({ id: userTable.id, name: userTable.name })
            .from(userTable)
            .where(inArray(userTable.id, peopleIds))
        : [],
    ]);
  const person = (id: string | null) =>
    people.find((entry) => entry.id === id) ?? null;
  const zero = (value: string) => compareDecimal(value, "0") <= 0;
  const sales = await salesDocuments(reader, lines);
  const site = row.siteId ? sites.get(row.siteId) : undefined;
  return {
    ...summaryOf(found),
    contact: contacts[0] ?? null,
    order: orders[0] ?? null,
    site: site ? { id: site.id, code: site.code, name: site.name } : null,
    customerNotes: row.customerNotes,
    internalNotes: row.internalNotes,
    cancelReason: row.cancelReason,
    restockFeePercent: plainPercent(row.restockFeePercent),
    inventoryOn,
    createdBy: person(row.createdBy),
    authorizedBy: person(row.authorizedBy),
    receivedBy: person(row.receivedBy),
    closedBy: person(row.closedBy),
    lines: lines.map((line) => {
      const item = line.itemId ? items.get(line.itemId) : undefined;
      const unit = line.unitId ? units.get(line.unitId) : undefined;
      const onHold = heldQuantity(held.get(line.id));
      return {
        id: line.id,
        description: line.description,
        serialNumber: line.serialNumber,
        quantity: roundDecimal(line.quantity),
        receivedQuantity: roundDecimal(line.receivedQuantity),
        reason: line.reason,
        item: item
          ? {
              id: item.id,
              number: item.number,
              revision: item.revision,
              name: item.name,
              unit: item.unitCode,
              decimals: item.unitDecimals,
              tracking: item.tracking,
            }
          : null,
        unit: unit
          ? {
              id: unit.id,
              name: unit.name,
              serialNumber: unit.serialNumber,
              status: unit.status,
              labourWarrantyEnds: unit.labourWarrantyEnds,
              partsWarrantyEnds: unit.partsWarrantyEnds,
              warranty: unit.warranty,
            }
          : null,
        disposition: line.disposition,
        dispositionNote: line.dispositionNote,
        job: (line.jobId && jobs.get(line.jobId)) || null,
        creditNote:
          (line.creditInvoiceId && sales.invoices.get(line.creditInvoiceId)) ||
          null,
        replacementOrder:
          (line.replacementOrderId &&
            sales.orders.get(line.replacementOrderId)) ||
          null,
        onHold,
        allowedActions: lineActions(
          {
            received: !zero(line.receivedQuantity),
            disposition: line.disposition,
            here: !zero(onHold) || unit?.status === "at_depot",
          },
          row.status,
          can,
        ).filter((action) =>
          action === "send_back" ? moves : action === "decide" ? decides : true,
        ),
        goodsChoices: zero(onHold)
          ? []
          : GOODS_TO.filter((goods) => goods !== "scrap" || scraps),
      };
    }),
    salesActions: sales.actions(row.status),
    documents: documents.map(({ status, ...document }) => ({
      ...document,
      voided: status === "voided",
    })),
    allowedActions: returnActions(
      {
        status: row.status,
        waiting: lines.some(
          (line) =>
            !line.disposition &&
            compareDecimal(line.receivedQuantity, line.quantity) < 0,
        ),
        settled:
          lines.every(
            (line) => line.disposition || zero(line.receivedQuantity),
          ) && held.size === 0,
      },
      can,
    ),
  };
}
export type ReturnDetail = Awaited<ReturnType<typeof returnDetail>>;
