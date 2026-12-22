import { and, eq, exists, inArray, not, or, type SQL } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  itemTable,
  type PlanningReason,
  planningActionTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  siteTable,
  taskTable,
  unitTable,
  workOrderTable,
} from "../database/schema";
import { addDays, isoWeek, mondayOf } from "./dates";
import { type PlanRow, plan } from "./engine";
import { loadPlanFacts } from "./load";
import { MAX_GRID_WEEKS, MAX_ROWS } from "./types";

/** The projects whose orders a person gets neither to see nor to decide on. */
export type ProjectSight = {
  hiddenProjectIds: readonly string[];
  /** Projects they see, where their role reads no work orders. */
  noWorkOrderProjectIds: readonly string[];
};

/** What the reader may see of the records behind the numbers. */
export type PlanningReader = ProjectSight & {
  workspaceId: string;
  salesOrders: boolean;
  purchaseOrders: boolean;
};

const blindWork = (sight: ProjectSight) => [
  ...new Set([...sight.hiddenProjectIds, ...sight.noWorkOrderProjectIds]),
];

/**
 * Of these work order and purchase order line ids, the ones whose order is
 * in a project the reader can't see.
 */
export async function hiddenOrders(
  sight: ProjectSight,
  ids: readonly string[],
): Promise<Set<string>> {
  const asked = [...new Set(ids)];
  const work = blindWork(sight);
  if (asked.length === 0 || work.length === 0) return new Set();
  const [orders, lines] = await Promise.all([
    db
      .select({ id: workOrderTable.id })
      .from(workOrderTable)
      .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
      .where(
        and(
          inArray(workOrderTable.id, asked),
          inArray(taskTable.projectId, work),
        ),
      ),
    sight.hiddenProjectIds.length > 0
      ? db
          .select({ id: purchaseOrderLineTable.id })
          .from(purchaseOrderLineTable)
          .innerJoin(
            purchaseOrderTable,
            eq(purchaseOrderTable.id, purchaseOrderLineTable.orderId),
          )
          .where(
            and(
              inArray(purchaseOrderLineTable.id, asked),
              inArray(purchaseOrderTable.projectId, [
                ...sight.hiddenProjectIds,
              ]),
            ),
          )
      : [],
  ]);
  return new Set([...orders, ...lines].map((row) => row.id));
}

/**
 * Worklist lines about an order in a project the reader can't see are not
 * theirs: neither listed, counted, applied nor dismissed.
 */
export function visibleAction(sight: ProjectSight): SQL | undefined {
  const work = blindWork(sight);
  if (work.length === 0) return undefined;
  return not(
    or(
      exists(
        db
          .select({ id: workOrderTable.id })
          .from(workOrderTable)
          .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
          .where(
            and(
              eq(workOrderTable.id, planningActionTable.workOrderId),
              inArray(taskTable.projectId, work),
            ),
          ),
      ),
      sight.hiddenProjectIds.length > 0
        ? exists(
            db
              .select({ id: purchaseOrderLineTable.id })
              .from(purchaseOrderLineTable)
              .innerJoin(
                purchaseOrderTable,
                eq(purchaseOrderTable.id, purchaseOrderLineTable.orderId),
              )
              .where(
                and(
                  eq(
                    purchaseOrderLineTable.id,
                    planningActionTable.purchaseOrderLineId,
                  ),
                  inArray(purchaseOrderTable.projectId, [
                    ...sight.hiddenProjectIds,
                  ]),
                ),
              ),
          )
        : undefined,
    ) as SQL,
  );
}

const inProjects = (type: unknown) =>
  type === "work_order" || type === "purchase_order_line";

/** The order a suggestion's reason names that may be in a hidden project. */
export function reasonOrders(reason: PlanningReason | null): string[] {
  const sourceId = reason?.params.sourceId;
  return inProjects(reason?.params.sourceType) && typeof sourceId === "string"
    ? [sourceId]
    : [];
}

/** A reason whose source the reader may not open keeps the numbers only. */
export function maskReason(
  reader: PlanningReader,
  hidden: ReadonlySet<string>,
  reason: PlanningReason | null,
): PlanningReason | null {
  if (!reason) return null;
  const { sourceType } = reason.params;
  const blind =
    (sourceType === "sales_order" && !reader.salesOrders) ||
    (sourceType === "purchase_order_line" && !reader.purchaseOrders) ||
    reasonOrders(reason).some((id) => hidden.has(id));
  return blind
    ? { ...reason, params: { ...reason.params, source: "", sourceId: null } }
    : reason;
}

/** A source the reader may not open keeps its kind and loses its name. */
export function maskSource<
  T extends { type: string; id: string | null; label: string },
>(reader: PlanningReader, hidden: ReadonlySet<string>, source: T): T {
  const blind =
    (source.type === "sales_order" && !reader.salesOrders) ||
    (source.type === "purchase_order_line" && !reader.purchaseOrders) ||
    (inProjects(source.type) && source.id !== null && hidden.has(source.id));
  return blind ? { ...source, id: null, label: "" } : source;
}

// The planning grids: per item and site, week by week, what is needed, what
// comes, what is planned and what stock that leaves. They read the planned
// orders as they are (nothing new is suggested), so the grid and the
// worklist agree until the next run.

export type GridQuery = {
  kind: "make" | "buy";
  siteId?: string;
  weeks?: number;
  q?: string;
  /** Only rows with a shortage or a suggestion. */
  attention?: boolean;
};

const n = (value: number) => (Math.round(value * 1e6) / 1e6).toString();

async function projection(workspaceId: string) {
  const loaded = await loadPlanFacts(db, workspaceId, { keepAllPlanned: true });
  return { loaded, result: plan(loaded.facts, { suggest: false }) };
}

async function labels(workspaceId: string, rows: readonly PlanRow[]) {
  const itemIds = [...new Set(rows.map((row) => row.itemId))];
  const siteIds = [...new Set(rows.map((row) => row.siteId))];
  const [items, sites] = await Promise.all([
    itemIds.length > 0
      ? db
          .select({
            id: itemTable.id,
            number: itemTable.number,
            revision: itemTable.revision,
            name: itemTable.name,
            unit: unitTable.code,
          })
          .from(itemTable)
          .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
          .where(
            and(
              eq(itemTable.workspaceId, workspaceId),
              inArray(itemTable.id, itemIds),
            ),
          )
      : [],
    siteIds.length > 0
      ? db
          .select({ id: siteTable.id, name: siteTable.name })
          .from(siteTable)
          .where(inArray(siteTable.id, siteIds))
      : [],
  ]);
  return {
    items: new Map(items.map((row) => [row.id, row])),
    sites: new Map(sites.map((row) => [row.id, row])),
  };
}

export async function readGrid(workspaceId: string, query: GridQuery) {
  const { loaded, result } = await projection(workspaceId);
  const weeks = Math.min(
    query.weeks ?? 12,
    MAX_GRID_WEEKS,
    loaded.facts.horizonWeeks,
  );
  const week0 = mondayOf(loaded.facts.today);
  const q = query.q?.trim().toLowerCase();
  const names = await labels(workspaceId, result.rows);
  const rows = result.rows
    .filter((row) => {
      const item = loaded.facts.items.get(row.itemId);
      if (!item || (item.supply === "make") !== (query.kind === "make")) {
        return false;
      }
      if (query.siteId && row.siteId !== query.siteId) return false;
      const label = names.items.get(row.itemId);
      if (
        q &&
        !label?.number.toLowerCase().includes(q) &&
        !label?.name.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (query.attention) {
        return (
          row.shortWeek !== null ||
          row.planned.length > 0 ||
          row.buckets
            .slice(0, weeks)
            .some((b) => b.projected < row.floor - 1e-9)
        );
      }
      return true;
    })
    .sort((a, b) => {
      const left = names.items.get(a.itemId)?.number ?? "";
      const right = names.items.get(b.itemId)?.number ?? "";
      return (
        (a.latestOrderDate ?? "9999").localeCompare(
          b.latestOrderDate ?? "9999",
        ) ||
        left.localeCompare(right) ||
        a.siteId.localeCompare(b.siteId)
      );
    });
  return {
    today: loaded.facts.today,
    weeks: Array.from({ length: weeks }, (_, index) => {
      const week = addDays(week0, index * 7);
      return { week, number: isoWeek(week) };
    }),
    rows: rows.slice(0, MAX_ROWS).map((row) => {
      const item = names.items.get(row.itemId);
      return {
        item: {
          id: row.itemId,
          number: item?.number ?? "",
          revision: item?.revision ?? "",
          name: item?.name ?? "",
          unit: item?.unit ?? "",
        },
        site: { id: row.siteId, name: names.sites.get(row.siteId)?.name ?? "" },
        level: row.level,
        onHand: n(row.onHand),
        safetyStock: n(row.floor),
        shortWeek: row.shortWeek,
        latestOrderDate: row.latestOrderDate,
        cells: row.buckets.slice(0, weeks).map((bucket) => ({
          week: bucket.week,
          demand: n(bucket.demand),
          supply: n(bucket.supply),
          planned: n(bucket.planned),
          projected: n(bucket.projected),
        })),
      };
    }),
    more: rows.length > MAX_ROWS,
  };
}

/** Where one cell's numbers come from: each demand, receipt and planned order. */
export async function readCell(
  reader: PlanningReader,
  input: { itemId: string; siteId: string; week: string },
) {
  const { workspaceId } = reader;
  const { loaded, result } = await projection(workspaceId);
  const row = result.rows.find(
    (one) => one.itemId === input.itemId && one.siteId === input.siteId,
  );
  if (!loaded.facts.items.has(input.itemId)) {
    throw new HTTPException(404, { message: "Item not found" });
  }
  const week = mondayOf(input.week);
  const end = addDays(week, 6);
  const today = loaded.facts.today;
  const week0 = mondayOf(today);
  // Week one also holds what is late.
  const inWeek = (day: string) =>
    week === week0 ? day <= end : day >= week && day <= end;
  const bucket = row?.buckets.find((one) => one.week === week);
  const hidden = await hiddenOrders(
    reader,
    [...(row?.demand ?? []), ...(row?.supply ?? [])].flatMap((one) =>
      inProjects(one.source.type) && one.source.id ? [one.source.id] : [],
    ),
  );
  const shown = (source: {
    type: string;
    id: string | null;
    label: string;
    draft?: boolean;
  }) => maskSource(reader, hidden, source);
  return {
    week,
    number: isoWeek(week),
    projected: bucket ? n(bucket.projected) : null,
    demand: (row?.demand ?? [])
      .filter((one) => inWeek(one.day))
      .map((one) => ({
        ...shown(one.source),
        day: one.day,
        quantity: n(one.quantity),
      })),
    supply: (row?.supply ?? [])
      .filter((one) => inWeek(one.day))
      .map((one) => ({
        ...shown(one.source),
        day: one.day,
        quantity: n(one.quantity),
      })),
    planned: (row?.planned ?? [])
      .filter((one) => inWeek(one.dueDate))
      .map((one) => ({
        id: one.keptId,
        kind: one.kind,
        dueDate: one.dueDate,
        releaseDate: one.releaseDate,
        quantity: n(one.quantity),
      })),
  };
}
