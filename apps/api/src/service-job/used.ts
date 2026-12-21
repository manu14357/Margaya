import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { and, eq, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  inventoryLedgerTable,
  itemCostTable,
  lotTable,
  type ServiceLineKind,
  serviceJobLineTable,
  siteTable,
} from "../database/schema";
import { issuedCostOfSource } from "../finance/fifo";
import {
  type Executor,
  loadStockItems,
  type StockItem,
} from "../inventory/catalog";
import { isInventoryAppOn } from "../inventory/platform";
import { postSourceDocument } from "../inventory-document/post-source";
import type { LotQuantity } from "../lot/service";
import { loadServiceSettings } from "../service/settings";
import { SERVICE_JOB_RECORD_TYPE } from "../service/types";
import { vanOf } from "../service/vans";
import type { PostingContext } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { takeFromBins } from "../work-order-material/allocation";
import { stockByBin } from "../work-order-material/stock";
import { assertOpen, type JobCall, jobHistory, onJob } from "./action";
import { pendingLots, takeBackPending } from "./close-stock";
import {
  checkedQuantity,
  itemDescription,
  type JobLineRow,
  lockUsedLine,
  nextPosition,
  usableItems,
  usualPrices,
} from "./lines";
import { announceJob, type ServiceJobRow } from "./service";

// Parts and charges that went into a job. With Inventory on a stocked part
// leaves stock the moment it is used, as a document of kind "issue" with the
// job as its source, and comes back the same way. A part that is not from
// stock (bought on the way) is only written down.

export const isStocked = (item: Pick<StockItem, "kind" | "tracking">) =>
  item.kind !== "service" && item.tracking !== "none";
const isTracked = (item: Pick<StockItem, "tracking">) =>
  item.tracking === "batch" || item.tracking === "serial";

export type StockOnJob = {
  lineId: string;
  siteId: string;
  binId: string | null;
  lotId: string | null;
  lotNumber: string | null;
  quantity: string;
};

/** What the job holds from stock, per line, bin and lot, newest place first. */
export async function stockOnJob(
  executor: Executor,
  workspaceId: string,
  jobId: string,
): Promise<StockOnJob[]> {
  const rows = await executor
    .select({
      lineId: inventoryDocumentLineTable.sourceLineId,
      siteId: inventoryLedgerTable.siteId,
      binId: inventoryLedgerTable.binId,
      lotId: inventoryLedgerTable.lotId,
      lotNumber: lotTable.number,
      quantity: sql<string>`(-sum(${inventoryLedgerTable.quantity}))::text`,
    })
    .from(inventoryLedgerTable)
    .innerJoin(
      inventoryDocumentLineTable,
      eq(inventoryDocumentLineTable.id, inventoryLedgerTable.documentLineId),
    )
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryLedgerTable.documentId),
    )
    .leftJoin(lotTable, eq(lotTable.id, inventoryLedgerTable.lotId))
    .where(
      and(
        eq(inventoryDocumentTable.workspaceId, workspaceId),
        eq(inventoryDocumentTable.sourceType, SERVICE_JOB_RECORD_TYPE),
        eq(inventoryDocumentTable.sourceId, jobId),
      ),
    )
    .groupBy(
      inventoryDocumentLineTable.sourceLineId,
      inventoryLedgerTable.siteId,
      inventoryLedgerTable.binId,
      inventoryLedgerTable.lotId,
      lotTable.number,
    )
    .orderBy(sql`max(${inventoryLedgerTable.entryNumber}) desc`);
  return rows.flatMap((row) =>
    row.lineId && compareDecimal(row.quantity, "0") > 0
      ? [{ ...row, lineId: row.lineId, quantity: roundDecimal(row.quantity) }]
      : [],
  );
}

/** The site parts come from: the one named, else the only one. */
export async function siteOf(
  executor: Executor,
  workspaceId: string,
  siteId: string | null | undefined,
): Promise<string> {
  const sites = await executor
    .select({ id: siteTable.id })
    .from(siteTable)
    .where(
      and(
        eq(siteTable.workspaceId, workspaceId),
        isNull(siteTable.archivedAt),
        siteId ? eq(siteTable.id, siteId) : undefined,
      ),
    )
    .limit(2);
  const [site] = sites;
  if (siteId && !site) {
    throw new HTTPException(400, { message: "Site not found" });
  }
  if (!site || sites.length > 1) {
    throw new HTTPException(422, {
      message: "Choose the site this part comes from",
    });
  }
  return site.id;
}

type Part = {
  quantity: string;
  binId: string | null;
  lots?: LotQuantity[];
};

/** 422 unless the lots named for a tracked part add up to its quantity. */
export function assertLotsAddUp(
  item: Pick<StockItem, "tracking">,
  quantity: string,
  lots: readonly LotQuantity[] | null | undefined,
) {
  if (!isTracked(item) || !lots?.length) return;
  const given = lots.reduce((sum, lot) => addDecimal(sum, lot.quantity), "0");
  if (compareDecimal(given, quantity) === 0) return;
  throw new HTTPException(422, {
    message: `The ${item.tracking === "serial" ? "serial numbers" : "batches"} add up to ${roundDecimal(given)}, not ${roundDecimal(quantity)}`,
  });
}

/**
 * Which bins a part leaves when nobody named one; each lot from its own.
 * Maintenance spare parts use it too.
 */
export async function placesOf(
  executor: Executor,
  input: {
    workspaceId: string;
    siteId: string;
    item: StockItem;
    quantity: string;
    binId?: string | null;
    lots?: readonly LotQuantity[];
  },
): Promise<Part[]> {
  const { item, quantity } = input;
  const lots = [...(input.lots ?? [])];
  assertLotsAddUp(item, quantity, lots);
  if (input.binId || (isTracked(item) && lots.length === 0)) {
    return [{ quantity, binId: input.binId ?? null, lots }];
  }
  const stock =
    (
      await stockByBin(executor, {
        workspaceId: input.workspaceId,
        siteId: input.siteId,
        itemIds: [item.id],
      })
    ).get(item.id) ?? [];
  if (!isTracked(item)) return takeFromBins(stock, quantity, null);
  const byBin = new Map<string | null, Part & { lots: LotQuantity[] }>();
  for (const lot of lots) {
    const here = stock.filter((bin) => bin.lotId === lot.lotId);
    for (const part of takeFromBins(here, lot.quantity, null)) {
      const group = byBin.get(part.binId) ?? {
        binId: part.binId,
        quantity: "0",
        lots: [],
      };
      group.quantity = addDecimal(group.quantity, part.quantity);
      group.lots.push({ ...lot, quantity: part.quantity });
      byBin.set(part.binId, group);
    }
  }
  return [...byBin.values()];
}

export async function postMove(
  context: PostingContext,
  job: ServiceJobRow,
  input: {
    userId: string;
    siteId: string;
    item: StockItem;
    lineId: string;
    direction: "out" | "in";
    parts: readonly Part[];
    acknowledgedWarnings?: readonly string[];
  },
): Promise<string> {
  const posted = await postSourceDocument(context, {
    workspaceId: job.workspaceId,
    userId: input.userId,
    kind: "issue",
    siteId: input.siteId,
    postingDate: await workspaceToday(job.workspaceId, context.tx),
    source: { type: SERVICE_JOB_RECORD_TYPE, id: job.id },
    lines: input.parts.map((part) => ({
      ...part,
      itemId: input.item.id,
      sourceLineId: input.lineId,
      direction: input.direction,
    })),
    postStock: true,
    acknowledgedWarnings: input.acknowledgedWarnings,
  });
  await costFromLayers(context, job, {
    id: input.lineId,
    itemId: input.item.id,
  });
  return posted.number;
}

/**
 * While stock is valued first in, first out, a part from stock costs
 * the job what its layers did, so it returns at the cost it left with.
 */
export async function costFromLayers(
  { tx }: Pick<PostingContext, "tx">,
  job: Pick<ServiceJobRow, "id">,
  line: Pick<JobLineRow, "id" | "itemId">,
) {
  if (!line.itemId) return;
  const unitCost = await issuedCostOfSource(tx, {
    sourceType: SERVICE_JOB_RECORD_TYPE,
    sourceId: job.id,
    sourceLineId: line.id,
    itemId: line.itemId,
  });
  if (unitCost === null) return;
  await tx
    .update(serviceJobLineTable)
    .set({ unitCost })
    .where(eq(serviceJobLineTable.id, line.id));
}

/** What one costs now, in the item's own unit; null when nobody knows. */
async function costOf(
  executor: Executor,
  itemId: string,
): Promise<string | null> {
  const [row] = await executor
    .select({ unitCost: itemCostTable.unitCost })
    .from(itemCostTable)
    .where(eq(itemCostTable.itemId, itemId))
    .limit(1);
  return row?.unitCost ?? null;
}

/** The unit cost of a line after more of it came in at another cost. */
export function mixedCost(
  had: { quantity: string; unitCost: string | null },
  more: { quantity: string; unitCost: string | null },
): string | null {
  if (compareDecimal(had.quantity, "0") <= 0) return more.unitCost;
  if (had.unitCost === null || more.unitCost === null) {
    return had.unitCost ?? more.unitCost;
  }
  return divideDecimal(
    addDecimal(
      multiplyDecimal(had.quantity, had.unitCost),
      multiplyDecimal(more.quantity, more.unitCost),
    ),
    addDecimal(had.quantity, more.quantity),
  );
}

/** Adds a part or a charge. The same part again goes on its own line. */
export function addUsed(
  call: JobCall & {
    kind: Exclude<ServiceLineKind, "labour">;
    itemId?: string | null;
    description?: string | null;
    quantity: string;
    /** Left out: what this customer pays for it. */
    unitPrice?: string;
    /** Left out: from stock when the item is stocked and Inventory is on. */
    fromStock?: boolean;
    siteId?: string | null;
    binId?: string | null;
    lots?: readonly LotQuantity[];
    acknowledgedWarnings?: readonly string[];
  },
): Promise<{ lineId: string }> {
  return onJob(call, "part_add", async (job, context) => {
    const { tx } = context;
    const { workspaceId, userId } = call;
    assertOpen(job, "add_part");
    const item = call.itemId
      ? ((await usableItems(tx, workspaceId, [call.itemId])).get(call.itemId) ??
        null)
      : null;
    const description =
      call.description?.trim() || (item ? itemDescription(item) : "");
    if (!description) {
      throw new HTTPException(400, {
        message: "description: say what it is, or choose an item",
      });
    }
    const quantity = checkedQuantity(call.quantity, item);
    const canStock =
      item !== null && isStocked(item) && (await isInventoryAppOn(workspaceId));
    const fromStock = canStock && call.fromStock !== false;
    if (call.fromStock && !canStock) {
      throw new HTTPException(422, {
        message: "This part can't come from stock",
      });
    }
    // With "issue parts when the job is finished", a stocked part is
    // only written down now; it leaves the van (or the site) at the finish.
    const pending =
      fromStock &&
      (await loadServiceSettings(tx, workspaceId)).issuePartsOn === "complete";
    const van = pending ? await vanOf(tx, workspaceId, userId) : null;
    // Said now, or the mistake would only show when the job is finished.
    if (pending && item) assertLotsAddUp(item, quantity, call.lots);
    const pendingSite = !pending
      ? null
      : call.siteId || !van
        ? await siteOf(tx, workspaceId, call.siteId)
        : van.siteId;
    const unitPrice =
      call.unitPrice ??
      (item
        ? (
            await usualPrices(tx, job, [
              { key: "0", itemId: item.id, quantity },
            ])
          ).get("0")
        : undefined) ??
      "0";
    const unitCost = item ? await costOf(tx, item.id) : null;

    const sameItem = item
      ? await tx
          .select()
          .from(serviceJobLineTable)
          .where(
            and(
              eq(serviceJobLineTable.jobId, job.id),
              eq(serviceJobLineTable.stage, "used"),
              eq(serviceJobLineTable.itemId, item.id),
              eq(serviceJobLineTable.kind, call.kind),
            ),
          )
          .for("update")
      : [];
    const stocked = new Set(
      sameItem.length > 0
        ? (await stockOnJob(tx, workspaceId, job.id)).map((row) => row.lineId)
        : [],
    );
    const same = sameItem.find(
      (line) =>
        ((stocked.has(line.id) || line.stockPending) === fromStock ||
          compareDecimal(line.quantity, "0") === 0) &&
        line.stockPending === pending &&
        (!pending ||
          (line.stockSiteId === pendingSite &&
            !call.lots?.length &&
            !line.stockLots?.length)) &&
        line.description === description &&
        (call.unitPrice === undefined ||
          compareDecimal(line.unitPrice, call.unitPrice) === 0),
    );
    let lineId: string;
    if (same) {
      lineId = same.id;
      await tx
        .update(serviceJobLineTable)
        .set({
          quantity: addDecimal(same.quantity, quantity),
          unitCost: mixedCost(same, { quantity, unitCost }),
        })
        .where(eq(serviceJobLineTable.id, same.id));
    } else {
      const [line] = await tx
        .insert(serviceJobLineTable)
        .values({
          workspaceId,
          jobId: job.id,
          stage: "used",
          kind: call.kind,
          position: await nextPosition(context, job.id, "used"),
          itemId: item?.id ?? null,
          description,
          quantity,
          unitPrice,
          unitCost,
          ...(pending
            ? {
                stockPending: true,
                stockSiteId: pendingSite,
                stockBinId:
                  call.binId ??
                  (van && van.siteId === pendingSite ? van.binId : null),
                stockLots: call.lots?.length ? pendingLots(call.lots) : null,
              }
            : {}),
          createdBy: userId,
        })
        .returning({ id: serviceJobLineTable.id });
      if (!line) throw new Error("The line was not written");
      lineId = line.id;
    }
    let document: string | null = null;
    if (fromStock && item && !pending) {
      const siteId = await siteOf(tx, workspaceId, call.siteId);
      document = await postMove(context, job, {
        userId,
        siteId,
        item,
        lineId,
        direction: "out",
        parts: await placesOf(tx, {
          workspaceId,
          siteId,
          item,
          quantity,
          binId: call.binId,
          lots: call.lots,
        }),
        acknowledgedWarnings: call.acknowledgedWarnings,
      });
    }
    await jobHistory(context, job, userId, "part_used", {
      part: description,
      quantity,
      ...(item ? { unit: item.unitCode } : {}),
      ...(document ? { document } : {}),
    });
    await announceJob(context, job, null, userId);
    return { lineId };
  });
}

/** Where parts go back to: the bin they came from, lot by lot. */
export function backParts(input: {
  item: Pick<StockItem, "tracking">;
  quantity: string;
  binId?: string | null;
  lots?: readonly LotQuantity[];
  here: readonly Pick<StockOnJob, "binId" | "lotId" | "quantity">[];
}): Part[] {
  const { item, quantity, here } = input;
  if (!isTracked(item)) {
    return [{ quantity, binId: input.binId ?? here[0]?.binId ?? null }];
  }
  const total = here.reduce((sum, row) => addDecimal(sum, row.quantity), "0");
  const all = compareDecimal(quantity, total) === 0;
  const lots: readonly LotQuantity[] = input.lots?.length
    ? input.lots
    : all
      ? here.flatMap((row) =>
          row.lotId ? [{ lotId: row.lotId, quantity: row.quantity }] : [],
        )
      : [];
  const given = lots.reduce((sum, lot) => addDecimal(sum, lot.quantity), "0");
  const serial = item.tracking === "serial";
  if (lots.length === 0 || compareDecimal(given, quantity) !== 0) {
    throw new HTTPException(422, {
      message: `Say which ${serial ? "serial numbers" : "batches"} come back`,
    });
  }
  return lots.map((lot) => {
    const places = here.filter((row) => row.lotId === lot.lotId);
    const held = places.reduce(
      (sum, row) => addDecimal(sum, row.quantity),
      "0",
    );
    if (compareDecimal(lot.quantity, held) > 0) {
      throw new HTTPException(422, {
        message: `Only ${held} of this ${serial ? "serial number" : "batch"} is on the job`,
      });
    }
    return {
      quantity: lot.quantity,
      binId: input.binId ?? places[0]?.binId ?? null,
      lots: [{ ...lot }],
    };
  });
}

/**
 * A line of stock keeps its row at 0, so that a voided return finds it; one
 * that was only written down goes away.
 */
export async function setUsedQuantity(
  { tx }: Pick<PostingContext, "tx">,
  line: Pick<JobLineRow, "id">,
  quantity: string,
  keep: boolean,
) {
  if (!keep && compareDecimal(quantity, "0") <= 0) {
    await tx
      .delete(serviceJobLineTable)
      .where(eq(serviceJobLineTable.id, line.id));
    return;
  }
  await tx
    .update(serviceJobLineTable)
    .set({ quantity })
    .where(eq(serviceJobLineTable.id, line.id));
}

/** Takes some or all of a used line back; from stock, it goes back there. */
export function takeBackUsed(
  call: JobCall & {
    lineId: string;
    /** Left out: all of it. */
    quantity?: string;
    binId?: string | null;
    lots?: readonly LotQuantity[];
    acknowledgedWarnings?: readonly string[];
  },
): Promise<null> {
  return onJob(call, "part_take_back", async (job, context) => {
    const { tx } = context;
    const { workspaceId, userId } = call;
    assertOpen(job, "take_back_part");
    const line = await lockUsedLine(context, job.id, call.lineId);
    // An item that went out of use since can still come back.
    const item = line.itemId
      ? ((await loadStockItems(tx, workspaceId, [line.itemId])).get(
          line.itemId,
        ) ?? null)
      : null;
    const quantity = checkedQuantity(call.quantity ?? line.quantity, item);
    if (compareDecimal(quantity, line.quantity) > 0) {
      throw new HTTPException(422, {
        message: `Only ${roundDecimal(line.quantity)} is on the job`,
      });
    }
    if (line.stockPending) {
      // Written down to leave stock at the finish; nothing moved yet.
      await takeBackPending(context, line, quantity, item, call.lots);
    }
    const here = (await stockOnJob(tx, workspaceId, job.id)).filter(
      (row) => row.lineId === line.id,
    );
    let document: string | null = null;
    const [first] = here;
    if (first && item) {
      document = await postMove(context, job, {
        userId,
        siteId: first.siteId,
        item,
        lineId: line.id,
        direction: "in",
        parts: backParts({
          item,
          quantity,
          binId: call.binId,
          lots: call.lots,
          here: here.filter((row) => row.siteId === first.siteId),
        }),
        acknowledgedWarnings: call.acknowledgedWarnings,
      });
    }
    await setUsedQuantity(
      context,
      line,
      addDecimal(line.quantity, `-${quantity}`),
      first !== undefined,
    );
    await jobHistory(context, job, userId, "part_taken_back", {
      part: line.description,
      quantity,
      ...(item ? { unit: item.unitCode } : {}),
      ...(document ? { document } : {}),
    });
    await announceJob(context, job, null, userId);
    return null;
  });
}

/** The words and the price of a used line. */
export function updateUsed(
  call: JobCall & {
    lineId: string;
    description?: string;
    unitPrice?: string;
  },
): Promise<null> {
  return onJob(call, "part_update", async (job, context) => {
    assertOpen(job, "change_part");
    const line = await lockUsedLine(context, job.id, call.lineId);
    const changes = {
      ...(call.description?.trim()
        ? { description: call.description.trim() }
        : {}),
      ...(call.unitPrice === undefined ? {} : { unitPrice: call.unitPrice }),
    };
    if (Object.keys(changes).length === 0) return null;
    await context.tx
      .update(serviceJobLineTable)
      .set(changes)
      .where(eq(serviceJobLineTable.id, line.id));
    await jobHistory(context, job, call.userId, "part_changed", {
      part: line.description,
    });
    await announceJob(context, job, null, call.userId);
    return null;
  });
}
