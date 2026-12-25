import {
  addDecimal,
  compareDecimal,
  fitsQuantityColumn,
  roundDecimal,
} from "@margaya/apps";
import { and, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  inventoryLedgerTable,
  type PickLineMark,
} from "../database/schema";
import {
  type Executor,
  loadBins,
  loadStockItems,
  type StockItem,
  stockItemLabel,
} from "../inventory/catalog";
import { postStock, reverseStock } from "../inventory/ledger";
import { isTracked, type LotQuantity } from "../lot/service";
import { assertQuantityFitsUnit } from "../unit/service";
import {
  assertTransition,
  type PostingProblem,
  type Transaction,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { arrivalEntries } from "./entries";
import {
  type LineLotRow,
  lotQuantity,
  lotsOfPart,
  type NewLineLot,
  prepareLots,
  replaceLineLots,
} from "./line-lots";
import {
  assertBinAt,
  type DocumentRow,
  effectiveQuantity,
  isSiteTransfer,
  type LineRow,
} from "./lines";
import {
  acknowledgeInHistory,
  block,
  type DocumentCall,
  type DocumentRef,
  lineOf,
  onDocument,
  type PostCall,
  postLines,
  refOf,
} from "./post";
import { loadReasonKinds, typedPostingDateProblem } from "./rules";
import { documentMachine } from "./status";
import {
  announce,
  insertLines,
  type LiveRow,
  liveRows,
  setDocument,
  writeHistory,
} from "./store";
import { DOCUMENT_POSTED_EVENT } from "./types";

// The steps of a transfer after its draft.
//
// Inside a site a transfer is a list of moves: each is made (and taken back)
// on its own, or all at once by posting. Between sites the stock first
// leaves, then arrives, in one or several deliveries. What is in transit is
// never stored: it is what left minus what arrived, came back or was written
// off, so the two sites and the road always add up to what there was.

/** What arrived at the second site, per line. */
export function arrivedByLine(
  document: Pick<DocumentRow, "toSiteId">,
  rows: readonly LiveRow[],
): Map<string, string> {
  const arrived = new Map<string, string>();
  for (const row of rows) {
    if (row.entryType !== "move_in" || row.siteId !== document.toSiteId)
      continue;
    const line = row.documentLineId ?? "";
    arrived.set(line, addDecimal(arrived.get(line) ?? "0", row.quantity));
  }
  return arrived;
}

/** The lots of a line that have not arrived yet, and how much of each. */
export function lotsInTransit(
  document: Pick<DocumentRow, "toSiteId">,
  line: LineRow,
  rows: readonly LiveRow[],
): { lotId: string; number: string; quantity: string }[] {
  return line.lots.flatMap((lot) => {
    const { lotId } = lot;
    if (!lotId) return [];
    const quantity = rows
      .filter(
        (row) =>
          row.documentLineId === line.id &&
          row.lotId === lotId &&
          row.entryType === "move_in" &&
          row.siteId === document.toSiteId,
      )
      .reduce(
        (rest, row) => addDecimal(rest, `-${row.quantity}`),
        lotQuantity(lot),
      );
    return compareDecimal(quantity, "0") > 0
      ? [{ lotId, number: lot.lotNumber, quantity }]
      : [];
  });
}

/** A transfer that ended with stock sent back or written off. */
export function closedShort(
  document: Pick<DocumentRow, "kind" | "siteId" | "toSiteId">,
  rows: readonly LiveRow[],
): boolean {
  return (
    isSiteTransfer(document) &&
    rows.some(
      (row) =>
        row.entryType === "scrap" ||
        (row.entryType === "move_in" && row.siteId === document.siteId),
    )
  );
}

/** What of each line has not arrived yet; lines fully there are left out. */
export function inTransitLines(
  lines: readonly LineRow[],
  arrived: ReadonlyMap<string, string>,
): { line: LineRow; rest: string }[] {
  return lines.flatMap((line) => {
    const rest = addDecimal(
      effectiveQuantity(line),
      `-${arrived.get(line.id) ?? "0"}`,
    );
    return compareDecimal(rest, "0") > 0 ? [{ line, rest }] : [];
  });
}

/**
 * Quantities on their way between sites, per item and the site they go to:
 * minus the sum of the open transfers' ledger rows. Not on hand anywhere.
 */
export async function inTransitQuantities(
  executor: Executor,
  input: { workspaceId: string; itemIds?: readonly string[] },
): Promise<
  { itemId: string; fromSiteId: string; toSiteId: string; quantity: string }[]
> {
  if (input.itemIds && input.itemIds.length === 0) return [];
  const rows = await executor
    .select({
      itemId: inventoryLedgerTable.itemId,
      fromSiteId: inventoryDocumentTable.siteId,
      toSiteId: inventoryDocumentTable.toSiteId,
      quantity: sql<string>`-sum(${inventoryLedgerTable.quantity})`,
    })
    .from(inventoryLedgerTable)
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryLedgerTable.documentId),
    )
    .where(
      and(
        eq(inventoryDocumentTable.workspaceId, input.workspaceId),
        eq(inventoryDocumentTable.kind, "transfer"),
        eq(inventoryDocumentTable.status, "in_transit"),
        sql`${inventoryDocumentTable.toSiteId} is not null`,
        input.itemIds
          ? inArray(inventoryLedgerTable.itemId, [...input.itemIds])
          : undefined,
      ),
    )
    .groupBy(
      inventoryLedgerTable.itemId,
      inventoryDocumentTable.siteId,
      inventoryDocumentTable.toSiteId,
    );
  return rows.flatMap(({ fromSiteId, toSiteId, ...row }) => {
    const quantity = addDecimal(row.quantity, "0");
    return fromSiteId && toSiteId && compareDecimal(quantity, "0") !== 0
      ? [{ itemId: row.itemId, fromSiteId, toSiteId, quantity }]
      : [];
  });
}

/**
 * Makes one move of a transfer inside a site, all of it or a part. What is
 * left of a part stays on the document as its own line. The lots picked may
 * be others than the line planned; the rest keeps what was not taken.
 */
export function pickLine(
  call: PostCall & {
    lineId: string;
    quantity?: string;
    fromBinId?: string | null;
    toBinId?: string | null;
    lots?: readonly LotQuantity[];
    /** Picking lists: the rest of a part pick was not found ("short"). */
    restMark?: PickLineMark | null;
  },
): Promise<DocumentRef> {
  return onDocument(
    call,
    "inventory.line_pick",
    async (document, lines, context) => {
      const { tx } = context;
      assertTransition(documentMachine, document.status, "pick");
      const siteId = document.siteId;
      if (document.kind !== "transfer" || !siteId || isSiteTransfer(document)) {
        throw new HTTPException(400, {
          message: "Only a transfer inside a site is moved line by line",
        });
      }
      const moved = new Set(
        (await liveRows(tx, document.id)).map((row) => row.documentLineId),
      );
      const line = lineOf(lines, call.lineId);
      if (moved.has(line.id)) {
        throw new HTTPException(409, {
          message: "This line was moved already",
        });
      }
      const planned = effectiveQuantity(line);
      if (call.quantity !== undefined && !fitsQuantityColumn(call.quantity)) {
        throw new HTTPException(400, { message: "quantity: not a number" });
      }
      const quantity = roundDecimal(call.quantity ?? planned);
      if (
        compareDecimal(quantity, "0") <= 0 ||
        compareDecimal(quantity, planned) > 0
      ) {
        throw new HTTPException(400, {
          message: `quantity: above zero, ${planned} at most`,
        });
      }
      const item = (
        await loadStockItems(
          tx,
          document.workspaceId,
          line.itemId ? [line.itemId] : [],
        )
      ).get(line.itemId ?? "");
      if (item) {
        assertQuantityFitsUnit(quantity, {
          code: item.unitCode,
          decimals: item.unitDecimals,
        });
      }
      const bins = await loadBins(
        tx,
        document.workspaceId,
        [call.fromBinId, call.toBinId].flatMap((id) => id ?? []),
      );
      assertBinAt(bins, call.fromBinId, siteId);
      assertBinAt(bins, call.toBinId, siteId);
      const rest = addDecimal(planned, `-${quantity}`);
      const split = compareDecimal(rest, "0") > 0;
      const [picked] = await tx
        .update(inventoryDocumentLineTable)
        .set({
          quantity,
          ...(split ? { enteredQuantity: null, enteredUnitId: null } : {}),
          ...(call.fromBinId !== undefined
            ? { fromBinId: call.fromBinId }
            : {}),
          ...(call.toBinId !== undefined ? { toBinId: call.toBinId } : {}),
          // Found after all: a moved line is picked.
          pickStatus: null,
          updatedAt: new Date(),
        })
        .where(eq(inventoryDocumentLineTable.id, line.id))
        .returning();
      if (!picked) throw new Error("line update returned nothing");
      const lots = await pickedLots(tx, line, item, quantity, call.lots);
      if (split) {
        await insertLines(tx, document, [
          {
            itemId: line.itemId,
            description: line.description,
            quantity: rest,
            fromBinId: line.fromBinId,
            toBinId: line.toBinId,
            sourceLineId: line.sourceLineId,
            note: line.note,
            position: line.position,
            pickStatus: call.restMark ?? null,
            lots: lots.left,
          },
        ]);
      }
      const last = !split && moved.size + 1 === lines.length;
      await postLines(context, {
        document,
        lines: [{ ...picked, lots: lots.picked }],
        userId: call.userId,
        postingDate:
          call.postingDate ?? (await workspaceToday(document.workspaceId, tx)),
        writeStock: true,
        acknowledgedWarnings: call.acknowledgedWarnings,
        next: last ? "posted" : "in_transit",
        history: "line_moved",
      });
      return refOf(document);
    },
  );
}

/** The lots a pick moves, written on its line, and those left for the rest. */
async function pickedLots(
  tx: Transaction,
  line: LineRow,
  item: StockItem | undefined,
  quantity: string,
  named: readonly LotQuantity[] | undefined,
): Promise<{ picked: LineLotRow[]; left: NewLineLot[] }> {
  if (!item || !isTracked(item)) return { picked: [], left: [] };
  const { workspaceId } = line;
  const planned = line.lots.flatMap((lot) =>
    lot.lotId
      ? [
          {
            lotId: lot.lotId,
            number: lot.lotNumber,
            quantity: lotQuantity(lot),
          },
        ]
      : [],
  );
  const numbers = new Map(planned.map((lot) => [lot.lotId, lot.number]));
  let taken: NewLineLot[] = [];
  if (named?.length) {
    taken = await prepareLots(tx, {
      workspaceId,
      item,
      lots: named,
      mode: "known",
    });
  } else if (planned.length > 0) {
    taken = lotsOfPart({ item, quantity, left: planned }).map(
      (lot, position) => ({
        lotId: lot.lotId,
        lotNumber: numbers.get(lot.lotId) ?? "",
        quantity: lot.quantity,
        position,
      }),
    );
  }
  // What is left never exceeds the rest of the line.
  let room = addDecimal(effectiveQuantity(line), `-${quantity}`);
  const left = planned.flatMap((lot, position): NewLineLot[] => {
    const gone = taken.find((entry) => entry.lotId === lot.lotId);
    const rest = addDecimal(lot.quantity, `-${gone?.quantity ?? "0"}`);
    const keeps = compareDecimal(rest, room) > 0 ? room : rest;
    if (compareDecimal(keeps, "0") <= 0) return [];
    room = addDecimal(room, `-${keeps}`);
    return [
      { lotId: lot.lotId, lotNumber: lot.number, quantity: keeps, position },
    ];
  });
  return {
    picked: await replaceLineLots(tx, workspaceId, line.id, taken),
    left,
  };
}

/**
 * Takes one line of a transfer back: the stock returns to the bin it came
 * from or, between sites, what arrived is on its way again.
 */
export function undoLine(
  call: DocumentCall & { lineId: string },
): Promise<DocumentRef> {
  return onDocument(
    call,
    "inventory.line_undo",
    async (document, lines, context) => {
      const { tx } = context;
      assertTransition(documentMachine, document.status, "undo_line");
      if (document.kind !== "transfer") {
        throw new HTTPException(400, {
          message: "Only a transfer takes single moves back",
        });
      }
      const line = lineOf(lines, call.lineId);
      const live = await liveRows(tx, document.id);
      // Moving a put-away again would skip the receipt's own check of what
      // is left to put away; a new put-away makes it.
      if (
        document.purpose === "put_away" ||
        document.sourceType ||
        closedShort(document, live)
      ) {
        throw new HTTPException(409, {
          message: "Void this transfer instead",
        });
      }
      const between = isSiteTransfer(document);
      const rows = live.filter(
        (row) =>
          row.documentLineId === line.id &&
          (!between || row.entryType === "move_in"),
      );
      if (rows.length === 0) {
        throw new HTTPException(409, {
          message: "This line has nothing to take back",
        });
      }
      await reverseStock(context, {
        workspaceId: call.workspaceId,
        userId: call.userId,
        postingDate: await workspaceToday(call.workspaceId, tx),
        source: { entryIds: rows.map((row) => row.id) },
      });
      await setDocument(tx, document, {
        status: "in_transit",
        postedBy: null,
        postedAt: null,
      });
      const item = (
        await loadStockItems(
          tx,
          call.workspaceId,
          line.itemId ? [line.itemId] : [],
        )
      ).get(line.itemId ?? "");
      await writeHistory(tx, document, call.userId, "line_taken_back", {
        item: item ? stockItemLabel(item) : null,
      });
      return refOf(document);
    },
  );
}

/** Ends a started transfer inside a site; lines never moved are dropped. */
export function finishTransfer(call: DocumentCall): Promise<DocumentRef> {
  return onDocument(
    call,
    "inventory.transfer_finish",
    async (document, lines, context) => {
      const { tx } = context;
      assertTransition(documentMachine, document.status, "finish");
      if (document.kind !== "transfer" || isSiteTransfer(document)) {
        throw new HTTPException(400, {
          message: "Receive a transfer between sites, or close the rest",
        });
      }
      const movedIds = new Set(
        (await liveRows(tx, document.id)).map((row) => row.documentLineId),
      );
      if (movedIds.size === 0) {
        throw new HTTPException(409, {
          message: "Nothing was moved yet. Void this transfer instead.",
        });
      }
      const open = lines.filter((line) => !movedIds.has(line.id));
      if (open.length > 0) {
        await tx.delete(inventoryDocumentLineTable).where(
          inArray(
            inventoryDocumentLineTable.id,
            open.map((line) => line.id),
          ),
        );
      }
      const posted = await setDocument(tx, document, {
        status: "posted",
        postedBy: call.userId,
        postedAt: new Date(),
      });
      await writeHistory(tx, document, call.userId, "finished", {
        linesLeftOut: open.length,
      });
      announce(
        context,
        DOCUMENT_POSTED_EVENT,
        posted,
        lines.filter((line) => movedIds.has(line.id)),
        call.userId,
      );
      return refOf(document);
    },
  );
}

export type Arrival = {
  lineId: string;
  /** In the item's own unit; zero or left out: nothing arrived. */
  quantity: string;
  /** Left out: the bin planned on the line. Null: in no bin. */
  binId?: string | null;
  /** Batch and serial items; left out when all that is left arrived. */
  lots?: readonly { lotId: string; quantity: string }[];
};

/**
 * Stock of a site transfer arrives, all of it or a part; the rest stays in
 * transit. Never more than was sent.
 */
export function receiveTransfer(
  call: PostCall & { lines?: readonly Arrival[] },
): Promise<DocumentRef> {
  return onDocument(
    call,
    "inventory.transfer_receive",
    async (document, lines, context) => {
      const { tx } = context;
      const { toSiteId, workspaceId } = document;
      if (!isSiteTransfer(document) || !toSiteId) {
        throw new HTTPException(400, {
          message: "Only a transfer between sites is received",
        });
      }
      assertTransition(documentMachine, document.status, "receive");
      const live = await liveRows(tx, document.id);
      const waiting = inTransitLines(lines, arrivedByLine(document, live));
      const arrivals =
        call.lines ??
        waiting.map(
          ({ line, rest }): Arrival => ({ lineId: line.id, quantity: rest }),
        );
      const byLine = new Map(arrivals.map((entry) => [entry.lineId, entry]));
      if (byLine.size < arrivals.length) {
        throw new HTTPException(400, { message: "lines: name each line once" });
      }
      for (const arrival of arrivals) {
        const line = lineOf(lines, arrival.lineId);
        if (
          !fitsQuantityColumn(arrival.quantity) ||
          compareDecimal(arrival.quantity, "0") < 0
        ) {
          throw new HTTPException(400, {
            message: "quantity: a number, zero or above",
          });
        }
        if (
          compareDecimal(arrival.quantity, "0") > 0 &&
          !waiting.some((entry) => entry.line.id === line.id)
        ) {
          throw new HTTPException(409, {
            message: "A line of this transfer has arrived already",
          });
        }
      }
      const bins = await loadBins(
        tx,
        workspaceId,
        arrivals.flatMap((entry) => entry.binId ?? []),
      );
      const items = await loadStockItems(
        tx,
        workspaceId,
        lines.flatMap((line) => line.itemId ?? []),
      );
      const today = await workspaceToday(workspaceId, tx);
      const postingDate = call.postingDate ?? today;
      const problems: PostingProblem[] = [];
      const date = typedPostingDateProblem(postingDate, today);
      if (date) problems.push(date);
      if (document.postingDate && postingDate < document.postingDate) {
        problems.push(
          block(
            "arrival_before_shipping",
            `It left on ${document.postingDate}; it can't arrive earlier.`,
            { date: document.postingDate },
          ),
        );
      }
      let complete = true;
      const entries = waiting.flatMap(({ line, rest }) => {
        const arrival = byLine.get(line.id);
        const quantity = roundDecimal(arrival?.quantity ?? "0");
        const item = items.get(line.itemId ?? "");
        if (item) {
          assertQuantityFitsUnit(quantity, {
            code: item.unitCode,
            decimals: item.unitDecimals,
          });
        }
        const compared = compareDecimal(quantity, rest);
        if (compared < 0) complete = false;
        if (compared > 0) {
          const label = item ? stockItemLabel(item) : "";
          problems.push({
            ...block(
              "over_arrival",
              `${label}: ${rest} ${item?.unitCode ?? ""} are on their way, not ${quantity}.`,
              {
                item: label,
                inTransit: rest,
                quantity,
                unit: item?.unitCode ?? null,
              },
            ),
            target: { type: "inventory_document_line", id: line.id },
          });
        }
        assertBinAt(bins, arrival?.binId, toSiteId);
        const parts =
          item && isTracked(item) && compared <= 0
            ? lotsOfPart({
                item,
                quantity,
                left: lotsInTransit(document, line, live),
                named: arrival?.lots,
              })
            : [{ quantity }];
        return arrivalEntries(document, line, parts, {
          siteId: toSiteId,
          binId: arrival?.binId === undefined ? line.toBinId : arrival.binId,
        });
      });
      if (entries.length === 0) {
        problems.push(
          block("nothing_arrived", "Enter what arrived for at least one line."),
        );
      }
      const { acknowledged } = await postStock(context, {
        workspaceId,
        userId: call.userId,
        postingDate,
        entries,
        shortStock: "refuse",
        problems,
        acknowledgedWarnings: call.acknowledgedWarnings,
      });
      const next = await setDocument(
        tx,
        document,
        complete
          ? { status: "posted", postedBy: call.userId, postedAt: new Date() }
          : {},
      );
      await acknowledgeInHistory(tx, next, call.userId, acknowledged);
      await writeHistory(
        tx,
        next,
        call.userId,
        complete ? "received" : "received_part",
        { postingDate, lines: entries.length },
      );
      if (complete) {
        announce(context, DOCUMENT_POSTED_EVENT, next, lines, call.userId);
      }
      return refOf(document);
    },
  );
}

/**
 * Ends a site transfer whose rest never arrives. "returned": it went back
 * to the first site. "lost": it is written off, as an arrival and a scrap
 * row at the second site, so the books show where it went.
 */
export function closeTransit(
  call: DocumentCall & {
    outcome: "returned" | "lost";
    reasonId?: string | null;
    note?: string | null;
  },
): Promise<DocumentRef> {
  return onDocument(
    call,
    "inventory.transfer_close",
    async (document, lines, context) => {
      const { tx } = context;
      const { siteId, toSiteId, workspaceId } = document;
      if (!isSiteTransfer(document) || !siteId || !toSiteId) {
        throw new HTTPException(400, {
          message: "Only a transfer between sites is closed",
        });
      }
      assertTransition(documentMachine, document.status, "close_transit");
      const live = await liveRows(tx, document.id);
      const waiting = inTransitLines(lines, arrivedByLine(document, live));
      const comment = call.note?.trim() || null;
      const reasonId = call.reasonId ?? null;
      const problems: PostingProblem[] = [];
      if (call.outcome === "lost") {
        const kinds = await loadReasonKinds(tx, workspaceId, [{ reasonId }]);
        if (reasonId && !kinds.has(reasonId)) {
          throw new HTTPException(400, { message: "Reason not found" });
        }
        if (!reasonId && !comment) {
          problems.push(
            block("note_missing", "Say what happened: a reason or a note."),
          );
        }
      }
      await postStock(context, {
        workspaceId,
        userId: call.userId,
        postingDate: await workspaceToday(workspaceId, tx),
        shortStock: "refuse",
        // Back where it came from, or gone: no storage rule applies.
        skipStorageRules: true,
        problems,
        entries: waiting.flatMap(({ line, rest }) => {
          const parts =
            line.lots.length > 0
              ? lotsInTransit(document, line, live)
              : [{ quantity: rest }];
          if (call.outcome === "returned") {
            return arrivalEntries(document, line, parts, {
              siteId,
              binId: line.fromBinId,
              comment,
            });
          }
          return arrivalEntries(document, line, parts, {
            siteId: toSiteId,
            binId: null,
            comment,
          }).flatMap((arrival) => [
            arrival,
            {
              ...arrival,
              quantity: `-${arrival.quantity}`,
              entryType: "scrap" as const,
              reasonId,
            },
          ]);
        }),
      });
      const posted = await setDocument(tx, document, {
        status: "posted",
        postedBy: call.userId,
        postedAt: new Date(),
      });
      await writeHistory(
        tx,
        document,
        call.userId,
        call.outcome === "returned" ? "rest_returned" : "rest_lost",
        { lines: waiting.length, note: comment },
      );
      announce(context, DOCUMENT_POSTED_EVENT, posted, lines, call.userId);
      return refOf(document);
    },
  );
}
