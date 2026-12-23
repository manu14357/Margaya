import { compareDecimal } from "@margaya/apps";
import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { loadCustomer } from "../customer/service";
import {
  type ServiceDisposition,
  type ServiceUnitStatus,
  serviceJobTable,
  serviceUnitTable,
} from "../database/schema";
import { loadBins, loadStockItems } from "../inventory/catalog";
import { isInventoryAppOn } from "../inventory/platform";
import { postSourceDocument } from "../inventory-document/post-source";
import { SERVICE_RETURN_RECORD_TYPE } from "../service/types";
import { isOpenJob } from "../service-job/status";
import { setUnitStatus } from "../service-unit/units";
import type { PostingContext } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  announceReturn,
  bad,
  lineOf,
  moveReturn,
  onReturn,
  type ReturnCall,
  type ReturnLineRow,
  type ReturnRow,
  returnHistory,
  saveLine,
  text,
} from "./core";
import { standingDocument } from "./documents";
import { makeRepairJob, type RepairProject } from "./repair";
import { type HeldPart, heldQuantity, heldStock, movedBy } from "./stock";
import type { GoodsTo } from "./types";

// What happens with each line that came in. A decision that moves goods
// posts a stock document for the line; voiding that document opens the
// decision again.

type Posting = {
  postingDate?: string;
  acknowledgedWarnings?: string[];
};

type LineCall = ReturnCall & { lineId: string };

function assertDeciding(row: ReturnRow) {
  if (row.status !== "received") {
    throw new HTTPException(409, {
      message: `The return is ${row.status}, so this isn't possible now.`,
    });
  }
}

/** Moves everything the line has on hold; one document per site. */
async function moveHeld(
  context: PostingContext,
  input: Posting & {
    row: ReturnRow;
    line: ReturnLineRow;
    userId: string;
    held: readonly HeldPart[];
    goods: GoodsTo;
    binId?: string | null;
    reasonId?: string | null;
    note?: string | null;
    carrier?: string | null;
    trackingNumber?: string | null;
  },
): Promise<string[]> {
  const { tx } = context;
  const { row, line, held, goods, userId } = input;
  const { workspaceId } = row;
  const customer = await loadCustomer(tx, workspaceId, row.customerId);
  const bins = await loadBins(
    tx,
    workspaceId,
    held.map((part) => part.binId),
  );
  const bySite = new Map<string, HeldPart[]>();
  for (const part of held) {
    const siteId = bins.get(part.binId)?.siteId;
    if (!siteId) continue;
    bySite.set(siteId, [...(bySite.get(siteId) ?? []), part]);
  }
  const numbers: string[] = [];
  for (const [siteId, parts] of bySite) {
    const document = await postSourceDocument(context, {
      workspaceId,
      userId,
      kind:
        goods === "stock"
          ? "transfer"
          : goods === "scrap"
            ? "adjustment"
            : "shipment",
      siteId,
      postingDate: input.postingDate ?? (await workspaceToday(workspaceId, tx)),
      source: { type: SERVICE_RETURN_RECORD_TYPE, id: row.id },
      partnerName: goods === "customer" ? customer.name : null,
      reference: row.number,
      notes: text(input.note),
      carrier: text(input.carrier),
      trackingNumber: text(input.trackingNumber),
      lines: parts.map((part) => ({
        itemId: line.itemId,
        description: line.description,
        quantity: part.quantity,
        binId: part.binId,
        ...(goods === "stock" ? { toBinId: input.binId ?? null } : {}),
        sourceLineId: line.id,
        // An adjustment says why: the reason picked, else the return itself.
        note: text(input.note) ?? line.reason ?? row.number,
        ...(goods === "scrap"
          ? { direction: "out" as const, reasonId: input.reasonId ?? null }
          : {}),
        lots: part.lots,
      })),
      postStock: true,
      acknowledgedWarnings: input.acknowledgedWarnings,
    });
    numbers.push(document.number);
  }
  return numbers;
}

/** Goods that never were in stock, such as a repair given up, go into it. */
async function addToStock(
  context: PostingContext,
  input: Posting & {
    row: ReturnRow;
    line: ReturnLineRow;
    userId: string;
    binId?: string | null;
    note?: string | null;
  },
): Promise<string[]> {
  const { tx } = context;
  const { row, line, userId } = input;
  const { workspaceId } = row;
  const siteId = input.binId
    ? (await loadBins(tx, workspaceId, [input.binId])).get(input.binId)?.siteId
    : row.siteId;
  if (!siteId) throw bad("binId: say where it goes");
  const [unit] = line.unitId
    ? await tx
        .select({ lotId: serviceUnitTable.lotId })
        .from(serviceUnitTable)
        .where(eq(serviceUnitTable.id, line.unitId))
    : [];
  const document = await postSourceDocument(context, {
    workspaceId,
    userId,
    kind: "adjustment",
    siteId,
    postingDate: input.postingDate ?? (await workspaceToday(workspaceId, tx)),
    source: { type: SERVICE_RETURN_RECORD_TYPE, id: row.id },
    reference: row.number,
    lines: [
      {
        itemId: line.itemId,
        description: line.description,
        quantity: line.receivedQuantity,
        binId: input.binId ?? null,
        sourceLineId: line.id,
        direction: "in",
        note: text(input.note) ?? line.reason ?? row.number,
        ...(unit?.lotId
          ? { lots: [{ lotId: unit.lotId, quantity: line.receivedQuantity }] }
          : {}),
      },
    ],
    postStock: true,
    acknowledgedWarnings: input.acknowledgedWarnings,
  });
  return [document.number];
}

const GOODS_OF: Partial<Record<ServiceDisposition, GoodsTo>> = {
  restock: "stock",
  scrap: "scrap",
};
const UNIT_AFTER: Record<GoodsTo, ServiceUnitStatus> = {
  stock: "returned",
  scrap: "retired",
  customer: "in_service",
};

export async function decideLine(
  call: LineCall &
    Posting & {
      disposition: ServiceDisposition;
      note?: string | null;
      goods?: GoodsTo;
      binId?: string | null;
      reasonId?: string | null;
      /** For disposition repair. */
      repair: RepairProject | null;
    },
): Promise<void> {
  const { workspaceId, userId, disposition } = call;
  const stockOn = await isInventoryAppOn(workspaceId);
  await onReturn(call, "decide", async (row, lines, context) => {
    const { tx } = context;
    assertDeciding(row);
    const line = lineOf(lines, call.lineId);
    if (line.disposition) {
      throw new HTTPException(409, {
        message: `${line.description} was decided already`,
      });
    }
    if (compareDecimal(line.receivedQuantity, "0") <= 0) {
      throw new HTTPException(409, {
        message: `${line.description} has not come in yet`,
      });
    }
    const held = stockOn
      ? ((await heldStock(tx, row.id)).get(line.id) ?? [])
      : [];
    const goods =
      disposition === "repair"
        ? undefined
        : (GOODS_OF[disposition] ??
          call.goods ??
          (disposition === "no_action" ? "customer" : undefined));
    if (held.length > 0 && !goods && disposition !== "repair") {
      throw bad(
        "goods: say where the goods go: back to stock, to scrap or to the customer",
      );
    }
    const item = line.itemId
      ? (await loadStockItems(tx, workspaceId, [line.itemId])).get(line.itemId)
      : undefined;
    const stocked = stockOn && item !== undefined && item.tracking !== "none";
    const documents = !goods
      ? []
      : held.length > 0
        ? await moveHeld(context, { ...call, row, line, held, goods })
        : goods === "stock" && stocked
          ? await addToStock(context, { ...call, row, line })
          : [];
    const job =
      disposition === "repair"
        ? await makeRepairJob(context, { ...call, row, line })
        : null;
    const note = text(call.note);
    await saveLine(tx, line.id, {
      disposition,
      dispositionNote: note,
      jobId: job?.id ?? null,
    });
    if (line.unitId && disposition !== "repair") {
      await setUnitStatus(context, {
        workspaceId,
        userId,
        unitId: line.unitId,
        // Replaced or credited, and nobody said where it went: it is not at
        // the customer any more.
        status: goods ? UNIT_AFTER[goods] : "returned",
        reason: row.number,
      });
    }
    await returnHistory(tx, row, "line_decided", userId, {
      line: line.description,
      disposition,
      ...(goods && !GOODS_OF[disposition] ? { goods } : {}),
      ...(note ? { note } : {}),
      ...(job ? { job: job.number } : {}),
      ...(documents.length > 0 ? { documents: documents.join(", ") } : {}),
    });
    announceReturn(context, row);
  });
}

/** A repaired unit goes back to the customer, out of stock when it was in. */
export async function sendLineBack(
  call: LineCall &
    Posting & { carrier?: string | null; trackingNumber?: string | null },
): Promise<void> {
  const { workspaceId, userId } = call;
  const stockOn = await isInventoryAppOn(workspaceId);
  await onReturn(call, "send_back", async (row, lines, context) => {
    const { tx } = context;
    assertDeciding(row);
    const line = lineOf(lines, call.lineId);
    const held = stockOn
      ? ((await heldStock(tx, row.id)).get(line.id) ?? [])
      : [];
    const [unit] = line.unitId
      ? await tx
          .select({ status: serviceUnitTable.status })
          .from(serviceUnitTable)
          .where(eq(serviceUnitTable.id, line.unitId))
      : [];
    if (
      line.disposition !== "repair" ||
      (held.length === 0 && unit?.status !== "at_depot")
    ) {
      throw new HTTPException(409, {
        message: `${line.description} isn't here for repair, so it can't be sent back`,
      });
    }
    const documents =
      held.length > 0
        ? await moveHeld(context, {
            ...call,
            row,
            line,
            held,
            goods: "customer",
          })
        : [];
    if (line.unitId) {
      await setUnitStatus(context, {
        workspaceId,
        userId,
        unitId: line.unitId,
        status: "in_service",
        reason: row.number,
      });
    }
    const carrier = [text(call.carrier), text(call.trackingNumber)]
      .filter(Boolean)
      .join(" ");
    await returnHistory(tx, row, "sent_back", userId, {
      line: line.description,
      ...(carrier ? { carrier } : {}),
      ...(documents.length > 0 ? { documents: documents.join(", ") } : {}),
    });
    announceReturn(context, row);
  });
}

/**
 * Takes a decision back. One that moved goods is taken back by voiding its
 * stock document, and a repair once its job is finished or cancelled.
 */
export async function undoDecision(call: LineCall): Promise<void> {
  const { workspaceId, userId } = call;
  const stockOn = await isInventoryAppOn(workspaceId);
  await onReturn(call, "undo_decision", async (row, lines, context) => {
    const { tx } = context;
    assertDeciding(row);
    const line = lineOf(lines, call.lineId);
    if (!line.disposition) {
      throw new HTTPException(409, {
        message: `${line.description} is not decided yet`,
      });
    }
    if (line.jobId) {
      const [job] = await tx
        .select({
          number: serviceJobTable.number,
          status: serviceJobTable.status,
        })
        .from(serviceJobTable)
        .where(
          and(
            eq(serviceJobTable.id, line.jobId),
            eq(serviceJobTable.workspaceId, workspaceId),
          ),
        );
      if (job && isOpenJob(job.status)) {
        throw new HTTPException(409, {
          message: `Service job ${job.number} is open. Cancel or finish it first.`,
        });
      }
    }
    const document = await standingDocument(context, line);
    if (document) {
      throw new HTTPException(409, {
        message: `${document} was made from this decision. Void or cancel it first.`,
      });
    }
    const moved = stockOn ? await movedBy(tx, row.id, line.id) : [];
    if (moved.length > 0) {
      throw new HTTPException(409, {
        message: `The goods moved already. Void ${moved.join(", ")} first.`,
      });
    }
    await saveLine(tx, line.id, {
      disposition: null,
      dispositionNote: null,
      jobId: null,
      creditInvoiceId: null,
      replacementOrderId: null,
    });
    if (line.unitId) {
      await setUnitStatus(context, {
        workspaceId,
        userId,
        unitId: line.unitId,
        status: "at_depot",
        reason: row.number,
      });
    }
    await returnHistory(tx, row, "decision_taken_back", userId, {
      line: line.description,
      disposition: line.disposition,
    });
    announceReturn(context, row);
  });
}

export async function closeReturn(call: ReturnCall): Promise<void> {
  const stockOn = await isInventoryAppOn(call.workspaceId);
  await onReturn(call, "close", async (row, lines, context) => {
    const held = stockOn
      ? await heldStock(context.tx, row.id)
      : new Map<string, HeldPart[]>();
    if (row.status === "received") {
      const open = lines.filter(
        (line) =>
          compareDecimal(line.receivedQuantity, "0") > 0 && !line.disposition,
      );
      const here = lines.filter(
        (line) => compareDecimal(heldQuantity(held.get(line.id)), "0") > 0,
      );
      const names = (entries: ReturnLineRow[]) =>
        entries.map((line) => line.description).join(", ");
      if (open.length > 0 || here.length > 0) {
        throw new HTTPException(422, {
          message:
            open.length > 0
              ? `Decide what happens with ${names(open)} first.`
              : `${names(here)}: still on hold in stock. Send it back to the customer, or take the decision back.`,
        });
      }
    }
    await moveReturn(context, {
      row,
      action: "close",
      userId: call.userId,
      values: { closedBy: call.userId, closedAt: new Date() },
    });
  });
}
