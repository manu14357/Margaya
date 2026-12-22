import { compareDecimal } from "@margaya/apps";
import { and, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  assertCustomerParts,
  customerProblems,
  loadCustomer,
} from "../customer/service";
import {
  customerContactTable,
  salesOrderLineTable,
  salesOrderTable,
  serviceReturnLineTable,
  serviceReturnTable,
} from "../database/schema";
import {
  type Executor,
  loadStockItems,
  loadStockSites,
  stockItemLabel,
} from "../inventory/catalog";
import { diffFields } from "../record-event";
import { removeRecordData, takeNextNumber } from "../service/platform";
import { loadServiceSettings } from "../service/settings";
import { SERVICE_RETURN_RECORD_TYPE } from "../service/types";
import {
  assertPreflight,
  type PostingProblem,
  withSafePosting,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  announceReturn,
  bad,
  keepAcknowledged,
  moveReturn,
  onReturn,
  type ReturnCall,
  type ReturnLineRow,
  type ReturnRow,
  returnHistory,
  text,
} from "./core";
import { returnLimitProblems } from "./limits";
import { assertUnitsFree, prepareLines, type ReturnLineInput } from "./lines";
import { isOpenReturn } from "./status";
import { hasDocuments } from "./stock";
import { plainPercent } from "./types";

// The paper side of a return: writing it, authorizing it, closing it.

export type ReturnDetails = {
  contactId?: string | null;
  reference?: string | null;
  siteId?: string | null;
  orderId?: string | null;
  customerNotes?: string | null;
  internalNotes?: string | null;
  restockFeePercent?: string;
};

async function assertSite(
  executor: Executor,
  workspaceId: string,
  siteId: string | null | undefined,
) {
  if (!siteId) return null;
  const site = (await loadStockSites(executor, workspaceId, [siteId])).get(
    siteId,
  );
  if (!site || site.archived) throw bad("siteId: site not found");
  return site;
}

async function assertOrder(
  executor: Executor,
  row: Pick<ReturnRow, "workspaceId" | "customerId">,
  orderId: string | null | undefined,
) {
  if (!orderId) return null;
  const [order] = await executor
    .select({ id: salesOrderTable.id, number: salesOrderTable.number })
    .from(salesOrderTable)
    .where(
      and(
        eq(salesOrderTable.id, orderId),
        eq(salesOrderTable.workspaceId, row.workspaceId),
        eq(salesOrderTable.customerId, row.customerId),
      ),
    )
    .limit(1);
  if (!order) throw bad("orderId: not an order of this customer");
  return order;
}

export async function createReturn(
  call: { workspaceId: string; userId: string; customerId: string } & {
    lines?: readonly ReturnLineInput[];
    acknowledgedWarnings?: readonly string[];
  } & ReturnDetails,
): Promise<string> {
  const { workspaceId, userId, customerId } = call;
  const { result } = await withSafePosting(
    {
      workspaceId,
      userId,
      scope: "service.return_create",
      recordType: SERVICE_RETURN_RECORD_TYPE,
      recordId: "new",
      lock: async () => ({}),
    },
    async (_row, context) => {
      const { tx } = context;
      const customer = await loadCustomer(tx, workspaceId, customerId);
      const { acknowledged } = assertPreflight(
        customerProblems(customer, "draft"),
        call.acknowledgedWarnings,
      );
      await assertCustomerParts(tx, customer, { contactId: call.contactId });
      await assertSite(tx, workspaceId, call.siteId);
      await assertOrder(tx, { workspaceId, customerId }, call.orderId);
      const lines = await prepareLines(
        tx,
        { workspaceId, customerId },
        call.lines ?? [],
      );
      const number = await takeNextNumber(tx, {
        workspaceId,
        sequenceKey: SERVICE_RETURN_RECORD_TYPE,
        siteCode: null,
      });
      const [row] = await tx
        .insert(serviceReturnTable)
        .values({
          workspaceId,
          number,
          customerId,
          contactId: call.contactId ?? null,
          reference: text(call.reference),
          orderId: call.orderId ?? null,
          siteId: call.siteId ?? null,
          customerNotes: text(call.customerNotes),
          internalNotes: text(call.internalNotes),
          restockFeePercent:
            call.restockFeePercent ??
            (await loadServiceSettings(tx, workspaceId)).restockFeePercent,
          createdBy: userId,
        })
        .returning();
      if (!row) throw new Error("The return was not written");
      if (lines.length > 0) {
        await tx
          .insert(serviceReturnLineTable)
          .values(
            lines.map((line) => ({ ...line, workspaceId, returnId: row.id })),
          );
      }
      await returnHistory(tx, row, "created", userId, {
        number,
        customer: customer.name,
        lines: lines.length,
      });
      await keepAcknowledged(tx, row, userId, acknowledged);
      announceReturn(context, row);
      return row.id;
    },
  );
  return result;
}

const DETAIL_FIELDS = ["reference", "customerNotes", "internalNotes"] as const;
/** What makes two versions of a line different. */
const lineKey = (line: ReturnLineInput & { quantity?: string }) =>
  JSON.stringify([
    line.unitId ?? null,
    line.itemId ?? null,
    line.description ?? null,
    line.serialNumber ?? null,
    Number(line.quantity ?? "1"),
    line.reason ?? null,
  ]);

/** Changes what was sent; the lines and the order only on a draft. */
export function updateReturn(
  call: ReturnCall,
  patch: ReturnDetails & { lines?: readonly ReturnLineInput[] },
): Promise<void> {
  return onReturn(call, "update", async (row, lines, context) => {
    const { tx } = context;
    const { workspaceId, userId } = call;
    if (!isOpenReturn(row.status)) {
      throw new HTTPException(409, {
        message: `The return is ${row.status}, so it can't be changed.`,
      });
    }
    if (
      (patch.lines !== undefined || patch.orderId !== undefined) &&
      row.status !== "draft"
    ) {
      throw new HTTPException(409, {
        message:
          "The lines were authorized. Change the return back to a draft first.",
      });
    }
    const keep = <K extends keyof ReturnDetails>(field: K) =>
      patch[field] === undefined ? row[field] : (patch[field] ?? null);
    if (patch.contactId) {
      await assertCustomerParts(
        tx,
        await loadCustomer(tx, workspaceId, row.customerId),
        { contactId: patch.contactId },
      );
    }
    const site =
      patch.siteId && patch.siteId !== row.siteId
        ? await assertSite(tx, workspaceId, patch.siteId)
        : null;
    const order =
      patch.orderId && patch.orderId !== row.orderId
        ? await assertOrder(tx, row, patch.orderId)
        : null;
    const next = {
      reference: text(keep("reference")),
      customerNotes: text(keep("customerNotes")),
      internalNotes: text(keep("internalNotes")),
      contactId: keep("contactId"),
      siteId: keep("siteId"),
      orderId: keep("orderId"),
      restockFeePercent:
        patch.restockFeePercent === undefined ||
        compareDecimal(patch.restockFeePercent, row.restockFeePercent) === 0
          ? row.restockFeePercent
          : patch.restockFeePercent,
    };
    const nextLines = patch.lines
      ? await prepareLines(
          tx,
          { workspaceId, customerId: row.customerId, returnId: row.id },
          patch.lines,
        )
      : null;
    const linesChanged =
      nextLines !== null &&
      JSON.stringify(nextLines.map(lineKey)) !==
        JSON.stringify(lines.map(lineKey));
    const named = async (field: "contactId" | "siteId" | "orderId") => {
      const [before, after] = [row[field], next[field]];
      if (before === after) return {};
      const name = async (id: string | null) => {
        if (!id) return null;
        if (field === "orderId") {
          return (await assertOrder(tx, row, id))?.number ?? null;
        }
        if (field === "siteId") {
          return (
            (await loadStockSites(tx, workspaceId, [id])).get(id)?.name ?? null
          );
        }
        const [contact] = await tx
          .select({ name: customerContactTable.name })
          .from(customerContactTable)
          .where(eq(customerContactTable.id, id));
        return contact?.name ?? null;
      };
      return {
        [field.replace("Id", "")]: {
          from: await name(before),
          to: site?.name ?? order?.number ?? (await name(after)),
        },
      };
    };
    const changes = {
      ...diffFields(row, next, DETAIL_FIELDS),
      ...(await named("contactId")),
      ...(await named("siteId")),
      ...(await named("orderId")),
      ...(next.restockFeePercent === row.restockFeePercent
        ? {}
        : {
            restockFeePercent: {
              from: plainPercent(row.restockFeePercent),
              to: plainPercent(next.restockFeePercent),
            },
          }),
      ...(linesChanged
        ? { lines: { from: lines.length, to: nextLines.length } }
        : {}),
    };
    if (Object.keys(changes).length === 0) return;
    if (linesChanged) {
      await tx
        .delete(serviceReturnLineTable)
        .where(eq(serviceReturnLineTable.returnId, row.id));
      if (nextLines.length > 0) {
        await tx.insert(serviceReturnLineTable).values(
          nextLines.map((line) => ({
            ...line,
            workspaceId,
            returnId: row.id,
          })),
        );
      }
    }
    await tx
      .update(serviceReturnTable)
      .set({ ...next, updatedBy: userId, updatedAt: new Date() })
      .where(eq(serviceReturnTable.id, row.id));
    await returnHistory(tx, row, "updated", userId, changes);
    announceReturn(context, row);
  });
}

/** No more than the order shipped, less what other returns of it ask for. */
async function overShippedProblems(
  executor: Executor,
  row: ReturnRow,
  lines: readonly ReturnLineRow[],
): Promise<PostingProblem[]> {
  const itemIds = [...new Set(lines.flatMap((line) => line.itemId ?? []))];
  if (!row.orderId || itemIds.length === 0) return [];
  // Two returns of one order take turns.
  await executor
    .select({ id: salesOrderTable.id })
    .from(salesOrderTable)
    .where(eq(salesOrderTable.id, row.orderId))
    .for("update");
  const shipped = await executor
    .select({
      itemId: salesOrderLineTable.itemId,
      quantity: sql<string>`sum(${salesOrderLineTable.shippedQuantity})`,
    })
    .from(salesOrderLineTable)
    .where(
      and(
        eq(salesOrderLineTable.orderId, row.orderId),
        inArray(salesOrderLineTable.itemId, itemIds),
      ),
    )
    .groupBy(salesOrderLineTable.itemId);
  const asked = await executor
    .select({
      itemId: serviceReturnLineTable.itemId,
      mine: sql<string>`coalesce(sum(${serviceReturnLineTable.quantity}) filter (where ${serviceReturnTable.id} = ${row.id}), 0)`,
      all: sql<string>`sum(${serviceReturnLineTable.quantity})`,
    })
    .from(serviceReturnLineTable)
    .innerJoin(
      serviceReturnTable,
      eq(serviceReturnTable.id, serviceReturnLineTable.returnId),
    )
    .where(
      and(
        eq(serviceReturnTable.orderId, row.orderId),
        inArray(serviceReturnLineTable.itemId, itemIds),
        // A draft asks for nothing yet, apart from this one.
        sql`(${serviceReturnTable.id} = ${row.id} or ${serviceReturnTable.status} in ('authorized', 'received', 'closed'))`,
      ),
    )
    .groupBy(serviceReturnLineTable.itemId);
  const items = await loadStockItems(executor, row.workspaceId, itemIds);
  return asked.flatMap(({ itemId, mine, all }) => {
    const sent =
      shipped.find((entry) => entry.itemId === itemId)?.quantity ?? "0";
    if (compareDecimal(all, sent) <= 0) return [];
    const item = items.get(itemId ?? "");
    const label = item ? stockItemLabel(item) : "";
    const plain = (value: string) => String(Number(value));
    const values = { item: label, shipped: plain(sent), asked: plain(all) };
    return [
      {
        code: "return_over_shipped",
        severity: "block" as const,
        message: `${label}: the order shipped ${values.shipped}, and its returns would come to ${values.asked}.`,
        values: { ...values, mine: plain(mine) },
        target: { type: "item", id: itemId ?? "" },
      },
    ];
  });
}

export function authorizeReturn(
  call: ReturnCall & {
    acknowledgedWarnings?: readonly string[];
    /** May accept going past a return limit (service_return:delete). */
    mayOverride?: boolean;
  },
): Promise<void> {
  return onReturn(call, "authorize", async (row, lines, context) => {
    const { tx } = context;
    if (row.status === "draft" && lines.length === 0) {
      throw new HTTPException(422, {
        message: "Add what comes back first.",
      });
    }
    const customer = await loadCustomer(tx, call.workspaceId, row.customerId);
    const { acknowledged } = assertPreflight(
      row.status === "draft"
        ? [
            ...customerProblems(customer, "commit"),
            ...(await overShippedProblems(tx, row, lines)),
            ...(await returnLimitProblems(tx, row, lines, {
              today: await workspaceToday(call.workspaceId, tx),
              mayOverride: call.mayOverride === true,
            })),
          ]
        : [],
      call.acknowledgedWarnings,
    );
    await assertUnitsFree(
      tx,
      row.id,
      lines.flatMap((line) => line.unitId ?? []),
    );
    await moveReturn(context, {
      row,
      action: "authorize",
      userId: call.userId,
      values: { authorizedBy: call.userId, authorizedAt: new Date() },
    });
    await keepAcknowledged(tx, row, call.userId, acknowledged);
  });
}

/** Back to a draft, while nothing came in. */
export function reviseReturn(call: ReturnCall): Promise<void> {
  return onReturn(call, "revise", async (row, _lines, context) => {
    await moveReturn(context, {
      row,
      action: "revise",
      userId: call.userId,
      values: { authorizedBy: null, authorizedAt: null },
    });
  });
}

export function cancelReturn(call: ReturnCall, reason: string): Promise<void> {
  const why = text(reason);
  if (!why) throw bad("reason: say why the return is cancelled");
  return onReturn(call, "cancel", async (row, _lines, context) => {
    await moveReturn(context, {
      row,
      action: "cancel",
      userId: call.userId,
      values: { cancelReason: why },
      reason: why,
    });
  });
}

export function reopenReturn(call: ReturnCall): Promise<void> {
  return onReturn(call, "reopen", async (row, lines, context) => {
    await assertUnitsFree(
      context.tx,
      row.id,
      lines.flatMap((line) => line.unitId ?? []),
    );
    await moveReturn(context, {
      row,
      action: "reopen",
      userId: call.userId,
      values: { closedBy: null, closedAt: null },
    });
  });
}

/** Deletes a draft with its files and history; others are cancelled. */
export function deleteReturn(call: ReturnCall): Promise<void> {
  return onReturn(call, "delete", async (row, _lines, context) => {
    const { tx } = context;
    if (row.status !== "draft" || (await hasDocuments(tx, row.id))) {
      throw new HTTPException(409, {
        message:
          "Only a draft nothing was ever received on can be deleted. Cancel the return instead.",
      });
    }
    await tx
      .delete(serviceReturnTable)
      .where(eq(serviceReturnTable.id, row.id));
    await removeRecordData(tx, {
      workspaceId: call.workspaceId,
      recordType: SERVICE_RETURN_RECORD_TYPE,
      recordId: row.id,
    });
    await returnHistory(tx, row, "deleted", call.userId, {
      number: row.number,
    });
    announceReturn(context, row);
  });
}
