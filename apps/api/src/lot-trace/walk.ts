import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import {
  inventoryDocumentTable,
  inventoryLedgerTable,
  type LotLinkKind,
  lotLinkTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";

// Walks from lots to what they were made from (up) or went into (down).
//
// Two sources: the links people or the floor stated (split, merge, a lot
// built into one unit), and what work orders issued and received, summed
// from the stock ledger, so a void or a return takes itself out. An order
// stands between its material and its output as a node of its own: every lot
// it used is a parent of every lot it made. Material whose whole quantity
// was built into named units goes to those units only.
//
// The walk is breadth first, level by level, and says when it stopped early.

export type TraceDirection = "up" | "down";

export type TraceLimits = {
  /** Steps from lot to lot. */
  depth: number;
  lots: number;
};

export type TraceLink =
  | { kind: LotLinkKind; fromLotId: string; toLotId: string; quantity: string }
  | { kind: "issued"; lotId: string; orderId: string; quantity: string }
  | { kind: "made"; orderId: string; lotId: string; quantity: string };

export type Walk = {
  /** Lot id to steps from the nearest starting lot, which is 0. */
  lots: Map<string, number>;
  orderIds: Set<string>;
  links: TraceLink[];
  /** Why it stopped before the end, or null. */
  stopped: "depth" | "size" | null;
};

const ids = (rows: Iterable<string>) => [...new Set(rows)];
const docs = inventoryDocumentTable;
const ledger = inventoryLedgerTable;

type OrderLot = {
  orderId: string;
  lotId: string;
  role: "issued" | "made";
  quantity: string;
};

/** What orders used and made, net of returns, voids and corrections. */
async function orderLots(
  executor: Executor,
  workspaceId: string,
  by: { orderIds: string[] } | { lotIds: string[]; role: OrderLot["role"] },
): Promise<OrderLot[]> {
  if ("orderIds" in by ? by.orderIds.length === 0 : by.lotIds.length === 0) {
    return [];
  }
  const rows = await executor
    .select({
      orderId: docs.sourceId,
      lotId: ledger.lotId,
      kind: docs.kind,
      quantity: sql<string>`sum(${ledger.quantity})`,
    })
    .from(ledger)
    .innerJoin(docs, eq(docs.id, ledger.documentId))
    .where(
      and(
        eq(ledger.workspaceId, workspaceId),
        eq(docs.workspaceId, workspaceId),
        eq(docs.sourceType, "work_order"),
        isNotNull(ledger.lotId),
        "orderIds" in by
          ? and(
              inArray(docs.sourceId, by.orderIds),
              inArray(docs.kind, ["issue", "receipt"]),
            )
          : and(
              inArray(ledger.lotId, by.lotIds),
              eq(docs.kind, by.role === "made" ? "receipt" : "issue"),
            ),
      ),
    )
    .groupBy(docs.sourceId, ledger.lotId, docs.kind);
  return rows.flatMap(({ orderId, lotId, kind, quantity }) => {
    const role = kind === "issue" ? ("issued" as const) : ("made" as const);
    const net = addDecimal(quantity, "0");
    const used = role === "issued" ? net.replace(/^-/, "") : net;
    // Issues are negative rows, output positive ones.
    const counts = compareDecimal(net, "0") === (role === "issued" ? -1 : 1);
    return orderId && lotId && counts
      ? [{ orderId, lotId, role, quantity: used }]
      : [];
  });
}

type LinkRow = {
  kind: LotLinkKind;
  fromLotId: string;
  toLotId: string;
  quantity: string;
  workOrderId: string | null;
};

function selectLinks(executor: Executor) {
  return executor
    .select({
      kind: lotLinkTable.kind,
      fromLotId: lotLinkTable.parentLotId,
      toLotId: lotLinkTable.childLotId,
      quantity: lotLinkTable.quantity,
      workOrderId: lotLinkTable.workOrderId,
    })
    .from(lotLinkTable);
}

/** How much of each issued lot was built into named units, per order. */
async function builtIntoUnits(
  executor: Executor,
  workspaceId: string,
  orderIds: string[],
): Promise<Map<string, string>> {
  if (orderIds.length === 0) return new Map();
  const rows = await executor
    .select({
      orderId: lotLinkTable.workOrderId,
      lotId: lotLinkTable.parentLotId,
      quantity: sql<string>`sum(${lotLinkTable.quantity})`,
    })
    .from(lotLinkTable)
    .where(
      and(
        eq(lotLinkTable.workspaceId, workspaceId),
        eq(lotLinkTable.kind, "consumed"),
        inArray(lotLinkTable.workOrderId, orderIds),
        isNull(lotLinkTable.undoneAt),
      ),
    )
    .groupBy(lotLinkTable.workOrderId, lotLinkTable.parentLotId);
  return new Map(
    rows.map((row) => [`${row.orderId}|${row.lotId}`, row.quantity]),
  );
}

/** One step from `lotIds`: the links found and the orders passed. */
async function step(
  executor: Executor,
  workspaceId: string,
  lotIds: string[],
  direction: TraceDirection,
  seenOrders: ReadonlySet<string>,
) {
  const named: LinkRow[] = await selectLinks(executor).where(
    and(
      eq(lotLinkTable.workspaceId, workspaceId),
      isNull(lotLinkTable.undoneAt),
      inArray(
        direction === "down"
          ? lotLinkTable.parentLotId
          : lotLinkTable.childLotId,
        lotIds,
      ),
    ),
  );
  const near = direction === "down" ? "issued" : "made";
  const touched = await orderLots(executor, workspaceId, {
    lotIds,
    role: near,
  });
  const orderIds = ids(touched.map((row) => row.orderId));
  const inUnits = await builtIntoUnits(executor, workspaceId, orderIds);
  const open = (row: OrderLot) =>
    compareDecimal(
      inUnits.get(`${row.orderId}|${row.lotId}`) ?? "0",
      row.quantity,
    ) < 0;
  const links: TraceLink[] = named.map(({ workOrderId: _, ...link }) => ({
    ...link,
    quantity: addDecimal(link.quantity, "0"),
  }));
  const reached = named.map((link) =>
    direction === "down" ? link.toLotId : link.fromLotId,
  );
  const passed = direction === "down" ? touched.filter(open) : touched;
  links.push(...passed.map(orderLink));
  const toOpen = ids(passed.map((row) => row.orderId)).filter(
    (id) => !seenOrders.has(id),
  );
  const far = (
    await orderLots(executor, workspaceId, { orderIds: toOpen })
  ).filter((row) => row.role !== near && (row.role === "made" || open(row)));
  links.push(...far.map(orderLink));
  reached.push(...far.map((row) => row.lotId));
  return {
    links,
    orderIds: ids(passed.map((row) => row.orderId)),
    reached: ids(reached),
  };
}

const orderLink = ({ role, ...row }: OrderLot): TraceLink => ({
  kind: role,
  ...row,
});

export async function walkLots(
  executor: Executor,
  input: {
    workspaceId: string;
    lotIds: readonly string[];
    direction: TraceDirection;
    limits: TraceLimits;
  },
): Promise<Walk> {
  const { workspaceId, direction, limits } = input;
  const roots = ids(input.lotIds);
  const lots = new Map(roots.map((id) => [id, 0]));
  const orderIds = new Set<string>();
  const links = new Map<string, TraceLink>();
  let frontier = roots;
  let stopped: Walk["stopped"] = null;
  for (let depth = 1; frontier.length > 0; depth += 1) {
    const found = await step(
      executor,
      workspaceId,
      frontier,
      direction,
      orderIds,
    );
    const fresh = found.reached.filter((id) => !lots.has(id)).sort();
    if (fresh.length > 0 && depth > limits.depth) {
      stopped = "depth";
      break;
    }
    const room = limits.lots - lots.size;
    if (fresh.length > room) stopped = "size";
    frontier = fresh.slice(0, Math.max(room, 0));
    for (const id of frontier) lots.set(id, depth);
    for (const id of found.orderIds) orderIds.add(id);
    for (const link of found.links) {
      // Links to lots beyond the limit would point at nothing.
      const known =
        "fromLotId" in link
          ? lots.has(link.fromLotId) && lots.has(link.toLotId)
          : lots.has(link.lotId);
      if (known) links.set(JSON.stringify(link), link);
    }
    if (stopped) break;
  }
  return { lots, orderIds, links: [...links.values()], stopped };
}
