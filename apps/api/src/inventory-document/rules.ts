import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import {
  type InventoryReasonKind,
  inventoryBalanceTable,
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  inventoryItemSettingsTable,
  inventoryReasonTable,
  inventorySiteSettingsTable,
} from "../database/schema";
import { plannedItemIds } from "../inspection-lot/receipt";
import {
  type Executor,
  loadBins,
  loadStockItems,
  loadStockSites,
  type StockBin,
  type StockItem,
  stockItemLabel,
} from "../inventory/catalog";
import { loadLots } from "../lot/service";
import { shiftDate } from "../utils/calendar-date";
import type { PostingProblem } from "../utils/posting";
import {
  type DocumentRow,
  effectiveQuantity,
  isSiteTransfer,
  type LineRow,
} from "./lines";

// What a document must satisfy before it posts, besides what the ledger
// itself checks (stock on hand, storage rules, items kept in stock). Every
// problem is returned; postStock answers them together with its own.

const lineTarget = (line: Pick<LineRow, "id">) => ({
  type: "inventory_document_line",
  id: line.id,
});

export async function loadReasonKinds(
  executor: Executor,
  workspaceId: string,
  lines: readonly Pick<LineRow, "reasonId">[],
): Promise<Map<string, InventoryReasonKind>> {
  const ids = [...new Set(lines.flatMap((line) => line.reasonId ?? []))];
  if (ids.length === 0) return new Map();
  const rows = await executor
    .select({ id: inventoryReasonTable.id, kind: inventoryReasonTable.kind })
    .from(inventoryReasonTable)
    .where(
      and(
        eq(inventoryReasonTable.workspaceId, workspaceId),
        inArray(inventoryReasonTable.id, ids),
      ),
    );
  return new Map(rows.map((row) => [row.id, row.kind]));
}

export function postingDateProblem(
  postingDate: string,
  today: string,
): PostingProblem | null {
  if (postingDate <= today) return null;
  return {
    code: "posting_date_future",
    severity: "block",
    message: `The posting date ${postingDate} is in the future.`,
    values: { date: postingDate },
  };
}

/** Past this a date is more likely a wrong year than a late entry. */
const OLD_POSTING_DAYS = 365;

/** The same check with a question about a day long past, for typed dates. */
export function typedPostingDateProblem(
  postingDate: string,
  today: string,
): PostingProblem | null {
  if (postingDate >= shiftDate(today, -OLD_POSTING_DAYS)) {
    return postingDateProblem(postingDate, today);
  }
  return {
    code: "posting_date_old",
    severity: "warn",
    message: `The posting date ${postingDate} is more than a year ago. Check the year.`,
    values: { date: postingDate },
  };
}

/**
 * Adjustments say why. With reasons set up, a line picks one; a workspace
 * without reasons writes a note instead, so nobody is stuck.
 */
async function reasonProblems(
  executor: Executor,
  document: DocumentRow,
  lines: readonly LineRow[],
  items: ReadonlyMap<string, StockItem>,
): Promise<PostingProblem[]> {
  if (document.kind !== "adjustment") return [];
  const open = lines.filter((line) => !line.reasonId);
  if (open.length === 0) return [];
  const [any] = await executor
    .select({ id: inventoryReasonTable.id })
    .from(inventoryReasonTable)
    .where(
      and(
        eq(inventoryReasonTable.workspaceId, document.workspaceId),
        eq(inventoryReasonTable.active, true),
      ),
    )
    .limit(1);
  return open
    .filter((line) => any || !(line.note || document.notes))
    .map((line) => {
      const item = line.itemId ? items.get(line.itemId) : undefined;
      const label = item ? stockItemLabel(item) : "";
      return {
        code: any ? "reason_missing" : "note_missing",
        severity: "block" as const,
        message: any
          ? `${label}: choose a reason.`
          : `${label}: write a note that says why.`,
        values: { item: label },
        target: lineTarget(line),
      };
    });
}

/** Quantity per item and bin waiting for an inspection decision. */
export async function heldQuantities(
  executor: Executor,
  workspaceId: string,
  places: readonly { itemId: string; binId: string }[],
): Promise<Map<string, string>> {
  if (places.length === 0) return new Map();
  const rows = await executor
    .select({
      itemId: inventoryDocumentLineTable.itemId,
      binId: inventoryDocumentLineTable.toBinId,
      held: sql<string>`sum(coalesce(${inventoryDocumentLineTable.correctedQuantity}, ${inventoryDocumentLineTable.quantity}))`,
    })
    .from(inventoryDocumentLineTable)
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryDocumentLineTable.documentId),
    )
    .where(
      and(
        eq(inventoryDocumentLineTable.workspaceId, workspaceId),
        eq(inventoryDocumentTable.status, "posted"),
        eq(inventoryDocumentLineTable.inspection, "pending"),
        inArray(inventoryDocumentLineTable.itemId, [
          ...new Set(places.map((place) => place.itemId)),
        ]),
        inArray(inventoryDocumentLineTable.toBinId, [
          ...new Set(places.map((place) => place.binId)),
        ]),
      ),
    )
    .groupBy(
      inventoryDocumentLineTable.itemId,
      inventoryDocumentLineTable.toBinId,
    );
  return new Map(
    rows.map((row) => [
      `${row.itemId}|${row.binId}`,
      addDecimal(row.held, "0"),
    ]),
  );
}

/**
 * Stock waiting for inspection can't be moved or shipped: only what the bin
 * holds beyond it. Batches and serials carry that hold themselves, so they
 * may move and stay held. Moving stock out of a bin that is not available into one
 * that is asks for an acknowledgement, because it makes the stock usable.
 * Reads the balances, so a posting asks while it holds them locked.
 */
export async function holdProblems(
  executor: Executor,
  document: DocumentRow,
  lines: readonly LineRow[],
): Promise<PostingProblem[]> {
  if (document.kind !== "transfer" && document.kind !== "shipment") return [];
  const items = await loadStockItems(
    executor,
    document.workspaceId,
    lines.flatMap((line) => line.itemId ?? []),
  );
  const bins = await loadBins(
    executor,
    document.workspaceId,
    lines.flatMap((line) =>
      [line.fromBinId, line.toBinId].filter((id): id is string => Boolean(id)),
    ),
  );
  const drawn = new Map<
    string,
    { itemId: string; binId: string; quantity: string }
  >();
  for (const line of lines) {
    if (!line.itemId || !line.fromBinId) continue;
    if (items.get(line.itemId)?.tracking !== "quantity") continue;
    const key = `${line.itemId}|${line.fromBinId}`;
    drawn.set(key, {
      itemId: line.itemId,
      binId: line.fromBinId,
      quantity: addDecimal(
        drawn.get(key)?.quantity ?? "0",
        effectiveQuantity(line),
      ),
    });
  }
  const lots = await loadLots(
    executor,
    document.workspaceId,
    lines.flatMap((line) => line.lots.flatMap((lot) => lot.lotId ?? [])),
  );
  const problems: PostingProblem[] = [];
  const held = await heldQuantities(executor, document.workspaceId, [
    ...drawn.values(),
  ]);
  if (held.size > 0) {
    const places = [...drawn.values()].filter((place) =>
      held.has(`${place.itemId}|${place.binId}`),
    );
    const balances = await executor
      .select({
        itemId: inventoryBalanceTable.itemId,
        binId: inventoryBalanceTable.binId,
        onHand: inventoryBalanceTable.onHand,
      })
      .from(inventoryBalanceTable)
      .where(
        or(
          ...places.map((place) =>
            and(
              eq(inventoryBalanceTable.itemId, place.itemId),
              eq(inventoryBalanceTable.binId, place.binId),
            ),
          ),
        ),
      );
    for (const place of places) {
      const waiting = held.get(`${place.itemId}|${place.binId}`) ?? "0";
      const onHand =
        balances.find(
          (row) => row.itemId === place.itemId && row.binId === place.binId,
        )?.onHand ?? "0";
      const free = addDecimal(onHand, `-${waiting}`);
      if (compareDecimal(place.quantity, free) <= 0) continue;
      const item = items.get(place.itemId);
      const label = item ? stockItemLabel(item) : "";
      const bin = bins.get(place.binId)?.code ?? "";
      problems.push({
        code: "inspection_hold",
        severity: "block",
        message: `${label} in ${bin}: ${waiting} ${item?.unitCode ?? ""} wait for inspection.`,
        values: {
          item: label,
          bin,
          held: waiting,
          unit: item?.unitCode ?? null,
        },
        target: { type: "stock", id: `${place.itemId}|${place.binId}` },
      });
    }
  }
  // Putting passed stock away is what the location is for, and so is putting
  // back what the return of a customer decided on.
  if (
    document.kind === "transfer" &&
    document.purpose !== "put_away" &&
    document.sourceType !== "service_return"
  ) {
    for (const line of lines) {
      const from = line.fromBinId ? bins.get(line.fromBinId) : null;
      if (!from || from.nettable) continue;
      const to = line.toBinId ? bins.get(line.toBinId) : null;
      if (to && !to.nettable) continue;
      if (
        line.lots.length > 0 &&
        line.lots.every(
          (lot) => lots.get(lot.lotId ?? "")?.status !== "available",
        )
      ) {
        continue;
      }
      const item = line.itemId ? items.get(line.itemId) : undefined;
      const label = item ? stockItemLabel(item) : "";
      problems.push({
        code: "leaves_hold",
        severity: "warn",
        message: `${label}: stock in ${from.code} is not available; this move makes it available.`,
        values: { item: label, bin: from.code },
        target: lineTarget(line),
      });
    }
  }
  return problems;
}

export type DocumentRuleInput = {
  document: DocumentRow;
  /** The lines this posting moves. */
  lines: readonly LineRow[];
  postingDate: string;
  today: string;
};

export async function documentProblems(
  executor: Executor,
  { document, lines, postingDate, today }: DocumentRuleInput,
): Promise<PostingProblem[]> {
  const problems: PostingProblem[] = [];
  if (lines.length === 0) {
    problems.push({
      code: "document_empty",
      severity: "block",
      message: "Add at least one line first.",
    });
  }
  const date = typedPostingDateProblem(postingDate, today);
  if (date) problems.push(date);
  const sites = await loadStockSites(
    executor,
    document.workspaceId,
    [document.siteId, document.toSiteId].filter((id): id is string =>
      Boolean(id),
    ),
  );
  // Stock may still leave an archived site; nothing new arrives at one.
  const arrivesAt =
    document.kind === "shipment"
      ? null
      : isSiteTransfer(document)
        ? document.toSiteId
        : document.siteId;
  const arrival = arrivesAt ? sites.get(arrivesAt) : null;
  if (arrival?.archived && document.kind !== "adjustment") {
    problems.push({
      code: "site_archived",
      severity: "block",
      message: `${arrival.name} is archived; it takes no new stock.`,
      values: { site: arrival.name },
    });
  }
  const items = await loadStockItems(
    executor,
    document.workspaceId,
    lines.flatMap((line) => line.itemId ?? []),
  );
  if (document.kind === "transfer" && !isSiteTransfer(document)) {
    for (const line of lines) {
      if (line.fromBinId !== line.toBinId) continue;
      const item = line.itemId ? items.get(line.itemId) : undefined;
      const label = item ? stockItemLabel(item) : "";
      problems.push({
        code: "same_bin",
        severity: "block",
        message: `${label}: choose two different locations.`,
        values: { item: label },
        target: lineTarget(line),
      });
    }
  }
  problems.push(...(await reasonProblems(executor, document, lines, items)));
  return problems;
}

/** The site's inspection location, while it can hold stock back. */
export async function inspectionBin(
  executor: Executor,
  workspaceId: string,
  siteId: string,
): Promise<StockBin | null> {
  const [site] = await executor
    .select({ binId: inventorySiteSettingsTable.inspectionBinId })
    .from(inventorySiteSettingsTable)
    .where(
      and(
        eq(inventorySiteSettingsTable.workspaceId, workspaceId),
        eq(inventorySiteSettingsTable.siteId, siteId),
      ),
    )
    .limit(1);
  if (!site?.binId) return null;
  const bins = await loadBins(executor, workspaceId, [site.binId]);
  const bin = bins.get(site.binId);
  return bin && bin.siteId === siteId && bin.active && !bin.nettable
    ? bin
    : null;
}

/**
 * Receipt lines whose item is inspected on arrival at this site, the bin
 * they wait in, and a problem when the site has none. Opening stock is
 * never inspected, and neither is an item that is not kept in stock. What a
 * customer sent back is judged by its return, not by an inspection here.
 */
export async function inspectedOnArrival(
  executor: Executor,
  document: DocumentRow,
  lines: readonly LineRow[],
): Promise<{
  lineIds: Set<string>;
  binId: string | null;
  problems: PostingProblem[];
}> {
  const none = {
    lineIds: new Set<string>(),
    binId: null,
    problems: [] as PostingProblem[],
  };
  if (
    document.kind !== "receipt" ||
    !document.siteId ||
    document.purpose === "opening_stock" ||
    document.sourceType === "service_return"
  ) {
    return none;
  }
  const itemIds = [...new Set(lines.flatMap((line) => line.itemId ?? []))];
  if (itemIds.length === 0) return none;
  const inspected = await executor
    .select({ itemId: inventoryItemSettingsTable.itemId })
    .from(inventoryItemSettingsTable)
    .where(
      and(
        eq(inventoryItemSettingsTable.workspaceId, document.workspaceId),
        eq(inventoryItemSettingsTable.siteId, document.siteId),
        eq(inventoryItemSettingsTable.inspectOnReceipt, true),
        inArray(inventoryItemSettingsTable.itemId, itemIds),
      ),
    );
  // Items an active inspection plan checks on arrival wait too.
  const planned = await plannedItemIds(executor, document, itemIds);
  const inspectedIds = [
    ...new Set([...inspected.map((row) => row.itemId), ...planned]),
  ];
  if (inspectedIds.length === 0) return none;
  const items = await loadStockItems(
    executor,
    document.workspaceId,
    inspectedIds,
  );
  const waiting = lines.filter(
    (line) => (items.get(line.itemId ?? "")?.tracking ?? "none") !== "none",
  );
  if (waiting.length === 0) return none;
  const usable = await inspectionBin(
    executor,
    document.workspaceId,
    document.siteId,
  );
  return {
    lineIds: new Set(waiting.map((line) => line.id)),
    binId: usable?.id ?? null,
    problems: usable
      ? []
      : [
          {
            code: "inspection_bin_missing",
            severity: "block",
            message:
              "Some items are inspected on arrival, but this site has no inspection location. Set one in the Inventory settings.",
            values: {
              item: waiting
                .map((line) => items.get(line.itemId ?? ""))
                .filter((item): item is StockItem => Boolean(item))
                .map(stockItemLabel)
                .join(", "),
            },
          },
        ],
  };
}
