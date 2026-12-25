import {
  addDecimal,
  compareDecimal,
  fitsQuantityColumn,
  roundDecimal,
} from "@margaya/apps";
import { asc, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { inventoryDocumentLineLotTable } from "../database/schema";
import {
  type Executor,
  loadStockItems,
  type StockItem,
  stockItemLabel,
} from "../inventory/catalog";
import {
  loadItemLotRules,
  loadLotProperties,
  newLotProblems,
} from "../lot/rules";
import {
  createLots,
  findLotsByNumber,
  isPlannedLot,
  isTracked,
  type LotQuantity,
  type LotRow,
  loadLots,
  receivePlannedLots,
  takeLotNumbers,
} from "../lot/service";
import { assertQuantityFitsUnit } from "../unit/service";
import type {
  PostingContext,
  PostingProblem,
  Transaction,
} from "../utils/posting";
import type { DocumentRow, LineRow } from "./lines";

// Which lots a document line moves. A draft may name fewer pieces than the
// line asks for; posting wants them to add up. On the way in a lot may be a
// new number: it is created when the document posts, never before.

export type LineLotRow = typeof inventoryDocumentLineLotTable.$inferSelect;
export type NewLineLot = Omit<
  typeof inventoryDocumentLineLotTable.$inferInsert,
  "id" | "workspaceId" | "lineId"
>;

const bad = (message: string) => new HTTPException(400, { message });
const lower = (number: string) => number.toLowerCase();

/** The quantity of a lot that counts: after a correction, if there was one. */
export const lotQuantity = (
  lot: Pick<LineLotRow, "quantity" | "correctedQuantity">,
): string => roundDecimal(lot.correctedQuantity ?? lot.quantity);

export const sumOf = (parts: readonly { quantity: string }[]): string =>
  parts.reduce((sum, part) => addDecimal(sum, part.quantity), "0");

const PER_QUERY = 1_000;

/** The lots of each line, in order. */
export async function loadLineLots(
  executor: Executor,
  lineIds: readonly string[],
): Promise<Map<string, LineLotRow[]>> {
  const found = new Map<string, LineLotRow[]>();
  for (let start = 0; start < lineIds.length; start += PER_QUERY) {
    const rows = await executor
      .select()
      .from(inventoryDocumentLineLotTable)
      .where(
        inArray(
          inventoryDocumentLineLotTable.lineId,
          lineIds.slice(start, start + PER_QUERY),
        ),
      )
      .orderBy(
        asc(inventoryDocumentLineLotTable.position),
        asc(inventoryDocumentLineLotTable.id),
      );
    for (const row of rows) {
      const list = found.get(row.lineId);
      if (list) list.push(row);
      else found.set(row.lineId, [row]);
    }
  }
  return found;
}

/** Writes the lots of new lines. */
export async function insertLineLots(
  tx: Transaction,
  workspaceId: string,
  lots: readonly (NewLineLot & { lineId: string })[],
): Promise<LineLotRow[]> {
  const rows: LineLotRow[] = [];
  for (let start = 0; start < lots.length; start += PER_QUERY) {
    rows.push(
      ...(await tx
        .insert(inventoryDocumentLineLotTable)
        .values(
          lots
            .slice(start, start + PER_QUERY)
            .map((lot) => ({ ...lot, workspaceId })),
        )
        .returning()),
    );
  }
  return rows.sort((a, b) => a.position - b.position);
}

export async function replaceLineLots(
  tx: Transaction,
  workspaceId: string,
  lineId: string,
  lots: readonly NewLineLot[],
): Promise<LineLotRow[]> {
  await tx
    .delete(inventoryDocumentLineLotTable)
    .where(eq(inventoryDocumentLineLotTable.lineId, lineId));
  return insertLineLots(
    tx,
    workspaceId,
    lots.map((lot) => ({ ...lot, lineId })),
  );
}

/** A lot's quantity in the item's own unit; a serial number is one piece. */
export function assertLotQuantity(
  item: StockItem,
  quantity: string,
  options: { zero?: boolean } = {},
): string {
  if (
    !fitsQuantityColumn(quantity) ||
    compareDecimal(quantity, "0") < (options.zero ? 0 : 1)
  ) {
    throw bad(
      options.zero
        ? "lots: a quantity is zero or above"
        : "lots: a quantity is a number above zero",
    );
  }
  assertQuantityFitsUnit(quantity, {
    code: item.unitCode,
    decimals: item.unitDecimals,
  });
  if (
    item.tracking === "serial" &&
    compareDecimal(quantity, "1") !== 0 &&
    !(options.zero && compareDecimal(quantity, "0") === 0)
  ) {
    throw bad(`lots: a serial number of ${stockItemLabel(item)} is one piece`);
  }
  return roundDecimal(quantity);
}

/**
 * The rows for the lots somebody named. `mode`: "new" may name numbers that
 * are not there yet, and takes the next number for one left out; "known"
 * wants lots of the item. 400 for a lot of another item, or one named twice.
 */
export async function prepareLots(
  tx: Transaction,
  input: {
    workspaceId: string;
    item: StockItem;
    lots: readonly LotQuantity[];
    /** The quantities are differences, not typed: see LineInput. */
    workedOut?: boolean;
    mode: "new" | "known";
  },
): Promise<NewLineLot[]> {
  const { workspaceId, item, lots, mode } = input;
  if (lots.length === 0) return [];
  if (!isTracked(item)) {
    throw bad(
      `lots: ${stockItemLabel(item)} is not tracked by batch or serial`,
    );
  }
  const byId = await loadLots(
    tx,
    workspaceId,
    lots.flatMap((lot) => lot.lotId ?? []),
  );
  const typed = lots.map((lot) =>
    lot.lotId ? null : lot.number?.trim() || null,
  );
  const byNumber = await findLotsByNumber(
    tx,
    item.id,
    typed.flatMap((number) => number ?? []),
  );
  const rows = lots.map((lot, position): NewLineLot => {
    const number = typed[position];
    const known = lot.lotId
      ? byId.get(lot.lotId)
      : number
        ? byNumber.get(lower(number))
        : undefined;
    if (lot.lotId && known?.itemId !== item.id)
      throw bad("lots: lot not found");
    if (!known && mode === "known") {
      throw bad(
        number
          ? `lots: ${stockItemLabel(item)} has no lot ${number}`
          : "lots: choose a lot",
      );
    }
    return {
      lotId: known?.id ?? null,
      lotNumber: known?.number ?? number ?? "",
      quantity: input.workedOut
        ? roundDecimal(lot.quantity)
        : assertLotQuantity(item, lot.quantity),
      expiresOn: lot.expiresOn ?? null,
      manufacturedOn: lot.manufacturedOn ?? null,
      supplierLot: lot.supplierLot?.trim() || null,
      properties: lot.properties ?? {},
      overrideReason: lot.overrideReason?.trim() || null,
      position,
    };
  });
  const open = rows.filter((row) => !row.lotNumber);
  const drawn = await takeLotNumbers(tx, {
    workspaceId,
    item,
    count: open.length,
    taken: rows.flatMap((row) => row.lotNumber || []),
  });
  for (const [index, row] of open.entries()) {
    row.lotNumber = drawn[index] ?? "";
  }
  const seen = new Set<string>();
  for (const { lotNumber } of rows) {
    if (seen.has(lower(lotNumber))) {
      throw bad(`lots: ${lotNumber} is named twice`);
    }
    seen.add(lower(lotNumber));
  }
  return rows;
}

const incoming = (
  document: Pick<DocumentRow, "kind">,
  line: Pick<LineRow, "direction">,
): boolean =>
  document.kind === "receipt" ||
  (document.kind === "adjustment" && line.direction === "in");

type ItemPlan = {
  item: StockItem;
  lines: LineRow[];
  /** Lots the lines name by number, by that number in lower case. */
  known: Map<string, LotRow>;
  /** Numbers that become lots, one row each. */
  fresh: LineLotRow[];
  /** Units numbered when their order was released, coming in now. */
  planned: { lot: LotRow; details: LineLotRow }[];
  problems: PostingProblem[];
  /** A new lot can't be created as typed. */
  blocked: boolean;
};

/** What posting does with the lots of each tracked item. Reads only. */
async function planLineLots(
  executor: Executor,
  document: Pick<DocumentRow, "workspaceId" | "kind">,
  lines: readonly LineRow[],
): Promise<ItemPlan[]> {
  const { workspaceId } = document;
  const items = await loadStockItems(
    executor,
    workspaceId,
    lines.flatMap((line) => line.itemId ?? []),
  );
  const tracked = [...items.values()].filter(isTracked);
  if (tracked.length === 0) return [];
  const ids = tracked.map((item) => item.id);
  const rules = await loadItemLotRules(executor, workspaceId, ids);
  const properties = await loadLotProperties(executor, ids);
  const plans: ItemPlan[] = [];
  for (const item of tracked) {
    const itemRules = rules.get(item.id);
    if (!itemRules) throw new Error("loadItemLotRules left an item out");
    const label = stockItemLabel(item);
    const own = lines.filter((line) => line.itemId === item.id);
    const rows = own.flatMap((line) => line.lots);
    // Somebody may have created the number since the draft was written.
    const known = await findLotsByNumber(
      executor,
      item.id,
      rows.flatMap((lot) => (lot.lotId ? [] : lot.lotNumber)),
    );
    const byId = await loadLots(
      executor,
      workspaceId,
      rows.flatMap((lot) => lot.lotId ?? []),
    );
    const fresh = new Map<string, LineLotRow>();
    const planned: ItemPlan["planned"] = [];
    const problems: PostingProblem[] = [];
    for (const line of own) {
      for (const row of line.lots) {
        const key = lower(row.lotNumber);
        const lot = row.lotId ? byId.get(row.lotId) : known.get(key);
        if (!lot) {
          if (!fresh.has(key)) fresh.set(key, row);
          continue;
        }
        if (!incoming(document, line)) continue;
        if (isPlannedLot(lot)) {
          planned.push({ lot, details: row });
        } else if (row.expiresOn && row.expiresOn !== lot.expiresOn) {
          problems.push({
            code: "lot_expiry_differs",
            severity: "warn",
            message: `${label}, lot ${lot.number} is there already${lot.expiresOn ? ` and expires on ${lot.expiresOn}` : " without an expiry date"}. That stays as it is.`,
            values: { item: label, lot: lot.number, expiresOn: lot.expiresOn },
            target: { type: "inventory_lot", id: lot.id },
          });
        }
      }
      const total = sumOf(
        line.lots.map((lot) => ({ quantity: lotQuantity(lot) })),
      );
      const wanted = roundDecimal(line.correctedQuantity ?? line.quantity);
      if (line.lots.length > 0 && compareDecimal(total, wanted) !== 0) {
        problems.push({
          code: "lots_do_not_add_up",
          severity: "block",
          message: `${label}: the lots add up to ${total} ${item.unitCode}, the line says ${wanted}.`,
          values: { item: label, total, quantity: wanted, unit: item.unitCode },
          target: { type: "inventory_document_line", id: line.id },
        });
      }
    }
    const unfit = [...fresh.values()].flatMap((lot) =>
      newLotProblems(item, itemRules, properties.get(item.id) ?? [], {
        ...lot,
        number: lot.lotNumber,
      }),
    );
    plans.push({
      item,
      lines: own,
      known,
      fresh: [...fresh.values()],
      planned,
      problems: [...problems, ...unfit],
      blocked: unfit.length > 0,
    });
  }
  return plans;
}

/** The problems posting would find in the lots, for a check beforehand. */
export async function lineLotProblems(
  executor: Executor,
  document: Pick<DocumentRow, "workspaceId" | "kind">,
  lines: readonly LineRow[],
): Promise<PostingProblem[]> {
  const plans = await planLineLots(executor, document, lines);
  return plans.flatMap((plan) => plan.problems);
}

/**
 * The lots of each line right before it posts: numbers that are new become
 * lots, and what does not add up or is missing comes back as problems. Lots
 * that can't be created stay unresolved; the posting is refused then.
 */
export async function resolveLineLots(
  context: PostingContext,
  input: {
    document: DocumentRow;
    lines: readonly LineRow[];
    userId: string | null;
    postingDate: string;
  },
): Promise<{ lines: LineRow[]; problems: PostingProblem[] }> {
  const { tx } = context;
  const { document, userId, postingDate } = input;
  const { workspaceId } = document;
  const problems: PostingProblem[] = [];
  const ready = new Map<string, LineLotRow[]>();
  const workOrderId =
    document.sourceType === "work_order" ? document.sourceId : null;
  for (const plan of await planLineLots(tx, document, input.lines)) {
    const { item, known } = plan;
    problems.push(...plan.problems);
    if (!plan.blocked && plan.fresh.length > 0) {
      const created = await createLots(context, {
        workspaceId,
        userId,
        itemId: item.id,
        lots: plan.fresh.map((lot) => ({
          number: lot.lotNumber,
          expiresOn: lot.expiresOn,
          manufacturedOn: lot.manufacturedOn,
          supplierLot: lot.supplierLot,
          properties: lot.properties,
        })),
        madeOn: postingDate,
        supplierName:
          document.kind === "receipt" &&
          !workOrderId &&
          document.purpose !== "customer_return"
            ? document.partnerName
            : null,
        sourceDocumentId: document.id,
        workOrderId,
      });
      for (const lot of created) known.set(lower(lot.number), lot);
    }
    problems.push(
      ...(await receivePlannedLots(context, {
        item,
        lots: plan.planned,
        madeOn: postingDate,
        documentId: document.id,
      })),
    );
    for (const line of plan.lines) {
      const lots: LineLotRow[] = [];
      for (const row of line.lots) {
        const lotId = row.lotId ?? known.get(lower(row.lotNumber))?.id ?? null;
        lots.push({ ...row, lotId });
        if (!lotId || row.lotId) continue;
        await tx
          .update(inventoryDocumentLineLotTable)
          .set({ lotId })
          .where(eq(inventoryDocumentLineLotTable.id, row.id));
      }
      ready.set(line.id, lots);
    }
  }
  return {
    lines: input.lines.map((line) => ({
      ...line,
      lots: ready.get(line.id) ?? line.lots,
    })),
    problems,
  };
}

/**
 * Which lots a part of a line takes: those named, or all that is left when
 * the part is all of it, or the only one there is. 400 otherwise.
 */
export function lotsOfPart(input: {
  item: StockItem | undefined;
  quantity: string;
  left: readonly { lotId: string; number: string; quantity: string }[];
  named?: readonly { lotId: string; quantity: string }[];
}): { lotId: string; quantity: string }[] {
  const { item, quantity, left, named } = input;
  if (!item || !isTracked(item) || compareDecimal(quantity, "0") === 0) {
    return [];
  }
  const label = stockItemLabel(item);
  if (!named || named.length === 0) {
    if (compareDecimal(quantity, sumOf(left)) === 0) {
      return left.map(({ lotId, quantity: rest }) => ({
        lotId,
        quantity: rest,
      }));
    }
    const [only, ...others] = left;
    if (only && others.length === 0) return [{ lotId: only.lotId, quantity }];
    throw bad(`lots: say which lots of ${label}`);
  }
  const free = new Map(left.map((lot) => [lot.lotId, lot]));
  if (new Set(named.map((lot) => lot.lotId)).size < named.length) {
    throw bad("lots: name each lot once");
  }
  for (const lot of named) {
    const known = free.get(lot.lotId);
    if (!known) throw bad(`lots: not a lot of this line of ${label}`);
    assertLotQuantity(item, lot.quantity);
    if (compareDecimal(lot.quantity, known.quantity) > 0) {
      throw bad(`lots: ${known.number} has ${known.quantity} left at most`);
    }
  }
  if (compareDecimal(sumOf(named), quantity) !== 0) {
    throw bad(`lots: they add up to ${sumOf(named)}, not ${quantity}`);
  }
  return named.map((lot) => ({
    lotId: lot.lotId,
    quantity: roundDecimal(lot.quantity),
  }));
}
