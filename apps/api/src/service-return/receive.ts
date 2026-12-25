import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { customerProblems, loadCustomer } from "../customer/service";
import db from "../database";
import { serviceReturnTable, serviceUnitTable } from "../database/schema";
import {
  type Executor,
  loadStockItems,
  type StockItem,
  stockItemLabel,
} from "../inventory/catalog";
import { isInventoryAppOn } from "../inventory/platform";
import {
  postSourceDocument,
  registerDocumentSource,
  type SourceDocumentLine,
} from "../inventory-document/post-source";
import { findLotsByNumber, type LotQuantity } from "../lot/service";
import { SERVICE_EVENTS, SERVICE_RETURN_RECORD_TYPE } from "../service/types";
import { setUnitStatus } from "../service-unit/units";
import {
  assertTransition,
  type PostingContext,
  type PostingProblem,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  bad,
  lineOf,
  loadReturnLines,
  lockReturn,
  onReturn,
  type ReturnCall,
  type ReturnLineRow,
  type ReturnRow,
  returnHistory,
  saveLine,
  saveStatus,
  tellReturn,
  text,
} from "./core";
import { checkedQuantity } from "./lines";
import { makeRepairJob, type RepairProject } from "./repair";
import { returnMachine } from "./status";
import { RETURN_LINE_TARGET, type ReceiveTo } from "./types";

// What the customer sent arrives. The return keeps no receipt of its own: it
// posts an inventory receipt in one transaction with its own counters, so two
// people receiving at once take turns. Goods wait on hold until somebody
// decides; goods for repair stay the customer's and never enter stock.

export type ReceiveLine = {
  lineId: string;
  quantity: string;
  to: ReceiveTo;
  binId?: string | null;
  lots?: readonly LotQuantity[];
};

/** The serial number of a line, when its item is tracked by one. */
async function serialLots(
  executor: Executor,
  line: ReturnLineRow,
): Promise<LotQuantity[]> {
  const [unit] = line.unitId
    ? await executor
        .select({ serialNumber: serviceUnitTable.serialNumber })
        .from(serviceUnitTable)
        .where(eq(serviceUnitTable.id, line.unitId))
    : [];
  const number = unit?.serialNumber ?? line.serialNumber;
  return number ? [{ number, quantity: "1" }] : [];
}

/**
 * Batch and serial numbers that were never here. A receipt of new goods
 * makes a lot for each; goods coming back should have one, so a number that
 * makes a new one is asked about (a typo, or goods sold before lots).
 */
async function unknownLots(
  tx: PostingContext["tx"],
  item: StockItem,
  lots: readonly LotQuantity[],
  target: PostingProblem["target"],
): Promise<PostingProblem[]> {
  const numbers = lots.flatMap((lot) =>
    lot.lotId ? [] : lot.number?.trim() || [],
  );
  const known = await findLotsByNumber(tx, item.id, numbers);
  return numbers
    .filter((number) => !known.has(number.toLowerCase()))
    .map((number) => ({
      code: "return_lot_unknown",
      severity: "warn" as const,
      message: `${stockItemLabel(item)} never had the number ${number} here. Check it on the goods; going on makes it a new one.`,
      values: { item: stockItemLabel(item), lot: number },
      target,
    }));
}

export async function receiveReturn(
  call: ReturnCall & {
    siteId?: string | null;
    postingDate?: string;
    notes?: string | null;
    lines: readonly ReceiveLine[];
    /** Where repair jobs go; needed for a line that goes to repair. */
    repair: RepairProject | null;
    acknowledgedWarnings?: string[];
  },
): Promise<void> {
  const { workspaceId, userId } = call;
  const stockOn = await isInventoryAppOn(workspaceId);
  if (
    new Set(call.lines.map((line) => line.lineId)).size !== call.lines.length
  ) {
    throw bad("lines: each line once");
  }
  await onReturn(call, "receive", async (row, lines, context) => {
    const { tx } = context;
    assertTransition(returnMachine, row.status, "receive");
    const customer = await loadCustomer(tx, workspaceId, row.customerId);
    const items = await loadStockItems(
      tx,
      workspaceId,
      lines.flatMap((line) => line.itemId ?? []),
    );
    const siteId = call.siteId === undefined ? row.siteId : call.siteId;
    // Goods may always come back; a new job is what a customer on hold warns
    // about.
    const problems: PostingProblem[] = call.lines.some(
      (line) => line.to === "repair",
    )
      ? customerProblems(customer, "draft")
      : [];
    const posted: SourceDocumentLine[] = [];
    const arrived: { line: ReturnLineRow; quantity: string; to: ReceiveTo }[] =
      [];
    for (const [index, entry] of call.lines.entries()) {
      const line = lineOf(lines, entry.lineId);
      const item = line.itemId ? items.get(line.itemId) : undefined;
      const label = item ? stockItemLabel(item) : line.description;
      const quantity = checkedQuantity(
        entry.quantity,
        `lines.${index}.quantity`,
        item && { code: item.unitCode, decimals: item.unitDecimals },
      );
      const target = { type: RETURN_LINE_TARGET, id: line.id };
      if (line.disposition) {
        problems.push({
          code: "return_line_decided",
          severity: "block",
          message: `${label}: this line was decided already. Take the decision back to receive more on it.`,
          values: { line: label },
          target,
        });
      }
      const total = addDecimal(line.receivedQuantity, quantity);
      if (compareDecimal(total, line.quantity) > 0) {
        const plain = (value: string) => String(Number(value));
        problems.push({
          code: "return_over_authorized",
          severity: "block",
          message: `${label}: ${plain(line.quantity)} were authorized, and this would make ${plain(total)}.`,
          values: {
            line: label,
            authorized: plain(line.quantity),
            received: plain(total),
          },
          target,
        });
      }
      const stocked = item !== undefined && item.tracking !== "none";
      const intoStock = entry.to === "hold" && stocked;
      const lots =
        entry.lots && entry.lots.length > 0
          ? entry.lots
          : intoStock && item.tracking === "serial"
            ? await serialLots(tx, line)
            : [];
      if (intoStock && !line.unitId) {
        problems.push(...(await unknownLots(tx, item, lots, target)));
      }
      posted.push({
        // Without its item the line is on the paper only: the goods stay the
        // customer's.
        itemId: entry.to === "hold" ? line.itemId : null,
        description: [line.description, line.serialNumber]
          .filter(Boolean)
          .join(" · "),
        quantity,
        binId: entry.binId ?? null,
        sourceLineId: line.id,
        note: line.reason,
        ...(intoStock && lots.length > 0 ? { lots } : {}),
      });
      arrived.push({ line, quantity, to: entry.to });
    }
    const postStock = stockOn && posted.some((line) => line.itemId !== null);
    if (postStock && !siteId) {
      throw bad("siteId: say which site the goods come in at");
    }
    const receipt = await postSourceDocument(context, {
      workspaceId,
      userId,
      kind: "receipt",
      siteId,
      postingDate: call.postingDate ?? (await workspaceToday(workspaceId, tx)),
      source: { type: SERVICE_RETURN_RECORD_TYPE, id: row.id },
      partnerName: customer.name,
      reference: row.number,
      notes: text(call.notes),
      lines: posted,
      postStock,
      problems,
      acknowledgedWarnings: call.acknowledgedWarnings,
    });

    for (const { line, quantity, to } of arrived) {
      if (line.unitId) {
        await setUnitStatus(context, {
          workspaceId,
          userId,
          unitId: line.unitId,
          status: "at_depot",
          reason: row.number,
        });
      }
      const job =
        to === "repair"
          ? await makeRepairJob(context, { ...call, row, line })
          : null;
      await saveLine(tx, line.id, {
        receivedQuantity: addDecimal(line.receivedQuantity, quantity),
        ...(job ? { disposition: "repair" as const, jobId: job.id } : {}),
      });
      if (job) {
        await returnHistory(tx, row, "line_decided", userId, {
          line: line.description,
          disposition: "repair",
          job: job.number,
        });
      }
    }
    await returnHistory(tx, row, "goods_received", userId, {
      receipt: receipt.number,
      lines: arrived.length,
    });
    const next = await saveStatus(context, {
      row,
      to: "received",
      userId,
      values: {
        siteId: row.siteId ?? siteId,
        receivedBy: row.receivedBy ?? userId,
        receivedAt: row.receivedAt ?? new Date(),
      },
    });
    await tellReturn(context, SERVICE_EVENTS.returnReceived, next, userId);
  });
}

/** Goods of the return were taken out of, or put back into, stock by a void. */
async function takeBack(
  context: PostingContext,
  row: ReturnRow,
  input: Parameters<
    Parameters<typeof registerDocumentSource>[1]["onReversed"]
  >[1],
) {
  const { tx } = context;
  const { workspaceId, userId, kind } = input;
  if (row.status !== "received") {
    throw new HTTPException(409, {
      message: `Return ${row.number} is ${row.status}. Open it again first.`,
    });
  }
  const lines = await loadReturnLines(tx, row.id);
  const back = new Map<string, string>();
  for (const entry of input.lines) {
    back.set(
      entry.sourceLineId,
      addDecimal(back.get(entry.sourceLineId) ?? "0", entry.quantity),
    );
  }
  let waiting = true;
  for (const line of lines) {
    const quantity = back.get(line.id);
    let received = line.receivedQuantity;
    if (quantity !== undefined && kind === "receipt") {
      if (line.disposition) {
        throw new HTTPException(409, {
          message: `${line.description} was decided already. Take that back on return ${row.number} first.`,
        });
      }
      received = addDecimal(line.receivedQuantity, `-${quantity}`);
      if (compareDecimal(received, "0") < 0) {
        throw new Error(`Return line ${line.id} would be received below zero`);
      }
      await saveLine(tx, line.id, { receivedQuantity: received });
    } else if (quantity !== undefined && line.disposition !== "repair") {
      // The goods are on hold again, so the decision is open again. A repair
      // that was sent back is only here again.
      await saveLine(tx, line.id, { disposition: null, dispositionNote: null });
    }
    const here = compareDecimal(received, "0") > 0;
    if (here) waiting = false;
    if (quantity !== undefined && line.unitId) {
      await setUnitStatus(context, {
        workspaceId,
        userId,
        unitId: line.unitId,
        status: here ? "at_depot" : "in_service",
        reason: row.number,
      });
    }
  }
  await returnHistory(
    tx,
    row,
    kind === "receipt" ? "receipt_taken_back" : "goods_on_hold_again",
    userId,
    { lines: back.size },
  );
  await saveStatus(context, {
    row,
    to: waiting ? "authorized" : row.status,
    userId,
    ...(waiting ? { values: { receivedBy: null, receivedAt: null } } : {}),
  });
}

registerDocumentSource(SERVICE_RETURN_RECORD_TYPE, {
  read: { service_return: ["read"] },
  // A void or a correction of one of the return's documents. Runs before the
  // stock moves back; the return is locked here, so this and a decision take
  // turns.
  async onReversed(context, input) {
    const row = await lockReturn(context.tx, input.workspaceId, input.sourceId);
    if (row) await takeBack(context, row, input);
  },
  async label(workspaceId, sourceIds) {
    if (sourceIds.length === 0) return new Map();
    const rows = await db
      .select({ id: serviceReturnTable.id, number: serviceReturnTable.number })
      .from(serviceReturnTable)
      .where(
        and(
          eq(serviceReturnTable.workspaceId, workspaceId),
          inArray(serviceReturnTable.id, sourceIds),
        ),
      );
    return new Map(
      rows.map(({ id, number }) => [id, { number, projectId: null }]),
    );
  },
});
