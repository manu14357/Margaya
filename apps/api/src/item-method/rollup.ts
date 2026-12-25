import { and, desc, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { currencyDecimals } from "../costing/money";
import { getCostingSettings } from "../costing/settings";
import db from "../database";
import {
  costRateTable,
  itemCostRollupTable,
  itemMethodLineTable,
  itemMethodOperationTable,
  itemMethodTable,
  itemTable,
  processWorkCenterTable,
  workCenterTable,
  workspaceTable,
} from "../database/schema";
import { todayInTimezone } from "../utils/zoned-date";
import { itemCostsIn } from "../work-order-cost/estimate";
import {
  changeDraftsOf,
  defaultMethodOf,
  defaultMethodsOf,
  quantityPer,
} from "./explode";
import {
  computeRollup,
  type RollupItem,
  type RollupMethod,
  resolveOperationRates,
} from "./rollup-math";
import {
  DEFAULT_EXPLODE_DEPTH,
  DEFAULT_EXPLODE_NODES,
  type Executor,
  ITEM_NOT_FOUND,
  METHOD_NOT_FOUND,
  ROLLUP_NOT_FOUND,
} from "./types";

// Runs the report-only roll-up and saves a snapshot per run, so every run
// can be read again later. It reads the Costing app's `cost_rate` rows
// valid today in the workspace's time zone. It never writes an item cost,
// and no amount leaves through events, sockets, webhooks or MCP: reads need
// cost:read.

const MAX_ASSUMED = 1000;
const MAX_MINOR = 1e13;

export type AssumedCost = { itemId: string; unitCostMinor: number };

// Exported for the quote cost roll-up (finance/quote-cost.ts).
// `executor` is the caller's transaction, so it never waits for a second
// connection while it holds one; its queries run one after the other.
export async function loadTree(
  rootMethodId: string,
  changeId: string | null,
  executor: Executor = db,
) {
  const methods = new Map<string, RollupMethod>();
  const itemIds = new Set<string>();
  let frontier = [rootMethodId];
  for (
    let level = 0;
    frontier.length > 0 && level <= DEFAULT_EXPLODE_DEPTH;
    level++
  ) {
    const fresh = frontier.filter((id) => !methods.has(id));
    if (fresh.length === 0) break;
    const heads = await executor
      .select({
        id: itemMethodTable.id,
        itemId: itemMethodTable.itemId,
        version: itemMethodTable.version,
      })
      .from(itemMethodTable)
      .where(inArray(itemMethodTable.id, fresh));
    const lines = await executor
      .select()
      .from(itemMethodLineTable)
      .where(inArray(itemMethodLineTable.methodId, fresh));
    const operations = await executor
      .select()
      .from(itemMethodOperationTable)
      .where(inArray(itemMethodOperationTable.methodId, fresh));
    // The same choice as the exploded BOM: this change request's drafts,
    // then the version the line points at, then the default method.
    const made = lines.filter(
      (line) => line.lineType === "sub_assembly" || line.lineType === "kit",
    );
    const defaults = await defaultMethodsOf(
      [
        ...new Set(
          made
            .filter((line) => line.componentMethodId === null)
            .map((line) => line.componentItemId),
        ),
      ],
      executor,
    );
    const preferred = changeId
      ? await changeDraftsOf(
          changeId,
          [...new Set(made.map((line) => line.componentItemId))],
          executor,
        )
      : new Map<string, { id: string }>();
    const next: string[] = [];
    for (const head of heads) {
      itemIds.add(head.itemId);
      const own = lines
        .filter((line) => line.methodId === head.id)
        .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
      methods.set(head.id, {
        id: head.id,
        itemId: head.itemId,
        version: head.version,
        lines: own.map((line) => {
          const made =
            line.lineType === "sub_assembly" || line.lineType === "kit";
          const componentMethodId = made
            ? (preferred.get(line.componentItemId)?.id ??
              line.componentMethodId ??
              defaults.get(line.componentItemId)?.id ??
              null)
            : null;
          if (componentMethodId) next.push(componentMethodId);
          itemIds.add(line.componentItemId);
          return {
            id: line.id,
            componentItemId: line.componentItemId,
            componentMethodId,
            quantityPer: Number(
              quantityPer({
                quantity: String(line.quantity),
                conversionFactor:
                  line.conversionFactor === null
                    ? null
                    : String(line.conversionFactor),
              }),
            ),
            scrapPercent: Number(line.scrapPercent),
          };
        }),
        operations: operations
          .filter((op) => op.methodId === head.id)
          .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
          .map((op) => ({
            id: op.id,
            name: op.name,
            setupMinutes: Number(op.setupMinutes),
            runMinutes: Number(op.runMinutes),
            workCenterId: op.workCenterId,
            processId: op.processId,
          })),
      });
    }
    frontier = next;
  }
  const items = new Map<string, RollupItem>();
  if (itemIds.size > 0) {
    const rows = await executor
      .select({
        id: itemTable.id,
        number: itemTable.number,
        revision: itemTable.revision,
        name: itemTable.name,
      })
      .from(itemTable)
      .where(inArray(itemTable.id, [...itemIds]));
    for (const row of rows) items.set(row.id, row);
  }
  return { methods, items };
}

export async function loadRates(
  workspaceId: string,
  date: string,
  executor: Executor = db,
) {
  const rows = await executor
    .select({
      kind: costRateTable.kind,
      subjectType: costRateTable.subjectType,
      subjectId: costRateTable.subjectId,
      rateMinor: costRateTable.rateMinor,
      validFrom: costRateTable.validFrom,
    })
    .from(costRateTable)
    .where(
      and(
        eq(costRateTable.workspaceId, workspaceId),
        inArray(costRateTable.kind, ["labour", "machine", "overhead"]),
        inArray(costRateTable.subjectType, ["work_center", "default"]),
        lte(costRateTable.validFrom, date),
        or(isNull(costRateTable.validTo), gte(costRateTable.validTo, date)),
      ),
    );
  type Kind = "labour" | "machine" | "overhead";
  // The latest start wins when several rates are in force.
  const latest = new Map<string, { rate: number; from: string }>();
  for (const row of rows) {
    const key = `${row.subjectType}:${row.subjectId}:${row.kind}`;
    const seen = latest.get(key);
    if (!seen || row.validFrom > seen.from) {
      latest.set(key, { rate: row.rateMinor, from: row.validFrom });
    }
  }
  const byWorkCenter = new Map<string, Partial<Record<Kind, number>>>();
  const defaults: Partial<Record<Kind, number>> = {};
  for (const [key, { rate }] of latest) {
    const [subjectType, subjectId, kind] = key.split(":") as [
      string,
      string,
      Kind,
    ];
    if (subjectType === "default") {
      defaults[kind] = rate;
    } else {
      const own = byWorkCenter.get(subjectId) ?? {};
      own[kind] = rate;
      byWorkCenter.set(subjectId, own);
    }
  }
  const links = await executor
    .select({
      processId: processWorkCenterTable.processId,
      workCenterId: processWorkCenterTable.workCenterId,
    })
    .from(processWorkCenterTable)
    .innerJoin(
      workCenterTable,
      eq(workCenterTable.id, processWorkCenterTable.workCenterId),
    )
    .where(
      and(
        eq(workCenterTable.workspaceId, workspaceId),
        eq(workCenterTable.active, true),
      ),
    );
  const processWorkCenters = new Map<string, string[]>();
  for (const link of links) {
    const list = processWorkCenters.get(link.processId) ?? [];
    list.push(link.workCenterId);
    processWorkCenters.set(link.processId, list);
  }
  return { byWorkCenter, processWorkCenters, defaults };
}

async function previousAssumed(itemId: string) {
  const [last] = await db
    .select({ detail: itemCostRollupTable.detail })
    .from(itemCostRollupTable)
    .where(eq(itemCostRollupTable.itemId, itemId))
    .orderBy(desc(itemCostRollupTable.ranAt))
    .limit(1);
  const saved = (last?.detail as { assumedCosts?: AssumedCost[] } | undefined)
    ?.assumedCosts;
  return Array.isArray(saved) ? saved : [];
}

const fixed = (value: number) => (Math.round(value * 10000) / 10000).toFixed(4);

export async function runRollup(input: {
  itemId: string;
  actorId: string;
  methodId?: string | null;
  lotSize?: number;
  /** Replaces the assumptions; left out, the last run's are reused. */
  assumedCosts?: AssumedCost[] | null;
}) {
  const [item] = await db
    .select({ id: itemTable.id, workspaceId: itemTable.workspaceId })
    .from(itemTable)
    .where(eq(itemTable.id, input.itemId))
    .limit(1);
  if (!item) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  let method = null as { id: string; version: number } | null;
  let changeId: string | null = null;
  if (input.methodId) {
    const [row] = await db
      .select({
        id: itemMethodTable.id,
        version: itemMethodTable.version,
        status: itemMethodTable.status,
        changeId: itemMethodTable.changeId,
      })
      .from(itemMethodTable)
      .where(
        and(
          eq(itemMethodTable.id, input.methodId),
          eq(itemMethodTable.itemId, item.id),
        ),
      )
      .limit(1);
    if (!row) throw new HTTPException(404, { message: METHOD_NOT_FOUND });
    method = row;
    changeId = row.status === "draft" ? row.changeId : null;
  } else {
    method = await defaultMethodOf(item.id);
  }
  if (!method) {
    throw new HTTPException(422, {
      message: "The item has no active or draft method to roll up",
    });
  }
  const lotSize = input.lotSize ?? 1;
  if (!(lotSize > 0) || lotSize > 1e9) {
    throw new HTTPException(422, { message: "lotSize: Must be above zero" });
  }
  const assumed = input.assumedCosts ?? (await previousAssumed(item.id));
  if (assumed.length > MAX_ASSUMED) {
    throw new HTTPException(422, {
      message: `assumedCosts: At most ${MAX_ASSUMED} entries`,
    });
  }
  for (const entry of assumed) {
    if (
      !Number.isFinite(entry.unitCostMinor) ||
      entry.unitCostMinor < 0 ||
      entry.unitCostMinor > MAX_MINOR
    ) {
      throw new HTTPException(422, {
        message: "assumedCosts: A cost must be zero or more",
      });
    }
  }

  const [workspace] = await db
    .select({ timezone: workspaceTable.timezone })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, item.workspaceId))
    .limit(1);
  const rateDate = todayInTimezone(workspace?.timezone ?? "UTC");
  const [{ methods, items }, rateTables, settings] = await Promise.all([
    loadTree(method.id, changeId),
    loadRates(item.workspaceId, rateDate),
    getCostingSettings(item.workspaceId),
  ]);
  // Assumptions only for items of this workspace's tree.
  const assumedCosts = new Map(
    assumed
      .filter((entry) => items.has(entry.itemId))
      .map((entry) => [entry.itemId, entry.unitCostMinor]),
  );
  const known = await itemCostsIn(
    db,
    item.workspaceId,
    [...items.keys()],
    settings.currency,
  );
  const scale = 10 ** currencyDecimals(settings.currency);
  const result = computeRollup({
    rootItemId: item.id,
    rootMethodId: method.id,
    lotSize,
    methods,
    items,
    ratesFor: (operation) => resolveOperationRates(operation, rateTables),
    assumedCosts,
    itemCosts: new Map(
      [...known].map(([id, cost]) => [id, Number(cost) * scale]),
    ),
    maxNodes: DEFAULT_EXPLODE_NODES,
    maxDepth: DEFAULT_EXPLODE_DEPTH,
  });
  const [row] = await db
    .insert(itemCostRollupTable)
    .values({
      workspaceId: item.workspaceId,
      itemId: item.id,
      methodId: method.id,
      methodVersion: method.version,
      lotSize: String(lotSize),
      currency: settings.currency,
      rateDate,
      materialMinor: fixed(result.perUnit.material),
      labourMinor: fixed(result.perUnit.labour),
      machineMinor: fixed(result.perUnit.machine),
      overheadMinor: fixed(result.perUnit.overhead),
      totalMinor: fixed(result.perUnit.total),
      detail: {
        nodes: result.nodes,
        operations: result.operations,
        missingCosts: result.missingCosts,
        missingRates: result.missingRates,
        assumedCosts: [...assumedCosts].map(([itemId, unitCostMinor]) => ({
          itemId,
          unitCostMinor,
        })),
        truncated: result.truncated,
      },
      ranBy: input.actorId,
    })
    .returning();
  if (!row) throw new HTTPException(500, { message: "Roll-up not saved" });
  return shapeRollup(row);
}

type RollupRow = typeof itemCostRollupTable.$inferSelect;

export function shapeRollup(row: RollupRow) {
  const detail = row.detail as Record<string, unknown>;
  return {
    id: row.id,
    itemId: row.itemId,
    methodId: row.methodId,
    methodVersion: row.methodVersion,
    lotSize: Number(row.lotSize),
    currency: row.currency,
    rateDate: row.rateDate,
    materialMinor: Number(row.materialMinor),
    labourMinor: Number(row.labourMinor),
    machineMinor: Number(row.machineMinor),
    overheadMinor: Number(row.overheadMinor),
    totalMinor: Number(row.totalMinor),
    detail: {
      nodes: (detail.nodes ?? []) as unknown[],
      operations: (detail.operations ?? []) as unknown[],
      missingCosts: (detail.missingCosts ?? []) as unknown[],
      missingRates: (detail.missingRates ?? []) as unknown[],
      assumedCosts: (detail.assumedCosts ?? []) as unknown[],
      truncated: detail.truncated === true,
    },
    ranBy: row.ranBy,
    ranAt: row.ranAt,
  };
}

/** The runs of an item, newest first, without the per-node detail. */
export async function listRollups(itemId: string, limit = 50) {
  const rows = await db
    .select()
    .from(itemCostRollupTable)
    .where(eq(itemCostRollupTable.itemId, itemId))
    .orderBy(desc(itemCostRollupTable.ranAt))
    .limit(limit);
  return rows.map((row) => {
    const { detail: _detail, ...summary } = shapeRollup(row);
    return summary;
  });
}

export async function getRollup(rollupId: string) {
  const [row] = await db
    .select()
    .from(itemCostRollupTable)
    .where(eq(itemCostRollupTable.id, rollupId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: ROLLUP_NOT_FOUND });
  return shapeRollup(row);
}
