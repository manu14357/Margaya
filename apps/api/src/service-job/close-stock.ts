import { addDecimal, compareDecimal, roundDecimal } from "@margaya/apps";
import { and, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { serviceJobLineTable } from "../database/schema";
import { loadStockItems, type StockItem } from "../inventory/catalog";
import { isInventoryAppOn } from "../inventory/platform";
import {
  postSourceDocument,
  type SourceDocumentLine,
} from "../inventory-document/post-source";
import type { LotQuantity } from "../lot/service";
import { SERVICE_JOB_RECORD_TYPE } from "../service/types";
import type { PostingContext } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import type { JobLineRow } from "./lines";
import type { ServiceJobRow } from "./service";
import { costFromLayers, placesOf, siteOf, stockOnJob } from "./used";

// "Issue parts when the job is finished": a stocked part used on a job is
// written down with the van or site it will come from, and leaves stock when
// the job is finished, all parts in one go. Reopening the job brings them
// back, so that finishing again issues them again.

type StoredLots = { lotId: string; quantity: string }[];

/** The lots of a part still to leave stock; each must name an existing lot. */
export function pendingLots(lots: readonly LotQuantity[]): StoredLots {
  return lots.map((lot) => {
    if (!lot.lotId) {
      throw new HTTPException(422, {
        message: "Choose an existing batch or serial number",
      });
    }
    return { lotId: lot.lotId, quantity: roundDecimal(lot.quantity) };
  });
}

/**
 * Some of a part still to leave stock comes back before the finish: nothing
 * moves, but the lots it was to take shrink.
 */
export async function takeBackPending(
  { tx }: Pick<PostingContext, "tx">,
  line: JobLineRow,
  quantity: string,
  item: Pick<StockItem, "tracking"> | null,
  lots: readonly LotQuantity[] | undefined,
) {
  const held = line.stockLots ?? [];
  if (held.length === 0 || compareDecimal(quantity, line.quantity) === 0) {
    return;
  }
  const serial = item?.tracking === "serial";
  const back = pendingLots(lots ?? []);
  const given = back.reduce((sum, lot) => addDecimal(sum, lot.quantity), "0");
  if (back.length === 0 || compareDecimal(given, quantity) !== 0) {
    throw new HTTPException(422, {
      message: `Say which ${serial ? "serial numbers" : "batches"} come back`,
    });
  }
  const left = held.map((lot) => ({ ...lot }));
  for (const lot of back) {
    const place = left.find((row) => row.lotId === lot.lotId);
    if (!place || compareDecimal(lot.quantity, place.quantity) > 0) {
      throw new HTTPException(422, {
        message: `Only ${place ? roundDecimal(place.quantity) : "0"} of this ${serial ? "serial number" : "batch"} is on the job`,
      });
    }
    place.quantity = roundDecimal(
      addDecimal(place.quantity, `-${lot.quantity}`),
    );
  }
  await tx
    .update(serviceJobLineTable)
    .set({
      stockLots: left.filter((lot) => compareDecimal(lot.quantity, "0") > 0),
    })
    .where(eq(serviceJobLineTable.id, line.id));
}

async function linesWhere(
  { tx }: Pick<PostingContext, "tx">,
  job: ServiceJobRow,
  which: "pending" | "closed",
): Promise<JobLineRow[]> {
  const lines = await tx
    .select()
    .from(serviceJobLineTable)
    .where(
      and(
        eq(serviceJobLineTable.jobId, job.id),
        eq(serviceJobLineTable.stage, "used"),
        which === "pending"
          ? eq(serviceJobLineTable.stockPending, true)
          : eq(serviceJobLineTable.stockAtClose, true),
      ),
    )
    .for("update");
  return lines.filter((line) => compareDecimal(line.quantity, "0") > 0);
}

function bySite<Value>(rows: readonly { siteId: string; value: Value }[]) {
  const groups = new Map<string, Value[]>();
  for (const row of rows) {
    groups.set(row.siteId, [...(groups.get(row.siteId) ?? []), row.value]);
  }
  return groups;
}

/** Whether finishing the job will issue parts. */
export async function hasPendingParts(
  context: Pick<PostingContext, "tx">,
  job: ServiceJobRow,
): Promise<boolean> {
  return (await linesWhere(context, job, "pending")).length > 0;
}

/**
 * Issues the parts still to leave stock, one stock document per site. With
 * Inventory turned off since, they stay written down only.
 */
export async function issuePendingParts(
  context: PostingContext,
  job: ServiceJobRow,
  userId: string,
  acknowledgedWarnings?: readonly string[],
): Promise<string[]> {
  const { tx } = context;
  const lines = await linesWhere(context, job, "pending");
  if (lines.length === 0) return [];
  const ids = lines.map((line) => line.id);
  if (!(await isInventoryAppOn(job.workspaceId))) {
    await tx
      .update(serviceJobLineTable)
      .set({ stockPending: false })
      .where(inArray(serviceJobLineTable.id, ids));
    return [];
  }
  const items = await loadStockItems(
    tx,
    job.workspaceId,
    lines.flatMap((line) => (line.itemId ? [line.itemId] : [])),
  );
  const rows: { siteId: string; value: SourceDocumentLine }[] = [];
  for (const line of lines) {
    const item = line.itemId ? items.get(line.itemId) : undefined;
    if (!item) continue;
    const siteId =
      line.stockSiteId ?? (await siteOf(tx, job.workspaceId, null));
    const parts = await placesOf(tx, {
      workspaceId: job.workspaceId,
      siteId,
      item,
      quantity: line.quantity,
      binId: line.stockBinId,
      lots: line.stockLots ?? undefined,
    });
    for (const part of parts) {
      rows.push({
        siteId,
        value: {
          ...part,
          itemId: item.id,
          sourceLineId: line.id,
          direction: "out",
        },
      });
    }
  }
  const numbers = await postBySite(context, job, userId, rows, {
    acknowledgedWarnings,
  });
  for (const line of lines) await costFromLayers(context, job, line);
  await tx
    .update(serviceJobLineTable)
    .set({ stockPending: false, stockAtClose: true })
    .where(inArray(serviceJobLineTable.id, ids));
  return numbers;
}

/**
 * Brings back what the finish issued, to the bins and lots it left, and
 * marks it to leave again at the next finish.
 */
export async function returnClosedParts(
  context: PostingContext,
  job: ServiceJobRow,
  userId: string,
): Promise<string[]> {
  const { tx } = context;
  const lines = await linesWhere(context, job, "closed");
  if (lines.length === 0) return [];
  const ids = new Set(lines.map((line) => line.id));
  const held = (await stockOnJob(tx, job.workspaceId, job.id)).filter((row) =>
    ids.has(row.lineId),
  );
  const items = await loadStockItems(
    tx,
    job.workspaceId,
    lines.flatMap((line) => (line.itemId ? [line.itemId] : [])),
  );
  const rows = held.flatMap((row) => {
    const line = lines.find((one) => one.id === row.lineId);
    const item = line?.itemId ? items.get(line.itemId) : undefined;
    if (!item) return [];
    return [
      {
        siteId: row.siteId,
        value: {
          itemId: item.id,
          quantity: row.quantity,
          binId: row.binId,
          sourceLineId: row.lineId,
          direction: "in" as const,
          ...(row.lotId
            ? { lots: [{ lotId: row.lotId, quantity: row.quantity }] }
            : {}),
        },
      },
    ];
  });
  const numbers = await postBySite(context, job, userId, rows, {});
  for (const line of lines) {
    const here = held.filter((row) => row.lineId === line.id);
    const lots = here.flatMap((row) =>
      row.lotId ? [{ lotId: row.lotId, quantity: row.quantity }] : [],
    );
    await tx
      .update(serviceJobLineTable)
      .set({
        stockPending: true,
        stockAtClose: false,
        stockSiteId: here[0]?.siteId ?? line.stockSiteId,
        stockBinId: here[0]?.binId ?? line.stockBinId,
        stockLots: lots.length > 0 ? lots : null,
      })
      .where(eq(serviceJobLineTable.id, line.id));
  }
  return numbers;
}

async function postBySite(
  context: PostingContext,
  job: ServiceJobRow,
  userId: string,
  rows: readonly { siteId: string; value: SourceDocumentLine }[],
  options: { acknowledgedWarnings?: readonly string[] },
): Promise<string[]> {
  const numbers: string[] = [];
  const postingDate = await workspaceToday(job.workspaceId, context.tx);
  for (const [siteId, lines] of bySite(rows)) {
    const posted = await postSourceDocument(context, {
      workspaceId: job.workspaceId,
      userId,
      kind: "issue",
      siteId,
      postingDate,
      source: { type: SERVICE_JOB_RECORD_TYPE, id: job.id },
      lines,
      postStock: true,
      acknowledgedWarnings: options.acknowledgedWarnings,
    });
    numbers.push(posted.number);
  }
  return numbers;
}
