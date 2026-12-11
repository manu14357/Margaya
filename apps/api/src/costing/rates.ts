import { compareDecimal } from "@margaya/apps";
import { DEFAULT_ROLE_NAMES } from "@margaya/permissions";
import { createId } from "@paralleldrive/cuid2";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  costEntryTable,
  costRateTable,
  timeEntryTable,
  userTable,
  workCenterTable,
  workOrderCostTable,
  workOrderOperationTable,
  workspaceRoleTable,
  workspaceUserTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { hourlyRate } from "../work-order-cost/amounts";
import { COST_RATE_LOCK, type Executor } from "./db";
import {
  type CostRateKind,
  type DatedRate,
  memberRoles,
  type RateSubjectType,
  rangesOverlap,
  resolvePersonRate,
} from "./money";

export const RATE_NOT_FOUND = "Rate not found";

type RateRow = typeof costRateTable.$inferSelect;

/** Subjects named by a person's role field that are built in, plus owner. */
const BUILT_IN_ROLES = new Set<string>([...DEFAULT_ROLE_NAMES, "owner"]);

export async function listRates(
  workspaceId: string,
  filter: { kind?: CostRateKind; subjectType?: RateSubjectType },
) {
  const rows = await db
    .select()
    .from(costRateTable)
    .where(
      and(
        eq(costRateTable.workspaceId, workspaceId),
        filter.kind ? eq(costRateTable.kind, filter.kind) : undefined,
        filter.subjectType
          ? eq(costRateTable.subjectType, filter.subjectType)
          : undefined,
      ),
    )
    .orderBy(
      asc(costRateTable.kind),
      asc(costRateTable.subjectType),
      asc(costRateTable.subjectId),
      desc(costRateTable.validFrom),
    );

  const used = await usedRateIds(rows.map((row) => row.id));
  const names = await subjectNames(workspaceId, rows);
  return rows.map((row) => toView(row, used.has(row.id), names));
}

function toView(
  row: RateRow,
  used: boolean,
  names: Map<string, string | null>,
) {
  return {
    id: row.id,
    kind: row.kind,
    subjectType: row.subjectType,
    subjectId: row.subjectType === "default" ? null : row.subjectId,
    subjectName:
      row.subjectType === "default"
        ? null
        : (names.get(`${row.subjectType}:${row.subjectId}`) ?? null),
    rateMinor: row.rateMinor,
    validFrom: row.validFrom,
    validTo: row.validTo,
    note: row.note,
    used,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function subjectNames(workspaceId: string, rows: RateRow[]) {
  const names = new Map<string, string | null>();
  const userIds = rows
    .filter((row) => row.subjectType === "member")
    .map((row) => row.subjectId);
  if (userIds.length) {
    const users = await db
      .select({ id: userTable.id, name: userTable.name })
      .from(userTable)
      .where(inArray(userTable.id, [...new Set(userIds)]));
    for (const user of users) names.set(`member:${user.id}`, user.name);
  }
  const centerIds = rows
    .filter((row) => row.subjectType === "work_center")
    .map((row) => row.subjectId);
  if (centerIds.length) {
    const centers = await db
      .select({ id: workCenterTable.id, name: workCenterTable.name })
      .from(workCenterTable)
      .where(
        and(
          eq(workCenterTable.workspaceId, workspaceId),
          inArray(workCenterTable.id, [...new Set(centerIds)]),
        ),
      );
    for (const center of centers) {
      names.set(`work_center:${center.id}`, center.name);
    }
  }
  for (const row of rows) {
    if (row.subjectType === "role") {
      names.set(`role:${row.subjectId}`, row.subjectId);
    }
  }
  return names;
}

/** Rates that priced a ledger row: those are never edited, only ended. */
async function usedRateIds(
  ids: string[],
  executor: Executor = db,
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const used = new Set((await orderTimeUse(ids, executor)).keys());
  const rows = await executor
    .select({
      rateId: costEntryTable.rateId,
      billRateId: costEntryTable.billRateId,
    })
    .from(costEntryTable)
    .where(
      or(
        inArray(costEntryTable.rateId, ids),
        inArray(costEntryTable.billRateId, ids),
      ),
    );
  for (const row of rows) {
    if (row.rateId && ids.includes(row.rateId)) used.add(row.rateId);
    if (row.billRateId && ids.includes(row.billRateId))
      used.add(row.billRateId);
  }
  return used;
}

/**
 * Rates that priced the time of a work order, with the last day they did.
 * An order's cost row keeps the amount of its rate, not its id: it counts
 * for the rate of the same kind and amount in force that day, at the work
 * center the time was booked at. An average over several work centers, used
 * while an operation has none, names no single rate.
 */
async function orderTimeUse(
  ids: string[],
  executor: Executor,
): Promise<Map<string, string>> {
  const rows = await executor
    .select({
      id: costRateTable.id,
      last: sql<string>`max(${workOrderCostTable.entryDate})::text`,
      rateMinor: costRateTable.rateMinor,
      rate: workOrderCostTable.unitCost,
      currency: workOrderCostTable.currency,
    })
    .from(costRateTable)
    .innerJoin(
      workOrderCostTable,
      and(
        eq(workOrderCostTable.workspaceId, costRateTable.workspaceId),
        eq(workOrderCostTable.sourceType, "time_entry"),
        sql`${workOrderCostTable.kind} = ${costRateTable.kind}`,
        gte(workOrderCostTable.entryDate, costRateTable.validFrom),
        or(
          isNull(costRateTable.validTo),
          lte(workOrderCostTable.entryDate, costRateTable.validTo),
        ),
      ),
    )
    .leftJoin(
      timeEntryTable,
      eq(timeEntryTable.id, workOrderCostTable.sourceId),
    )
    .leftJoin(
      workOrderOperationTable,
      eq(workOrderOperationTable.id, workOrderCostTable.operationId),
    )
    .where(
      and(
        inArray(costRateTable.id, ids),
        or(
          eq(costRateTable.subjectType, "default"),
          and(
            eq(costRateTable.subjectType, "work_center"),
            sql`coalesce(${timeEntryTable.workCenterId}, ${workOrderOperationTable.workCenterId}, ${costRateTable.subjectId}) = ${costRateTable.subjectId}`,
          ),
        ),
      ),
    )
    .groupBy(
      costRateTable.id,
      workOrderCostTable.unitCost,
      workOrderCostTable.currency,
    );
  const last = new Map<string, string>();
  for (const row of rows) {
    const rate = hourlyRate(row.rateMinor, row.currency);
    if (!row.rate || compareDecimal(rate, row.rate) !== 0) continue;
    const known = last.get(row.id);
    if (!known || row.last > known) last.set(row.id, row.last);
  }
  return last;
}

/** The last day a rate priced something, or null when it never did. */
async function lastUsedDate(
  rateId: string,
  executor: Executor,
): Promise<string | null> {
  const [row] = await executor
    .select({ last: sql<string | null>`max(${costEntryTable.entryDate})` })
    .from(costEntryTable)
    .where(
      or(
        eq(costEntryTable.rateId, rateId),
        eq(costEntryTable.billRateId, rateId),
      ),
    );
  const onOrders = (await orderTimeUse([rateId], executor)).get(rateId);
  if (row?.last && onOrders) return row.last > onOrders ? row.last : onOrders;
  return row?.last ?? onOrders ?? null;
}

async function assertSubject(
  workspaceId: string,
  subjectType: RateSubjectType,
  subjectId: string,
  executor: Executor,
) {
  if (subjectType === "default") return;
  if (!subjectId) {
    throw new HTTPException(400, {
      message: "subjectId: Required for a member, role or work center rate",
    });
  }
  if (subjectType === "member") {
    const [member] = await executor
      .select({ id: workspaceUserTable.id })
      .from(workspaceUserTable)
      .where(
        and(
          eq(workspaceUserTable.workspaceId, workspaceId),
          eq(workspaceUserTable.userId, subjectId),
        ),
      )
      .limit(1);
    if (!member) {
      throw new HTTPException(400, {
        message: "subjectId: Not a member of this workspace",
      });
    }
    return;
  }
  if (subjectType === "role") {
    if (BUILT_IN_ROLES.has(subjectId)) return;
    const [role] = await executor
      .select({ id: workspaceRoleTable.id })
      .from(workspaceRoleTable)
      .where(
        and(
          eq(workspaceRoleTable.workspaceId, workspaceId),
          eq(workspaceRoleTable.role, subjectId),
        ),
      )
      .limit(1);
    if (!role) {
      throw new HTTPException(400, {
        message: "subjectId: No such role in this workspace",
      });
    }
    return;
  }
  const [center] = await executor
    .select({ id: workCenterTable.id })
    .from(workCenterTable)
    .where(
      and(
        eq(workCenterTable.workspaceId, workspaceId),
        eq(workCenterTable.id, subjectId),
      ),
    )
    .limit(1);
  if (!center) {
    throw new HTTPException(400, {
      message: "subjectId: No such work center in this workspace",
    });
  }
}

/** Refuses a range that shares a day with another rate of the same subject. */
async function assertNoOverlap(
  executor: Executor,
  rate: {
    id?: string;
    workspaceId: string;
    kind: CostRateKind;
    subjectType: RateSubjectType;
    subjectId: string;
    validFrom: string;
    validTo: string | null;
  },
) {
  const siblings = await executor
    .select({
      id: costRateTable.id,
      validFrom: costRateTable.validFrom,
      validTo: costRateTable.validTo,
    })
    .from(costRateTable)
    .where(
      and(
        eq(costRateTable.workspaceId, rate.workspaceId),
        eq(costRateTable.kind, rate.kind),
        eq(costRateTable.subjectType, rate.subjectType),
        eq(costRateTable.subjectId, rate.subjectId),
      ),
    );
  const clash = siblings.find(
    (other) => other.id !== rate.id && rangesOverlap(other, rate),
  );
  if (clash) {
    throw new HTTPException(409, {
      message: `Another rate for this subject is in force from ${clash.validFrom}${clash.validTo ? ` to ${clash.validTo}` : ""}. End it first, or pick dates that don't overlap.`,
    });
  }
}

function assertRange(validFrom: string, validTo: string | null) {
  if (validTo !== null && validTo < validFrom) {
    throw new HTTPException(400, {
      message: "validTo: Must be on or after validFrom",
    });
  }
}

async function lockRates(executor: Executor, workspaceId: string) {
  await executor.execute(
    sql`SELECT pg_advisory_xact_lock(${COST_RATE_LOCK}, hashtext(${workspaceId}))`,
  );
}

export async function createRate(input: {
  workspaceId: string;
  userId: string;
  kind: CostRateKind;
  subjectType: RateSubjectType;
  subjectId?: string | null;
  rateMinor: number;
  validFrom: string;
  validTo?: string | null;
  note?: string | null;
}) {
  const subjectId =
    input.subjectType === "default" ? "" : (input.subjectId ?? "").trim();
  const validTo = input.validTo ?? null;
  assertRange(input.validFrom, validTo);
  if (input.subjectType === "work_center" && input.kind === "bill") {
    throw new HTTPException(400, {
      message: "kind: Bill rates apply to people, roles or the default",
    });
  }
  if (
    (input.subjectType === "member" || input.subjectType === "role") &&
    (input.kind === "machine" || input.kind === "overhead")
  ) {
    throw new HTTPException(400, {
      message:
        "kind: Machine and overhead rates belong to work centers or the default",
    });
  }

  const created = await db.transaction(async (tx) => {
    await lockRates(tx, input.workspaceId);
    await assertSubject(input.workspaceId, input.subjectType, subjectId, tx);
    await assertNoOverlap(tx, {
      workspaceId: input.workspaceId,
      kind: input.kind,
      subjectType: input.subjectType,
      subjectId,
      validFrom: input.validFrom,
      validTo,
    });
    const [row] = await tx
      .insert(costRateTable)
      .values({
        id: createId(),
        workspaceId: input.workspaceId,
        kind: input.kind,
        subjectType: input.subjectType,
        subjectId,
        rateMinor: input.rateMinor,
        validFrom: input.validFrom,
        validTo,
        note: input.note?.trim() || null,
        createdBy: input.userId,
      })
      .returning();
    if (!row)
      throw new HTTPException(500, { message: "Failed to add the rate" });
    return row;
  });

  await publishRateChange(
    input.workspaceId,
    created.id,
    input.userId,
    "created",
  );
  const names = await subjectNames(input.workspaceId, [created]);
  return toView(created, false, names);
}

async function loadRate(executor: Executor, workspaceId: string, id: string) {
  const [row] = await executor
    .select()
    .from(costRateTable)
    .where(
      and(eq(costRateTable.id, id), eq(costRateTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: RATE_NOT_FOUND });
  return row;
}

/**
 * Changes a rate. A rate that priced anything keeps its amount and start:
 * only its end date (not before the last day it priced) and note change.
 * End it and add a new rate to change what later work costs.
 */
export async function updateRate(input: {
  workspaceId: string;
  userId: string;
  id: string;
  rateMinor?: number;
  validFrom?: string;
  validTo?: string | null;
  note?: string | null;
}) {
  const updated = await db.transaction(async (tx) => {
    await lockRates(tx, input.workspaceId);
    const row = await loadRate(tx, input.workspaceId, input.id);
    const used = (await usedRateIds([row.id], tx)).has(row.id);
    if (
      used &&
      ((input.rateMinor !== undefined && input.rateMinor !== row.rateMinor) ||
        (input.validFrom !== undefined && input.validFrom !== row.validFrom))
    ) {
      throw new HTTPException(409, {
        message:
          "This rate already priced work, so its amount and start can't change. End it and add a new rate instead.",
      });
    }
    const validFrom = input.validFrom ?? row.validFrom;
    const validTo = input.validTo === undefined ? row.validTo : input.validTo;
    assertRange(validFrom, validTo);
    if (used && validTo !== null) {
      const last = await lastUsedDate(row.id, tx);
      if (last && validTo < last) {
        throw new HTTPException(409, {
          message: `This rate priced work up to ${last}, so it can't end before that day.`,
        });
      }
    }
    await assertNoOverlap(tx, {
      id: row.id,
      workspaceId: row.workspaceId,
      kind: row.kind,
      subjectType: row.subjectType,
      subjectId: row.subjectId,
      validFrom,
      validTo,
    });
    const [next] = await tx
      .update(costRateTable)
      .set({
        rateMinor: input.rateMinor ?? row.rateMinor,
        validFrom,
        validTo,
        note: input.note === undefined ? row.note : input.note?.trim() || null,
      })
      .where(eq(costRateTable.id, row.id))
      .returning();
    if (!next) throw new HTTPException(404, { message: RATE_NOT_FOUND });
    return { next, used };
  });

  await publishRateChange(input.workspaceId, input.id, input.userId, "updated");
  const names = await subjectNames(input.workspaceId, [updated.next]);
  return toView(updated.next, updated.used, names);
}

/** Removes a rate that never priced anything; a used rate is ended instead. */
export async function deleteRate(input: {
  workspaceId: string;
  userId: string;
  id: string;
}) {
  await db.transaction(async (tx) => {
    await lockRates(tx, input.workspaceId);
    const row = await loadRate(tx, input.workspaceId, input.id);
    if ((await usedRateIds([row.id], tx)).has(row.id)) {
      throw new HTTPException(409, {
        message:
          "This rate already priced work, so it is kept. Set an end date instead.",
      });
    }
    await tx.delete(costRateTable).where(eq(costRateTable.id, row.id));
  });
  await publishRateChange(input.workspaceId, input.id, input.userId, "deleted");
  return { id: input.id, deleted: true as const };
}

async function publishRateChange(
  workspaceId: string,
  rateId: string,
  userId: string,
  action: "created" | "updated" | "deleted",
) {
  // Ids only: a rate reveals pay (D4).
  await publishEvent("costing.rate_changed", {
    workspaceId,
    rateId,
    userId,
    action,
  });
}

type RateCandidate = DatedRate & { subjectType: string; subjectId: string };

/**
 * The rate of `kind` for a person's time on `date`: their member rate,
 * then their role's, then the workspace default.
 */
export async function personRateOn(
  executor: Executor,
  input: {
    workspaceId: string;
    userId: string | null;
    kind: "labour" | "bill";
    date: string;
  },
): Promise<RateCandidate | null> {
  const roles = input.userId
    ? memberRoles(
        (
          await executor
            .select({ role: workspaceUserTable.role })
            .from(workspaceUserTable)
            .where(
              and(
                eq(workspaceUserTable.workspaceId, input.workspaceId),
                eq(workspaceUserTable.userId, input.userId),
              ),
            )
            .limit(1)
        )[0]?.role,
      )
    : [];

  const subjects = [
    sql`(${costRateTable.subjectType} = 'default' and ${costRateTable.subjectId} = '')`,
  ];
  if (input.userId) {
    subjects.push(
      sql`(${costRateTable.subjectType} = 'member' and ${costRateTable.subjectId} = ${input.userId})`,
    );
  }
  if (roles.length) {
    subjects.push(
      and(
        eq(costRateTable.subjectType, "role"),
        inArray(costRateTable.subjectId, roles),
      ) ?? sql`false`,
    );
  }

  const candidates = await executor
    .select({
      id: costRateTable.id,
      rateMinor: costRateTable.rateMinor,
      validFrom: costRateTable.validFrom,
      validTo: costRateTable.validTo,
      subjectType: costRateTable.subjectType,
      subjectId: costRateTable.subjectId,
    })
    .from(costRateTable)
    .where(
      and(
        eq(costRateTable.workspaceId, input.workspaceId),
        eq(costRateTable.kind, input.kind),
        lte(costRateTable.validFrom, input.date),
        or(
          isNull(costRateTable.validTo),
          gte(costRateTable.validTo, input.date),
        ),
        or(...subjects),
      ),
    );

  return resolvePersonRate(input.date, {
    member: candidates.filter(
      (rate) =>
        rate.subjectType === "member" && rate.subjectId === input.userId,
    ),
    roles: roles.map((role) =>
      candidates.filter(
        (rate) => rate.subjectType === "role" && rate.subjectId === role,
      ),
    ),
    fallback: candidates.filter((rate) => rate.subjectType === "default"),
  });
}
