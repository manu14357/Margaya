import { addDecimal } from "@margaya/apps";
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryBalanceTable,
  type LotRecallStatus,
  lotHoldTable,
  lotRecallLotTable,
  lotRecallTable,
  lotTable,
  registerItemTable,
  siteTable,
  userTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { decodeCursor, encodeCursor } from "../inventory-stock/cursor";
import { holdLots, releaseHoldsOf } from "../lot/holds";
import {
  publishLotsChange,
  recordEvent,
  takeNextNumber,
} from "../lot/platform";
import { LOT_NOT_FOUND } from "../lot/queries";
import type { LotReader } from "../lot/reader";
import {
  LOT_EVENTS,
  RECALL_RECORD_TYPE,
  RECALL_SEQUENCE_KEY,
} from "../lot/types";
import { diffFields } from "../record-event";
import {
  createTaskFromRecord,
  listTasksForRecord,
} from "../record-link/service";
import { escapeLikePattern } from "../search/like-pattern";
import type { CellValue } from "../task-export/encoders/cell";
import {
  assertTransition,
  defineStatusMachine,
  allowedActions as machineActions,
  type PostingContext,
  withSafePosting,
} from "../utils/posting";
import {
  describeWalk,
  partnersOf,
  TRACE_CSV_HEADERS,
  type Traced,
  traceRows,
} from "./trace";
import { type Walk, walkLots } from "./walk";

// Recalls: the suspect lots somebody names and everything made from them,
// frozen as found, held if asked, with a task that tracks the work. Opening
// one never moves or deletes stock. Lots made later from the same ones are
// counted on the recall's page and added by looking again.

/** Far more than any screen shows, so a recall rarely stops early. */
export const RECALL_LIMITS = { depth: 50, lots: 5_000 } as const;
const SHOWN = 500;
export const RECALL_NOT_FOUND = "Recall not found";

const recallMachine = defineStatusMachine<
  LotRecallStatus,
  "edit" | "look_again" | "close" | "reopen"
>({
  name: "lot_recall",
  states: ["open", "closed"],
  actions: {
    edit: { from: ["open"], to: "open" },
    look_again: { from: ["open"], to: "open" },
    close: { from: ["open"], to: "closed" },
    reopen: { from: ["closed"], to: "open" },
  },
});

export type RecallEvent = {
  workspaceId: string;
  userId: string | null;
  recallId: string;
  number: string;
  title: string;
  status: LotRecallStatus;
  lots: number;
};

const down = (executor: Executor, workspaceId: string, lotIds: string[]) =>
  walkLots(executor, {
    workspaceId,
    lotIds,
    direction: "down",
    limits: RECALL_LIMITS,
  });

const PER_QUERY = 1_000;

/** What a trace means for a recall, cut to what a screen shows. */
async function summarize(reader: LotReader, walk: Walk) {
  const traced = await describeWalk(
    db,
    reader,
    walk,
    "down",
    RECALL_LIMITS.lots,
  );
  const has = (value: string | null) => Number(value ?? 0) > 0;
  return {
    totals: {
      lots: traced.lots.length,
      inStock: reader.stock
        ? traced.lots.filter((lot) => has(lot.onHand)).length
        : null,
      unavailable: traced.lots.filter((lot) => lot.status !== "available")
        .length,
      shipped: traced.documents
        ? new Set(traced.documents.map((document) => document.lotId)).size
        : null,
    },
    partners: traced.documents ? partnersOf(traced.documents) : null,
    traced,
  };
}

const cut = (traced: Traced) => ({
  lots: traced.lots.slice(0, SHOWN),
  orders: traced.orders.slice(0, SHOWN),
  documents: traced.documents?.slice(0, SHOWN) ?? null,
  stopped: traced.stopped,
  cut:
    traced.lots.length > SHOWN ||
    traced.orders.length > SHOWN ||
    (traced.documents?.length ?? 0) > SHOWN,
});

async function assertLots(
  executor: Executor,
  workspaceId: string,
  lotIds: string[],
) {
  const rows = await executor
    .select({ id: lotTable.id })
    .from(lotTable)
    .where(
      and(eq(lotTable.workspaceId, workspaceId), inArray(lotTable.id, lotIds)),
    );
  if (rows.length !== lotIds.length) {
    throw new HTTPException(404, { message: LOT_NOT_FOUND });
  }
}

/** What a recall of these lots would reach. Writes nothing. */
export async function previewRecall(reader: LotReader, lotIds: string[]) {
  const roots = [...new Set(lotIds)];
  await assertLots(db, reader.workspaceId, roots);
  const { traced, ...rest } = await summarize(
    reader,
    await down(db, reader.workspaceId, roots),
  );
  return { ...rest, ...cut(traced) };
}

async function addLots(
  context: PostingContext,
  input: { workspaceId: string; recallId: string; walk: Walk },
): Promise<string[]> {
  const rows = [...input.walk.lots].map(([lotId, depth]) => ({
    recallId: input.recallId,
    workspaceId: input.workspaceId,
    lotId,
    depth,
    root: depth === 0,
  }));
  const added: string[] = [];
  for (let start = 0; start < rows.length; start += PER_QUERY) {
    const written = await context.tx
      .insert(lotRecallLotTable)
      .values(rows.slice(start, start + PER_QUERY))
      .onConflictDoNothing()
      .returning({ lotId: lotRecallLotTable.lotId });
    added.push(...written.map((row) => row.lotId));
  }
  return added;
}

const holdReason = (recall: { number: string; title: string }) =>
  `${recall.number}: ${recall.title}`;

export async function openRecall(input: {
  workspaceId: string;
  userId: string;
  lotIds: string[];
  title: string;
  reason: string;
  /** Hold every lot found. */
  hold: boolean;
  /** Where its task goes; the caller may create tasks there. Null: none. */
  projectId: string | null;
  idempotencyKey?: string | null;
}): Promise<{ id: string; number: string; taskCreated: boolean }> {
  const { workspaceId, userId, title, reason } = input;
  const roots = [...new Set(input.lotIds)].sort();
  const { result, replayed } = await withSafePosting(
    {
      workspaceId,
      userId,
      scope: "lots.recall_open",
      recordType: RECALL_RECORD_TYPE,
      recordId: roots[0] ?? "",
      idempotencyKey: input.idempotencyKey,
      lock: async (tx) => {
        await assertLots(tx, workspaceId, roots);
        return true;
      },
      notFoundMessage: LOT_NOT_FOUND,
    },
    async (_found, context) => {
      const { tx, afterCommit } = context;
      const number = await takeNextNumber(tx, {
        workspaceId,
        sequenceKey: RECALL_SEQUENCE_KEY,
      });
      const [recall] = await tx
        .insert(lotRecallTable)
        .values({ workspaceId, number, title, reason, createdBy: userId })
        .returning();
      if (!recall) throw new Error("The recall was not written");
      const walk = await down(tx, workspaceId, roots);
      const lotIds = await addLots(context, {
        workspaceId,
        recallId: recall.id,
        walk,
      });
      if (input.hold) {
        await holdLots(context, {
          workspaceId,
          userId,
          lotIds,
          source: "recall",
          sourceId: recall.id,
          reason: holdReason(recall),
        });
      }
      await recordEvent(tx, {
        workspaceId,
        recordType: RECALL_RECORD_TYPE,
        recordId: recall.id,
        action: "created",
        actorId: userId,
        changes: { title, lots: lotIds.length, held: input.hold },
      });
      announce(context, LOT_EVENTS.recallOpened, recall, userId, lotIds.length);
      afterCommit(() => publishLotsChange({ workspaceId, lotIds }));
      return { id: recall.id, number, lots: lotIds.length };
    },
  );
  const taskCreated =
    !replayed && input.projectId
      ? await createRecallTask({
          ...input,
          ...result,
          projectId: input.projectId,
        })
      : false;
  return { id: result.id, number: result.number, taskCreated };
}

/** The recall stands without its task, so a refusal is only logged. */
async function createRecallTask(input: {
  workspaceId: string;
  userId: string;
  projectId: string;
  id: string;
  number: string;
  title: string;
  reason: string;
  lots: number;
}): Promise<boolean> {
  try {
    const task = await createTaskFromRecord({
      workspaceId: input.workspaceId,
      recordType: RECALL_RECORD_TYPE,
      recordId: input.id,
      projectId: input.projectId,
      userId: input.userId,
      title: `${input.number} · ${input.title}`.slice(0, 200),
      description: input.reason,
    });
    await db
      .update(lotRecallTable)
      .set({ taskId: task.id })
      .where(eq(lotRecallTable.id, input.id));
    await publishLotsChange({ workspaceId: input.workspaceId, lotIds: [] });
    return true;
  } catch (error) {
    console.error("lots: the recall's task was not created", error);
    return false;
  }
}

type RecallRow = typeof lotRecallTable.$inferSelect;

function announce(
  { afterCommit }: PostingContext,
  name: string,
  recall: RecallRow,
  userId: string | null,
  lots: number,
) {
  const event: RecallEvent = {
    workspaceId: recall.workspaceId,
    userId,
    recallId: recall.id,
    number: recall.number,
    title: recall.title,
    status: recall.status,
    lots,
  };
  afterCommit(() => publishEvent(name, event));
}

type RecallCall = { workspaceId: string; userId: string; recallId: string };

async function onRecall<Result>(
  call: RecallCall,
  scope: string,
  run: (recall: RecallRow, context: PostingContext) => Promise<Result>,
): Promise<Result> {
  const { result } = await withSafePosting(
    {
      ...call,
      scope,
      recordType: RECALL_RECORD_TYPE,
      recordId: call.recallId,
      lock: async (tx) => {
        const [row] = await tx
          .select()
          .from(lotRecallTable)
          .where(
            and(
              eq(lotRecallTable.workspaceId, call.workspaceId),
              eq(lotRecallTable.id, call.recallId),
            ),
          )
          .for("update");
        return row;
      },
      notFoundMessage: RECALL_NOT_FOUND,
    },
    run,
  );
  return result;
}

async function lotIdsOf(executor: Executor, recallId: string, roots = false) {
  const rows = await executor
    .select({ lotId: lotRecallLotTable.lotId })
    .from(lotRecallLotTable)
    .where(
      and(
        eq(lotRecallLotTable.recallId, recallId),
        roots ? eq(lotRecallLotTable.root, true) : undefined,
      ),
    );
  return rows.map((row) => row.lotId);
}

export function updateRecall(
  call: RecallCall,
  patch: { title?: string; reason?: string },
): Promise<void> {
  return onRecall(call, "lots.recall_update", async (recall, context) => {
    assertTransition(recallMachine, recall.status, "edit");
    const values = {
      title: patch.title ?? recall.title,
      reason: patch.reason ?? recall.reason,
    };
    const changes = diffFields(recall, values, ["title", "reason"]);
    if (Object.keys(changes).length === 0) return;
    await context.tx
      .update(lotRecallTable)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(lotRecallTable.id, recall.id));
    await write(context, recall, call.userId, "updated", changes);
  });
}

/** History, and a hint for open screens. */
async function write(
  { tx, afterCommit }: PostingContext,
  recall: RecallRow,
  userId: string,
  action: string,
  changes: Record<string, unknown>,
  lotIds: string[] = [],
) {
  await recordEvent(tx, {
    workspaceId: recall.workspaceId,
    recordType: RECALL_RECORD_TYPE,
    recordId: recall.id,
    action,
    actorId: userId,
    changes,
  });
  afterCommit(() =>
    publishLotsChange({ workspaceId: recall.workspaceId, lotIds }),
  );
}

const openHold = (recallId: string) =>
  and(
    eq(lotHoldTable.source, "recall"),
    eq(lotHoldTable.sourceId, recallId),
    isNull(lotHoldTable.releasedAt),
  );

/** Adds lots made since, held when the recall holds the others. */
export function lookAgain(call: RecallCall): Promise<{ added: number }> {
  return onRecall(call, "lots.recall_look_again", async (recall, context) => {
    assertTransition(recallMachine, recall.status, "look_again");
    const { tx } = context;
    const walk = await down(
      tx,
      recall.workspaceId,
      await lotIdsOf(tx, recall.id, true),
    );
    const added = await addLots(context, {
      workspaceId: recall.workspaceId,
      recallId: recall.id,
      walk,
    });
    if (added.length === 0) return { added: 0 };
    const [hold] = await tx
      .select({ id: lotHoldTable.id })
      .from(lotHoldTable)
      .where(openHold(recall.id))
      .limit(1);
    if (hold) {
      await holdLots(context, {
        workspaceId: recall.workspaceId,
        userId: call.userId,
        lotIds: added,
        source: "recall",
        sourceId: recall.id,
        reason: holdReason(recall),
      });
    }
    await write(
      context,
      recall,
      call.userId,
      "lots_added",
      { lots: added.length },
      added,
    );
    return { added: added.length };
  });
}

/** Holds what is left of every lot: for a recall opened without holds. */
export function holdRecallLots(call: RecallCall): Promise<{ held: number }> {
  return onRecall(call, "lots.recall_hold", async (recall, context) => {
    assertTransition(recallMachine, recall.status, "look_again");
    const { held } = await holdLots(context, {
      workspaceId: recall.workspaceId,
      userId: call.userId,
      lotIds: await lotIdsOf(context.tx, recall.id),
      source: "recall",
      sourceId: recall.id,
      reason: holdReason(recall),
    });
    if (held.length > 0) {
      await write(context, recall, call.userId, "lots_held", {
        lots: held.length,
      });
    }
    return { held: held.length };
  });
}

export function closeRecall(
  call: RecallCall,
  input: { release: boolean; note?: string | null },
): Promise<void> {
  return onRecall(call, "lots.recall_close", async (recall, context) => {
    assertTransition(recallMachine, recall.status, "close");
    const { tx } = context;
    const note = input.note?.trim() || null;
    const released = input.release
      ? (
          await releaseHoldsOf(context, {
            workspaceId: recall.workspaceId,
            userId: call.userId,
            source: "recall",
            sourceId: recall.id,
            note: note ?? `${recall.number} closed`,
          })
        ).released
      : [];
    const [closed] = await tx
      .update(lotRecallTable)
      .set({
        status: "closed",
        closedAt: new Date(),
        closedBy: call.userId,
        updatedAt: new Date(),
      })
      .where(eq(lotRecallTable.id, recall.id))
      .returning();
    await write(context, recall, call.userId, "closed", {
      status: { from: "open", to: "closed" },
      released: released.length,
      ...(note ? { note } : {}),
    });
    const lots = await lotIdsOf(tx, recall.id);
    announce(
      context,
      LOT_EVENTS.recallClosed,
      closed ?? recall,
      call.userId,
      lots.length,
    );
  });
}

/** Open again; what was released stays released. */
export function reopenRecall(call: RecallCall): Promise<void> {
  return onRecall(call, "lots.recall_reopen", async (recall, context) => {
    assertTransition(recallMachine, recall.status, "reopen");
    await context.tx
      .update(lotRecallTable)
      .set({
        status: "open",
        closedAt: null,
        closedBy: null,
        updatedAt: new Date(),
      })
      .where(eq(lotRecallTable.id, recall.id));
    await write(context, recall, call.userId, "reopened", {
      status: { from: "closed", to: "open" },
    });
  });
}

// --- reading -----------------------------------------------------------------

export async function listRecalls(
  workspaceId: string,
  input: {
    q?: string;
    status?: LotRecallStatus;
    cursor?: string;
    limit: number;
  },
) {
  const after = input.cursor ? decodeCursor(input.cursor, 2) : null;
  const pattern = input.q?.trim()
    ? `%${escapeLikePattern(input.q.trim())}%`
    : null;
  const rows = await db
    .select({
      id: lotRecallTable.id,
      number: lotRecallTable.number,
      title: lotRecallTable.title,
      status: lotRecallTable.status,
      createdAt: lotRecallTable.createdAt,
      createdKey: sql<string>`${lotRecallTable.createdAt}::text`,
      closedAt: lotRecallTable.closedAt,
      createdBy: userTable.name,
    })
    .from(lotRecallTable)
    .leftJoin(userTable, eq(userTable.id, lotRecallTable.createdBy))
    .where(
      and(
        eq(lotRecallTable.workspaceId, workspaceId),
        input.status ? eq(lotRecallTable.status, input.status) : undefined,
        pattern
          ? or(
              ilike(lotRecallTable.number, pattern),
              ilike(lotRecallTable.title, pattern),
            )
          : undefined,
        after
          ? sql`(${lotRecallTable.createdAt}, ${lotRecallTable.id}) < (${after[0]}::timestamptz, ${after[1]})`
          : undefined,
      ),
    )
    .orderBy(desc(lotRecallTable.createdAt), desc(lotRecallTable.id))
    .limit(input.limit + 1);
  const page = rows.slice(0, input.limit);
  const ids = page.map((row) => row.id);
  const [lots, holds] =
    ids.length === 0
      ? [[], []]
      : await Promise.all([
          db
            .select({ id: lotRecallLotTable.recallId, lots: count() })
            .from(lotRecallLotTable)
            .where(inArray(lotRecallLotTable.recallId, ids))
            .groupBy(lotRecallLotTable.recallId),
          db
            .select({ id: lotHoldTable.sourceId, lots: count() })
            .from(lotHoldTable)
            .where(
              and(
                eq(lotHoldTable.source, "recall"),
                inArray(lotHoldTable.sourceId, ids),
                isNull(lotHoldTable.releasedAt),
              ),
            )
            .groupBy(lotHoldTable.sourceId),
        ]);
  const last = page.at(-1);
  const sum = (found: { id: string | null; lots: number }[], id: string) =>
    found.find((row) => row.id === id)?.lots ?? 0;
  return {
    recalls: page.map(({ createdKey: _, ...row }) => ({
      ...row,
      lots: sum(lots, row.id),
      held: sum(holds, row.id),
    })),
    nextCursor:
      rows.length > input.limit && last
        ? encodeCursor([last.createdKey, last.id])
        : null,
  };
}

/** Where what is left of the recalled lots is. */
async function stockOf(recallId: string) {
  const rows = await db
    .select({
      lotId: inventoryBalanceTable.lotId,
      siteId: siteTable.id,
      siteName: siteTable.name,
      binId: registerItemTable.id,
      binCode: registerItemTable.code,
      onHand: inventoryBalanceTable.onHand,
    })
    .from(lotRecallLotTable)
    .innerJoin(
      inventoryBalanceTable,
      eq(inventoryBalanceTable.lotId, lotRecallLotTable.lotId),
    )
    .innerJoin(siteTable, eq(siteTable.id, inventoryBalanceTable.siteId))
    .leftJoin(
      registerItemTable,
      eq(registerItemTable.id, inventoryBalanceTable.binId),
    )
    .where(
      and(
        eq(lotRecallLotTable.recallId, recallId),
        sql`${inventoryBalanceTable.onHand} <> 0`,
      ),
    )
    .orderBy(asc(siteTable.name), asc(registerItemTable.code))
    .limit(SHOWN);
  return rows.map((row) => ({
    lotId: row.lotId ?? "",
    site: { id: row.siteId, name: row.siteName },
    bin: row.binId ? { id: row.binId, code: row.binCode ?? "" } : null,
    onHand: addDecimal(row.onHand, "0"),
  }));
}

async function loadRecall(workspaceId: string, recallId: string) {
  const [recall] = await db
    .select()
    .from(lotRecallTable)
    .where(
      and(
        eq(lotRecallTable.workspaceId, workspaceId),
        eq(lotRecallTable.id, recallId),
      ),
    );
  if (!recall) throw new HTTPException(404, { message: RECALL_NOT_FOUND });
  return recall;
}

/** The recall's own lots, with the orders between them found again. */
async function recallWalk(recall: RecallRow) {
  const rows = await db
    .select({
      lotId: lotRecallLotTable.lotId,
      depth: lotRecallLotTable.depth,
      root: lotRecallLotTable.root,
    })
    .from(lotRecallLotTable)
    .where(eq(lotRecallLotTable.recallId, recall.id));
  const roots = rows.flatMap((row) => (row.root ? [row.lotId] : []));
  const now = await down(db, recall.workspaceId, roots);
  const listed = new Map(rows.map((row) => [row.lotId, row.depth]));
  const missing = [...now.lots.keys()].filter((id) => !listed.has(id)).length;
  const links = now.links.filter((link) =>
    "fromLotId" in link
      ? listed.has(link.fromLotId) && listed.has(link.toLotId)
      : listed.has(link.lotId),
  );
  return {
    walk: { ...now, lots: listed, links },
    missing,
    roots: new Set(roots),
  };
}

export async function recallDetail(reader: LotReader, recallId: string) {
  const recall = await loadRecall(reader.workspaceId, recallId);
  const { walk, missing, roots } = await recallWalk(recall);
  const [{ traced, ...summary }, people, stock, holds, tasks] =
    await Promise.all([
      summarize(reader, walk),
      db
        .select({ id: userTable.id, name: userTable.name })
        .from(userTable)
        .where(
          inArray(
            userTable.id,
            [recall.createdBy, recall.closedBy].flatMap((id) => id ?? []),
          ),
        ),
      reader.stock ? stockOf(recallId) : null,
      db
        .select({ lotId: lotHoldTable.lotId })
        .from(lotHoldTable)
        .where(openHold(recallId)),
      recall.taskId
        ? listTasksForRecord({
            workspaceId: reader.workspaceId,
            recordType: RECALL_RECORD_TYPE,
            recordId: recallId,
            hidden: reader.hiddenProjectIds,
          })
        : [],
    ]);
  const name = (id: string | null) =>
    people.find((person) => person.id === id)?.name ?? null;
  const task = tasks.find((row) => row.taskId === recall.taskId);
  const held = new Set(holds.map((row) => row.lotId));
  const shown = cut(traced);
  return {
    id: recall.id,
    number: recall.number,
    title: recall.title,
    reason: recall.reason,
    status: recall.status,
    createdAt: recall.createdAt,
    createdBy: name(recall.createdBy),
    closedAt: recall.closedAt,
    closedBy: name(recall.closedBy),
    task: task ? { id: task.taskId, key: task.key, title: task.title } : null,
    ...summary,
    ...shown,
    lots: shown.lots.map((lot) => ({
      ...lot,
      root: roots.has(lot.id),
      held: held.has(lot.id),
    })),
    held: held.size,
    stock,
    newLots: recall.status === "open" ? missing : 0,
    allowedActions: reader.can({ lot: ["recall"] })
      ? machineActions(recallMachine, recall.status)
      : [],
  };
}

/** Every lot and shipment of the recall, whatever the screen cut. */
export async function recallRows(
  reader: LotReader,
  recallId: string,
): Promise<{ number: string; rows: CellValue[][] }> {
  const recall = await loadRecall(reader.workspaceId, recallId);
  const { walk } = await recallWalk(recall);
  const { traced } = await summarize(reader, walk);
  return {
    number: recall.number,
    rows: [[...TRACE_CSV_HEADERS], ...traceRows("down", traced)],
  };
}
