import {
  compareDecimal,
  fitsQuantityColumn,
  roundDecimal,
} from "@margaya/apps";
import { and, asc, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { loadCustomer, pricesFor } from "../customer/service";
import {
  type ServiceLineKind,
  type ServiceLineStage,
  serviceJobLineTable,
  serviceJobTable,
} from "../database/schema";
import {
  type Executor,
  loadStockItems,
  type StockItem,
  stockItemLabel,
} from "../inventory/catalog";
import { assertQuantityFitsUnit } from "../unit/service";
import type { PostingContext } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { assertOpen, type JobCall, jobHistory, onJob } from "./action";
import { announceJob, jobConflict, type ServiceJobRow } from "./service";
import { isEstimateFixed } from "./status";

// The lines of a job: what the customer is asked to approve (estimate), and
// the parts and charges that went into it (used).

export type JobLineRow = typeof serviceJobLineTable.$inferSelect;

export const LINE_NOT_FOUND = "Line not found on this job";

export function loadJobLines(
  executor: Executor,
  jobId: string,
  stage?: ServiceLineStage,
): Promise<JobLineRow[]> {
  return executor
    .select()
    .from(serviceJobLineTable)
    .where(
      and(
        eq(serviceJobLineTable.jobId, jobId),
        stage ? eq(serviceJobLineTable.stage, stage) : undefined,
      ),
    )
    .orderBy(asc(serviceJobLineTable.position), asc(serviceJobLineTable.id));
}

/** A used line of the job, locked; 404 for any other. */
export async function lockUsedLine(
  { tx }: Pick<PostingContext, "tx">,
  jobId: string,
  lineId: string,
): Promise<JobLineRow> {
  const [line] = await tx
    .select()
    .from(serviceJobLineTable)
    .where(
      and(
        eq(serviceJobLineTable.id, lineId),
        eq(serviceJobLineTable.jobId, jobId),
        eq(serviceJobLineTable.stage, "used"),
      ),
    )
    .for("update");
  if (!line) throw new HTTPException(404, { message: LINE_NOT_FOUND });
  return line;
}

export async function nextPosition(
  { tx }: Pick<PostingContext, "tx">,
  jobId: string,
  stage: ServiceLineStage,
): Promise<number> {
  const [row] = await tx
    .select({
      next: sql<number>`coalesce(max(${serviceJobLineTable.position}) + 1, 0)::int`,
    })
    .from(serviceJobLineTable)
    .where(
      and(
        eq(serviceJobLineTable.jobId, jobId),
        eq(serviceJobLineTable.stage, stage),
      ),
    );
  return row?.next ?? 0;
}

/** A quantity above zero the item's unit can hold, or 400. */
export function checkedQuantity(value: string, item: StockItem | null): string {
  if (!fitsQuantityColumn(value) || compareDecimal(value, "0") <= 0) {
    throw new HTTPException(400, { message: "quantity: a number above zero" });
  }
  if (item) {
    assertQuantityFitsUnit(value, {
      code: item.unitCode,
      decimals: item.unitDecimals,
    });
  }
  return roundDecimal(value);
}

/** Items by id; 400 for one that is gone, 422 for one not in use. */
export async function usableItems(
  executor: Executor,
  workspaceId: string,
  itemIds: readonly string[],
): Promise<Map<string, StockItem>> {
  const items = await loadStockItems(executor, workspaceId, itemIds);
  for (const id of itemIds) {
    const item = items.get(id);
    if (!item) throw new HTTPException(400, { message: "Item not found" });
    if (!item.active || item.revisionStatus === "obsolete") {
      throw new HTTPException(422, {
        message: `${stockItemLabel(item)} is not in use any more`,
      });
    }
  }
  return items;
}

export const itemDescription = (item: StockItem) =>
  `${stockItemLabel(item)} ${item.name}`;

/** What the customer pays for items today; "0" where nobody set a price. */
export async function usualPrices(
  executor: Executor,
  job: Pick<ServiceJobRow, "workspaceId" | "customerId" | "currency">,
  lines: readonly { key: string; itemId: string; quantity: string }[],
): Promise<Map<string, string>> {
  if (lines.length === 0) return new Map();
  const prices = await pricesFor(executor, {
    workspaceId: job.workspaceId,
    customer: await loadCustomer(executor, job.workspaceId, job.customerId),
    currency: job.currency,
    onDate: await workspaceToday(job.workspaceId, executor),
    lines: [...lines],
  });
  return new Map(
    lines.map(({ key }) => [key, prices.get(key)?.unitPrice ?? "0"]),
  );
}

export type EstimateLineInput = {
  /** The line it was: it keeps its price when none is given. */
  id?: string;
  kind: ServiceLineKind;
  itemId?: string | null;
  /** Left out: the item's number and name. */
  description?: string | null;
  quantity: string;
  /**
   * Left out: what the line had, else the job's hourly rate or the
   * customer's price. People who can't see prices never reset them this way.
   */
  unitPrice?: string;
};

/** A new version of the estimate starts without the old answer. */
export const NO_ANSWER = {
  estimateSnapshot: null,
  estimateSentAt: null,
  estimateAnsweredAt: null,
  estimateAnsweredByName: null,
  estimateAnsweredByEmail: null,
  estimateAnswerNote: null,
  estimateRecordedBy: null,
} as const;

/** 409 while the customer has, or has approved, the estimate. */
export function assertEstimateFree(job: ServiceJobRow) {
  if (!isEstimateFixed(job.estimateStatus)) return;
  throw jobConflict(
    job,
    "change_estimate",
    job.estimateStatus === "sent"
      ? "The customer has this estimate. Take it back before you change it."
      : "The customer approved this estimate. Make a new version before you change it.",
  );
}

/** Replaces the lines of an estimate that is not with the customer. */
export function saveEstimateLines(
  call: JobCall & { lines: readonly EstimateLineInput[] },
): Promise<null> {
  return onJob(call, "estimate_lines", async (job, context) => {
    const { tx } = context;
    assertOpen(job, "change_estimate");
    assertEstimateFree(job);
    const items = await usableItems(
      tx,
      job.workspaceId,
      call.lines.flatMap((line) => line.itemId ?? []),
    );
    const before = new Map(
      (await loadJobLines(tx, job.id, "estimate")).map((line) => [
        line.id,
        line,
      ]),
    );
    const kept = (line: EstimateLineInput) => {
      const old = line.id ? before.get(line.id) : undefined;
      return old?.kind === line.kind && old.itemId === (line.itemId ?? null)
        ? old.unitPrice
        : undefined;
    };
    const prices = await usualPrices(
      tx,
      job,
      call.lines.flatMap((line, index) =>
        line.itemId && line.unitPrice === undefined && !kept(line)
          ? [
              {
                key: String(index),
                itemId: line.itemId,
                quantity: line.quantity,
              },
            ]
          : [],
      ),
    );
    const rows = call.lines.map((line, position) => {
      const item = line.itemId ? (items.get(line.itemId) ?? null) : null;
      const description =
        line.description?.trim() || (item ? itemDescription(item) : "");
      if (!description) {
        throw new HTTPException(400, {
          message: `lines.${position}.description: say what it is`,
        });
      }
      return {
        workspaceId: job.workspaceId,
        jobId: job.id,
        stage: "estimate" as const,
        kind: line.kind,
        position,
        itemId: item?.id ?? null,
        description,
        quantity: checkedQuantity(line.quantity, item),
        unitPrice:
          line.unitPrice ??
          kept(line) ??
          prices.get(String(position)) ??
          (line.kind === "labour" ? (job.billRate ?? "0") : "0"),
        createdBy: call.userId,
      };
    });
    await tx
      .delete(serviceJobLineTable)
      .where(
        and(
          eq(serviceJobLineTable.jobId, job.id),
          eq(serviceJobLineTable.stage, "estimate"),
        ),
      );
    if (rows.length > 0) await tx.insert(serviceJobLineTable).values(rows);
    await tx
      .update(serviceJobTable)
      .set({
        estimateStatus: rows.length > 0 ? "draft" : "none",
        ...NO_ANSWER,
        updatedBy: call.userId,
      })
      .where(eq(serviceJobTable.id, job.id));
    await jobHistory(context, job, call.userId, "estimate_changed", {
      lines: rows.length,
    });
    await announceJob(context, job, null, call.userId);
    return null;
  });
}
