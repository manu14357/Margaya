import { createId } from "@paralleldrive/cuid2";
import { and, desc, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  userTable,
  type WorkOrderRecordStatus,
  type WorkOrderStatus,
  workOrderRecordTable,
} from "../database/schema";
import { publishProductionChange, recordEvent } from "../production/platform";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import {
  type PostingContext,
  STATUS_CONFLICT_CODE,
  withSafePosting,
} from "../utils/posting";
import {
  lockWorkOrder,
  WORK_ORDER_NOT_FOUND,
  type WorkOrderRow,
} from "../work-order/service";
import {
  buildFacts,
  type RecordFacts,
  sameFacts,
  withoutGonePeople,
} from "./facts";
import { type RecordChange, recordChanges } from "./record-changes";

// The production record: a frozen copy of what the order says, kept in
// versions. A version is never changed: a correction saves the next one,
// which replaces it. Two people can check it (reviewed, then confirmed); the
// second step alone is enough. It can only be confirmed while the order still
// is as it says.

export const RECORD_NOT_FOUND = "Production record not found";

/** A record is about finished work. */
const RECORDABLE: readonly WorkOrderStatus[] = ["completed", "closed"];

export const isRecordable = (status: WorkOrderStatus) =>
  RECORDABLE.includes(status);

type Call = {
  workspaceId: string;
  orderId: string;
  userId: string;
  idempotencyKey?: string | null;
};

async function onOrder<Result>(
  call: Call,
  scope: string,
  run: (order: WorkOrderRow, context: PostingContext) => Promise<Result>,
): Promise<Result> {
  const { result } = await withSafePosting(
    {
      workspaceId: call.workspaceId,
      userId: call.userId,
      scope: `production.${scope}`,
      recordType: WORK_ORDER_RECORD_TYPE,
      recordId: call.orderId,
      idempotencyKey: call.idempotencyKey,
      lock: (tx) =>
        lockWorkOrder(
          { tx, afterCommit: () => undefined },
          call.workspaceId,
          call.orderId,
        ),
      notFoundMessage: WORK_ORDER_NOT_FOUND,
    },
    async (order, context) => {
      const result = await run(order, context);
      context.afterCommit(() =>
        publishProductionChange({
          workspaceId: order.workspaceId,
          recordType: WORK_ORDER_RECORD_TYPE,
          recordId: order.id,
          projectId: order.projectId,
        }),
      );
      return result;
    },
  );
  return result;
}

const history = (
  { tx }: PostingContext,
  order: WorkOrderRow,
  userId: string,
  action: string,
  changes: Record<string, unknown>,
) =>
  recordEvent(tx, {
    workspaceId: order.workspaceId,
    recordType: WORK_ORDER_RECORD_TYPE,
    recordId: order.id,
    action,
    actorId: userId,
    changes,
  });

function conflict(message: string, status: string): HTTPException {
  return new HTTPException(409, {
    message,
    res: new Response(
      JSON.stringify({ code: STATUS_CONFLICT_CODE, message, status }),
      { status: 409, headers: { "Content-Type": "application/json" } },
    ),
  });
}

const factsOf = (record: { snapshot: Record<string, unknown> }) =>
  record.snapshot as unknown as RecordFacts;

async function latestVersion(
  executor: PostingContext["tx"] | typeof db,
  orderId: string,
) {
  const [latest] = await executor
    .select()
    .from(workOrderRecordTable)
    .where(eq(workOrderRecordTable.workOrderId, orderId))
    .orderBy(desc(workOrderRecordTable.version))
    .limit(1);
  return latest;
}

/** Saves the order as it is now as the next version of its record. */
export function saveRecord(
  call: Call & { correctionReason?: string | null },
): Promise<{ version: number }> {
  return onOrder(call, "record_save", async (order, context) => {
    const { tx } = context;
    if (!isRecordable(order.status)) {
      throw conflict(
        "A production record is saved once the order is completed.",
        order.status,
      );
    }
    const facts = await buildFacts(tx, order);
    const latest = await latestVersion(tx, order.id);
    if (latest && sameFacts(factsOf(latest), facts)) {
      throw conflict(
        `Nothing changed since version ${latest.version}.`,
        latest.status,
      );
    }
    const reason = call.correctionReason?.trim() || null;
    if (latest?.status === "confirmed" && !reason) {
      throw new HTTPException(400, {
        message: "correctionReason: say why the confirmed record is corrected",
      });
    }
    if (latest) {
      await tx
        .update(workOrderRecordTable)
        .set({ status: "superseded" })
        .where(eq(workOrderRecordTable.id, latest.id));
    }
    const version = (latest?.version ?? 0) + 1;
    await tx.insert(workOrderRecordTable).values({
      id: createId(),
      workspaceId: order.workspaceId,
      workOrderId: order.id,
      version,
      snapshot: facts,
      correctionReason: reason,
      createdBy: call.userId,
    });
    await history(context, order, call.userId, "record_saved", {
      version,
      ...(reason ? { reason } : {}),
    });
    return { version };
  });
}

/** Marks the newest version as reviewed or confirmed. */
export function signRecord(
  call: Call & { version: number; to: "reviewed" | "confirmed" },
): Promise<void> {
  return onOrder(call, `record_${call.to}`, async (order, context) => {
    const { tx } = context;
    const latest = await latestVersion(tx, order.id);
    if (!latest || latest.version < call.version) {
      throw new HTTPException(404, { message: RECORD_NOT_FOUND });
    }
    if (latest.version !== call.version) {
      throw conflict(
        `Version ${latest.version} has replaced this one.`,
        "superseded",
      );
    }
    const open: readonly WorkOrderRecordStatus[] =
      call.to === "reviewed" ? ["draft"] : ["draft", "reviewed"];
    if (!open.includes(latest.status)) {
      throw conflict(`The record is already ${latest.status}.`, latest.status);
    }
    if (!sameFacts(factsOf(latest), await buildFacts(tx, order))) {
      throw conflict(
        "The order changed after this version was saved. Save a new version first.",
        latest.status,
      );
    }
    const now = new Date();
    await tx
      .update(workOrderRecordTable)
      .set(
        call.to === "reviewed"
          ? { status: "reviewed", reviewedBy: call.userId, reviewedAt: now }
          : { status: "confirmed", confirmedBy: call.userId, confirmedAt: now },
      )
      .where(eq(workOrderRecordTable.id, latest.id));
    await history(context, order, call.userId, `record_${call.to}`, {
      version: latest.version,
    });
  });
}

const creator = alias(userTable, "creator");
const reviewer = alias(userTable, "reviewer");
const confirmer = alias(userTable, "confirmer");

function recordRows(orderId: string, version?: number) {
  return db
    .select({
      record: workOrderRecordTable,
      createdByName: creator.name,
      reviewedByName: reviewer.name,
      confirmedByName: confirmer.name,
    })
    .from(workOrderRecordTable)
    .leftJoin(creator, eq(creator.id, workOrderRecordTable.createdBy))
    .leftJoin(reviewer, eq(reviewer.id, workOrderRecordTable.reviewedBy))
    .leftJoin(confirmer, eq(confirmer.id, workOrderRecordTable.confirmedBy))
    .where(
      and(
        eq(workOrderRecordTable.workOrderId, orderId),
        version === undefined
          ? undefined
          : eq(workOrderRecordTable.version, version),
      ),
    )
    .orderBy(desc(workOrderRecordTable.version));
}

type RecordRow = Awaited<ReturnType<typeof recordRows>>[number];

const shape = ({ record, ...names }: RecordRow) => ({
  version: record.version,
  status: record.status,
  correctionReason: record.correctionReason,
  createdAt: record.createdAt,
  reviewedAt: record.reviewedAt,
  confirmedAt: record.confirmedAt,
  ...names,
});

/** The order as it is now, its saved versions, and what changed since. */
export async function listRecords(order: WorkOrderRow) {
  const [rows, facts] = await Promise.all([
    recordRows(order.id),
    buildFacts(db, order),
  ]);
  const latest = rows[0] && factsOf(rows[0].record);
  const changed = latest !== undefined && !sameFacts(latest, facts);
  return {
    canSave: isRecordable(order.status) && (latest === undefined || changed),
    facts,
    versions: rows.map(shape),
    /** True while the newest version doesn't say what the order says now. */
    changed,
    changes:
      changed && latest
        ? recordChanges(withoutGonePeople(latest, facts), facts)
        : [],
  };
}

async function findVersion(orderId: string, version: number) {
  const [row] = await recordRows(orderId, version);
  if (!row) throw new HTTPException(404, { message: RECORD_NOT_FOUND });
  return row;
}

/** One version, and what it changed against the one before it. */
export async function recordVersion(order: WorkOrderRow, version: number) {
  const row = await findVersion(order.id, version);
  const before =
    version > 1 ? await findVersion(order.id, version - 1) : undefined;
  const changes: RecordChange[] = before
    ? recordChanges(factsOf(before.record), factsOf(row.record))
    : [];
  return { ...shape(row), facts: factsOf(row.record), changes };
}
