import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  fmeaRowTable,
  fmeaTable,
  itemMethodOperationTable,
  itemMethodTable,
  itemTable,
  projectTable,
  type RiskKind,
  type RiskStatus,
  type RiskTargetType,
  riskTable,
  supplierTable,
  userTable,
  workCenterTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { takeNextNumber } from "../numbering/service";
import { canSeeProject } from "../project/visibility";
import { recordEvent } from "../record-event";
import { removeRecordData } from "../record-link/service";
import { escapeLikePattern } from "../search/like-pattern";
import { filterAssignableUsers } from "../utils/assert-assignable-user";
import { workspaceToday } from "../utils/timezone";
import { isReviewOverdue, revisedRpn, riskBand, riskScore, rpn } from "./rules";
import {
  FMEA_EVENTS,
  FMEA_RECORD_TYPE,
  type FmeaEvent,
  RISK_EVENTS,
  RISK_RECORD_TYPE,
  type RiskEvent,
} from "./types";

// The risk register and FMEA: one function per step, used by the routes
// (and so by API keys and MCP through them). Scores are worked out on read.
// Actions are tasks linked to the record through the shared record links.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type RiskRow = typeof riskTable.$inferSelect;
export type FmeaRow = typeof fmeaTable.$inferSelect;
type FmeaLineRow = typeof fmeaRowTable.$inferSelect;

export const RISK_NOT_FOUND = "Risk not found";
export const FMEA_NOT_FOUND = "FMEA not found";
const bad = (message: string) => new HTTPException(400, { message });
const notFound = (message: string) => new HTTPException(404, { message });

async function assertMember(
  workspaceId: string,
  userId: string | null | undefined,
) {
  if (!userId) return;
  if (!(await filterAssignableUsers([userId], workspaceId)).has(userId)) {
    throw bad("The owner is not a member of this workspace");
  }
}

async function peopleByIds(ids: readonly (string | null)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (wanted.length === 0)
    return new Map<string, { id: string; name: string }>();
  const rows = await db
    .select({ id: userTable.id, name: userTable.name })
    .from(userTable)
    .where(inArray(userTable.id, wanted));
  return new Map(rows.map((row) => [row.id, row]));
}

function history(
  tx: Tx,
  input: { workspaceId: string; recordType: string; recordId: string },
  actorId: string | null,
  action: string,
  changes: Record<string, unknown> | null = null,
) {
  return recordEvent(tx, { ...input, action, actorId, changes });
}

// --- risks -----------------------------------------------------------------------

export async function findRisk(id: string): Promise<RiskRow | null> {
  const [row] = await db
    .select()
    .from(riskTable)
    .where(eq(riskTable.id, id))
    .limit(1);
  return row ?? null;
}

export type RiskTargetInput = {
  targetType?: RiskTargetType;
  itemId?: string | null;
  supplierId?: string | null;
  workCenterId?: string | null;
  projectId?: string | null;
};

/** The one target column for the type; every other cleared. */
async function resolveTarget(
  workspaceId: string,
  userId: string,
  input: RiskTargetInput,
): Promise<
  Pick<
    RiskRow,
    "targetType" | "itemId" | "supplierId" | "workCenterId" | "projectId"
  >
> {
  const targetType = input.targetType ?? "none";
  const empty = {
    targetType,
    itemId: null,
    supplierId: null,
    workCenterId: null,
    projectId: null,
  };
  const check = async (
    table:
      | typeof itemTable
      | typeof supplierTable
      | typeof workCenterTable
      | typeof projectTable,
    id: string | null | undefined,
    message: string,
  ) => {
    if (!id) throw bad(`${message}: choose one`);
    const [row] = await db
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.id, id), eq(table.workspaceId, workspaceId)))
      .limit(1);
    if (!row) throw notFound(`${message} not found`);
    return id;
  };
  switch (targetType) {
    case "item":
      return { ...empty, itemId: await check(itemTable, input.itemId, "Item") };
    case "supplier":
      return {
        ...empty,
        supplierId: await check(supplierTable, input.supplierId, "Supplier"),
      };
    case "work_center":
      return {
        ...empty,
        workCenterId: await check(
          workCenterTable,
          input.workCenterId,
          "Work center",
        ),
      };
    case "project": {
      const projectId = await check(projectTable, input.projectId, "Project");
      // A project the caller can't see reads as missing.
      if (!(await canSeeProject(userId, projectId)))
        throw notFound("Project not found");
      return { ...empty, projectId };
    }
    default:
      return empty;
  }
}

export type RiskListQuery = {
  q?: string;
  status?: RiskStatus | "active";
  band?: "low" | "medium" | "high";
  kind?: RiskKind;
  ownerId?: string;
  itemId?: string;
  supplierId?: string;
  workCenterId?: string;
  overdue?: "true" | "false";
};

const LIST_MAX = 500;

export async function listRisks(
  workspaceId: string,
  query: RiskListQuery,
  hiddenProjectIds: readonly string[],
) {
  const where: SQL[] = [eq(riskTable.workspaceId, workspaceId)];
  if (hiddenProjectIds.length > 0) {
    where.push(
      sql`(${riskTable.projectId} is null or ${riskTable.projectId} not in (${sql.join(
        hiddenProjectIds.map((id) => sql`${id}`),
        sql`, `,
      )}))`,
    );
  }
  const text = query.q?.trim();
  if (text) {
    const pattern = `%${escapeLikePattern(text)}%`;
    const match = or(
      ilike(riskTable.number, pattern),
      ilike(riskTable.title, pattern),
    );
    if (match) where.push(match);
  }
  if (query.status === "active") where.push(ne(riskTable.status, "closed"));
  else if (query.status) where.push(eq(riskTable.status, query.status));
  if (query.kind) where.push(eq(riskTable.kind, query.kind));
  if (query.ownerId) where.push(eq(riskTable.ownerId, query.ownerId));
  if (query.itemId) where.push(eq(riskTable.itemId, query.itemId));
  if (query.supplierId) where.push(eq(riskTable.supplierId, query.supplierId));
  if (query.workCenterId)
    where.push(eq(riskTable.workCenterId, query.workCenterId));
  const rows = await db
    .select()
    .from(riskTable)
    .where(and(...where))
    .orderBy(
      desc(sql`${riskTable.likelihood} * ${riskTable.severity}`),
      asc(riskTable.number),
    )
    .limit(LIST_MAX);
  const today = await workspaceToday(workspaceId);
  const summaries = await summarizeRisks(rows, today);
  return summaries.filter(
    (row) =>
      (!query.band || row.band === query.band) &&
      (query.overdue !== "true" || row.overdue),
  );
}

async function summarizeRisks(rows: readonly RiskRow[], today: string) {
  if (rows.length === 0) return [];
  const pick = (
    key: "itemId" | "supplierId" | "workCenterId" | "projectId",
  ) => [...new Set(rows.flatMap((row) => row[key] ?? []))];
  const [items, suppliers, centers, projects, people] = await Promise.all([
    pick("itemId").length
      ? db
          .select({
            id: itemTable.id,
            label: sql<string>`${itemTable.number} || ' ' || ${itemTable.name}`,
          })
          .from(itemTable)
          .where(inArray(itemTable.id, pick("itemId")))
      : [],
    pick("supplierId").length
      ? db
          .select({
            id: supplierTable.id,
            label: sql<string>`${supplierTable.number} || ' ' || ${supplierTable.name}`,
          })
          .from(supplierTable)
          .where(inArray(supplierTable.id, pick("supplierId")))
      : [],
    pick("workCenterId").length
      ? db
          .select({ id: workCenterTable.id, label: workCenterTable.name })
          .from(workCenterTable)
          .where(inArray(workCenterTable.id, pick("workCenterId")))
      : [],
    pick("projectId").length
      ? db
          .select({ id: projectTable.id, label: projectTable.name })
          .from(projectTable)
          .where(inArray(projectTable.id, pick("projectId")))
      : [],
    peopleByIds(rows.map((row) => row.ownerId)),
  ]);
  const labels = new Map(
    [...items, ...suppliers, ...centers, ...projects].map((row) => [
      row.id,
      row.label,
    ]),
  );
  return rows.map((row) => {
    const score = riskScore(row.likelihood, row.severity);
    const targetId =
      row.itemId ?? row.supplierId ?? row.workCenterId ?? row.projectId;
    return {
      id: row.id,
      number: row.number,
      title: row.title,
      description: row.description,
      kind: row.kind,
      likelihood: row.likelihood,
      severity: row.severity,
      score,
      band: riskBand(score),
      status: row.status,
      owner: (row.ownerId && people.get(row.ownerId)) || null,
      reviewDate: row.reviewDate,
      overdue: isReviewOverdue(row.reviewDate, row.status, today),
      target:
        row.targetType === "none" || !targetId
          ? null
          : {
              type: row.targetType,
              id: targetId,
              label: labels.get(targetId) ?? "",
            },
      closedAt: row.closedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  });
}

export async function riskDetail(row: RiskRow) {
  const [summary] = await summarizeRisks(
    [row],
    await workspaceToday(row.workspaceId),
  );
  if (!summary) throw notFound(RISK_NOT_FOUND);
  return summary;
}

function riskEvent(
  row: RiskRow,
  userId: string | null,
  extra: Partial<RiskEvent> = {},
): RiskEvent {
  return {
    workspaceId: row.workspaceId,
    userId,
    riskId: row.id,
    number: row.number,
    status: row.status,
    score: riskScore(row.likelihood, row.severity),
    projectId: row.projectId,
    ...extra,
  };
}

export type RiskInput = RiskTargetInput & {
  title?: string;
  description?: string | null;
  kind?: RiskKind;
  likelihood?: number;
  severity?: number;
  status?: RiskStatus;
  ownerId?: string | null;
  reviewDate?: string | null;
};

export async function createRisk(
  workspaceId: string,
  userId: string,
  input: RiskInput & { title: string },
) {
  const ownerId = input.ownerId === undefined ? userId : input.ownerId;
  await assertMember(workspaceId, ownerId);
  const target = await resolveTarget(workspaceId, userId, input);
  const row = await db.transaction(async (tx) => {
    const number = await takeNextNumber(tx, {
      workspaceId,
      sequenceKey: RISK_RECORD_TYPE,
    });
    const status = input.status ?? "open";
    const [created] = await tx
      .insert(riskTable)
      .values({
        workspaceId,
        number,
        title: input.title.trim(),
        description: input.description?.trim() || null,
        kind: input.kind ?? "risk",
        likelihood: input.likelihood ?? 3,
        severity: input.severity ?? 3,
        status,
        ownerId,
        reviewDate: input.reviewDate ?? null,
        ...target,
        closedAt: status === "closed" ? new Date() : null,
        createdBy: userId,
      })
      .returning();
    if (!created) throw new Error("risk insert returned nothing");
    await history(
      tx,
      { workspaceId, recordType: RISK_RECORD_TYPE, recordId: created.id },
      userId,
      "created",
    );
    return created;
  });
  await publishEvent(RISK_EVENTS.created, riskEvent(row, userId));
  return row;
}

export async function updateRisk(
  row: RiskRow,
  userId: string,
  input: RiskInput,
) {
  if (input.ownerId) await assertMember(row.workspaceId, input.ownerId);
  const values: Partial<RiskRow> = {};
  if (input.title !== undefined) values.title = input.title.trim();
  if (input.description !== undefined)
    values.description = input.description?.trim() || null;
  if (input.kind !== undefined) values.kind = input.kind;
  if (input.likelihood !== undefined) values.likelihood = input.likelihood;
  if (input.severity !== undefined) values.severity = input.severity;
  if (input.ownerId !== undefined) values.ownerId = input.ownerId;
  if (input.reviewDate !== undefined) values.reviewDate = input.reviewDate;
  if (input.status !== undefined && input.status !== row.status) {
    values.status = input.status;
    values.closedAt = input.status === "closed" ? new Date() : null;
  }
  if (input.targetType !== undefined) {
    Object.assign(values, await resolveTarget(row.workspaceId, userId, input));
  }
  const changed = Object.keys(values).filter(
    (key) =>
      key !== "closedAt" &&
      values[key as keyof RiskRow] !== row[key as keyof RiskRow],
  );
  if (changed.length === 0) return row;
  const updated = await db.transaction(async (tx) => {
    const [next] = await tx
      .update(riskTable)
      .set(values)
      .where(eq(riskTable.id, row.id))
      .returning();
    // Names and scores only: a description is free text.
    const changes: Record<string, unknown> = {};
    for (const key of changed) {
      changes[key] =
        key === "description" || key === "title"
          ? true
          : {
              old: row[key as keyof RiskRow] ?? null,
              new: values[key as keyof RiskRow] ?? null,
            };
    }
    await history(
      tx,
      {
        workspaceId: row.workspaceId,
        recordType: RISK_RECORD_TYPE,
        recordId: row.id,
      },
      userId,
      "updated",
      changes,
    );
    return next ?? row;
  });
  await publishEvent(
    RISK_EVENTS.updated,
    riskEvent(updated, userId, { changed }),
  );
  return updated;
}

export async function deleteRisk(row: RiskRow, userId: string) {
  await db.transaction(async (tx) => {
    await removeRecordData(tx, {
      workspaceId: row.workspaceId,
      recordType: RISK_RECORD_TYPE,
      recordId: row.id,
    });
    await tx.delete(riskTable).where(eq(riskTable.id, row.id));
  });
  await publishEvent(RISK_EVENTS.deleted, riskEvent(row, userId));
}

/**
 * The daily job: tells each open risk's owner once per review date that the
 * review is due (claimed by a conditional update, so two instances never
 * both tell). Returns how many were told.
 */
export async function claimDueReviews(now = new Date()) {
  const candidates = await db
    .select()
    .from(riskTable)
    .where(
      and(
        ne(riskTable.status, "closed"),
        isNotNull(riskTable.reviewDate),
        isNotNull(riskTable.ownerId),
        sql`${riskTable.reviewDate} <= (now() + interval '1 day')::date`,
        sql`${riskTable.alertedReviewDate} is distinct from ${riskTable.reviewDate}`,
      ),
    )
    .limit(500);
  const todays = new Map<string, string>();
  const claimed: RiskRow[] = [];
  for (const row of candidates) {
    let today = todays.get(row.workspaceId);
    if (!today) {
      today = await workspaceToday(row.workspaceId, db, now);
      todays.set(row.workspaceId, today);
    }
    if (!row.reviewDate || row.reviewDate > today) continue;
    const [won] = await db
      .update(riskTable)
      .set({ alertedReviewDate: row.reviewDate })
      .where(
        and(
          eq(riskTable.id, row.id),
          sql`${riskTable.alertedReviewDate} is distinct from ${row.reviewDate}`,
        ),
      )
      .returning({ id: riskTable.id });
    if (won) claimed.push(row);
  }
  for (const row of claimed) {
    await publishEvent(RISK_EVENTS.reviewDue, riskEvent(row, null));
  }
  return claimed.length;
}

// --- FMEA ------------------------------------------------------------------------

export async function findFmea(id: string): Promise<FmeaRow | null> {
  const [row] = await db
    .select()
    .from(fmeaTable)
    .where(eq(fmeaTable.id, id))
    .limit(1);
  return row ?? null;
}

/** The operation must belong to the item's make method. */
async function resolveSubject(
  workspaceId: string,
  itemId: string | null,
  operationId: string | null,
) {
  if (itemId) {
    const [item] = await db
      .select({ id: itemTable.id })
      .from(itemTable)
      .where(
        and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
      )
      .limit(1);
    if (!item) throw notFound("Item not found");
  }
  if (operationId) {
    const [operation] = await db
      .select({ itemId: itemMethodTable.itemId })
      .from(itemMethodOperationTable)
      .innerJoin(
        itemMethodTable,
        eq(itemMethodTable.id, itemMethodOperationTable.methodId),
      )
      .where(
        and(
          eq(itemMethodOperationTable.id, operationId),
          eq(itemMethodOperationTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!operation) throw notFound("Operation not found");
    if (!itemId || operation.itemId !== itemId) {
      throw bad("operationId: choose an operation of the item's make method");
    }
  }
}

async function subjectLabels(rows: readonly FmeaRow[]) {
  const itemIds = [...new Set(rows.flatMap((row) => row.itemId ?? []))];
  const operationIds = [
    ...new Set(rows.flatMap((row) => row.operationId ?? [])),
  ];
  const [items, operations] = await Promise.all([
    itemIds.length
      ? db
          .select({
            id: itemTable.id,
            number: itemTable.number,
            name: itemTable.name,
          })
          .from(itemTable)
          .where(inArray(itemTable.id, itemIds))
      : [],
    operationIds.length
      ? db
          .select({
            id: itemMethodOperationTable.id,
            name: itemMethodOperationTable.name,
            position: itemMethodOperationTable.position,
          })
          .from(itemMethodOperationTable)
          .where(inArray(itemMethodOperationTable.id, operationIds))
      : [],
  ]);
  return {
    items: new Map(items.map((row) => [row.id, row])),
    operations: new Map(operations.map((row) => [row.id, row])),
  };
}

export type FmeaListQuery = {
  q?: string;
  itemId?: string;
  kind?: "design" | "process";
};

export async function listFmeas(workspaceId: string, query: FmeaListQuery) {
  const where: SQL[] = [eq(fmeaTable.workspaceId, workspaceId)];
  const text = query.q?.trim();
  if (text) {
    const pattern = `%${escapeLikePattern(text)}%`;
    const match = or(
      ilike(fmeaTable.number, pattern),
      ilike(fmeaTable.title, pattern),
    );
    if (match) where.push(match);
  }
  if (query.itemId) where.push(eq(fmeaTable.itemId, query.itemId));
  if (query.kind) where.push(eq(fmeaTable.kind, query.kind));
  const rows = await db
    .select()
    .from(fmeaTable)
    .where(and(...where))
    .orderBy(desc(fmeaTable.updatedAt))
    .limit(LIST_MAX);
  if (rows.length === 0) return [];
  const stats = await db
    .select({
      fmeaId: fmeaRowTable.fmeaId,
      rows: sql<number>`count(*)::int`,
      topRpn: sql<number>`max(${fmeaRowTable.severity} * ${fmeaRowTable.occurrence} * ${fmeaRowTable.detection})::int`,
    })
    .from(fmeaRowTable)
    .where(
      inArray(
        fmeaRowTable.fmeaId,
        rows.map((row) => row.id),
      ),
    )
    .groupBy(fmeaRowTable.fmeaId);
  const byId = new Map(stats.map((row) => [row.fmeaId, row]));
  return summarizeFmeas(rows, byId);
}

async function summarizeFmeas(
  rows: readonly FmeaRow[],
  stats: Map<string, { rows: number; topRpn: number }>,
) {
  const [labels, people] = await Promise.all([
    subjectLabels(rows),
    peopleByIds(rows.map((row) => row.ownerId)),
  ]);
  return rows.map((row) => {
    const item = row.itemId ? labels.items.get(row.itemId) : undefined;
    const operation = row.operationId
      ? labels.operations.get(row.operationId)
      : undefined;
    return {
      id: row.id,
      number: row.number,
      title: row.title,
      kind: row.kind,
      item: item ? { id: item.id, number: item.number, name: item.name } : null,
      operation: operation
        ? {
            id: operation.id,
            name: operation.name,
            position: operation.position,
          }
        : null,
      owner: (row.ownerId && people.get(row.ownerId)) || null,
      rowCount: stats.get(row.id)?.rows ?? 0,
      topRpn: stats.get(row.id)?.topRpn ?? null,
      updatedAt: row.updatedAt,
    };
  });
}

function rowView(row: FmeaLineRow) {
  return {
    id: row.id,
    position: row.position,
    failureMode: row.failureMode,
    effect: row.effect,
    cause: row.cause,
    currentControls: row.currentControls,
    severity: row.severity,
    occurrence: row.occurrence,
    detection: row.detection,
    rpn: rpn(row.severity, row.occurrence, row.detection),
    recommendedAction: row.recommendedAction,
    revisedSeverity: row.revisedSeverity,
    revisedOccurrence: row.revisedOccurrence,
    revisedDetection: row.revisedDetection,
    revisedRpn: revisedRpn(row),
  };
}

export async function fmeaDetail(row: FmeaRow) {
  const lines = await db
    .select()
    .from(fmeaRowTable)
    .where(eq(fmeaRowTable.fmeaId, row.id))
    .orderBy(asc(fmeaRowTable.position), asc(fmeaRowTable.createdAt));
  const top = lines.reduce(
    (max, line) =>
      Math.max(max, rpn(line.severity, line.occurrence, line.detection)),
    0,
  );
  const [summary] = await summarizeFmeas(
    [row],
    new Map([[row.id, { rows: lines.length, topRpn: top }]]),
  );
  if (!summary) throw notFound(FMEA_NOT_FOUND);
  return {
    ...summary,
    topRpn: lines.length ? top : null,
    rows: lines.map(rowView),
  };
}

async function fmeaChanged(
  row: FmeaRow,
  userId: string | null,
  name: string,
  changed?: string[],
) {
  await publishEvent(name, {
    workspaceId: row.workspaceId,
    userId,
    fmeaId: row.id,
    number: row.number,
    ...(changed ? { changed } : {}),
  } satisfies FmeaEvent);
}

const touch = (tx: Tx, id: string) =>
  tx
    .update(fmeaTable)
    .set({ updatedAt: new Date() })
    .where(eq(fmeaTable.id, id));

export type FmeaInput = {
  title?: string;
  kind?: "design" | "process";
  itemId?: string | null;
  operationId?: string | null;
  ownerId?: string | null;
};

export async function createFmea(
  workspaceId: string,
  userId: string,
  input: FmeaInput & { title: string },
) {
  const ownerId = input.ownerId === undefined ? userId : input.ownerId;
  await assertMember(workspaceId, ownerId);
  await resolveSubject(
    workspaceId,
    input.itemId ?? null,
    input.operationId ?? null,
  );
  const row = await db.transaction(async (tx) => {
    const number = await takeNextNumber(tx, {
      workspaceId,
      sequenceKey: FMEA_RECORD_TYPE,
    });
    const [created] = await tx
      .insert(fmeaTable)
      .values({
        workspaceId,
        number,
        title: input.title.trim(),
        kind: input.kind ?? "process",
        itemId: input.itemId ?? null,
        operationId: input.operationId ?? null,
        ownerId,
        createdBy: userId,
      })
      .returning();
    if (!created) throw new Error("fmea insert returned nothing");
    await history(
      tx,
      { workspaceId, recordType: FMEA_RECORD_TYPE, recordId: created.id },
      userId,
      "created",
    );
    return created;
  });
  await fmeaChanged(row, userId, FMEA_EVENTS.created);
  return row;
}

export async function updateFmea(
  row: FmeaRow,
  userId: string,
  input: FmeaInput,
) {
  if (input.ownerId) await assertMember(row.workspaceId, input.ownerId);
  const itemId = input.itemId !== undefined ? input.itemId : row.itemId;
  const operationId =
    input.operationId !== undefined
      ? input.operationId
      : input.itemId !== undefined && input.itemId !== row.itemId
        ? null
        : row.operationId;
  await resolveSubject(row.workspaceId, itemId, operationId);
  const values: Partial<FmeaRow> = { itemId, operationId };
  if (input.title !== undefined) values.title = input.title.trim();
  if (input.kind !== undefined) values.kind = input.kind;
  if (input.ownerId !== undefined) values.ownerId = input.ownerId;
  const changed = Object.keys(values).filter(
    (key) => values[key as keyof FmeaRow] !== row[key as keyof FmeaRow],
  );
  if (changed.length === 0) return;
  await db.transaction(async (tx) => {
    await tx.update(fmeaTable).set(values).where(eq(fmeaTable.id, row.id));
    await history(
      tx,
      {
        workspaceId: row.workspaceId,
        recordType: FMEA_RECORD_TYPE,
        recordId: row.id,
      },
      userId,
      "updated",
      Object.fromEntries(changed.map((key) => [key, true])),
    );
  });
  await fmeaChanged(row, userId, FMEA_EVENTS.updated, changed);
}

export async function deleteFmea(row: FmeaRow, userId: string) {
  await db.transaction(async (tx) => {
    await removeRecordData(tx, {
      workspaceId: row.workspaceId,
      recordType: FMEA_RECORD_TYPE,
      recordId: row.id,
    });
    await tx.delete(fmeaTable).where(eq(fmeaTable.id, row.id));
  });
  await fmeaChanged(row, userId, FMEA_EVENTS.deleted);
}

export type FmeaRowInput = {
  failureMode?: string;
  effect?: string | null;
  cause?: string | null;
  currentControls?: string | null;
  severity?: number;
  occurrence?: number;
  detection?: number;
  recommendedAction?: string | null;
  revisedSeverity?: number | null;
  revisedOccurrence?: number | null;
  revisedDetection?: number | null;
  position?: number;
};

const MAX_ROWS = 300;

function cleanRow(input: FmeaRowInput) {
  const values: Partial<FmeaLineRow> = {};
  for (const key of [
    "effect",
    "cause",
    "currentControls",
    "recommendedAction",
  ] as const) {
    if (input[key] !== undefined) values[key] = input[key]?.trim() || null;
  }
  if (input.failureMode !== undefined)
    values.failureMode = input.failureMode.trim();
  for (const key of [
    "severity",
    "occurrence",
    "detection",
    "revisedSeverity",
    "revisedOccurrence",
    "revisedDetection",
    "position",
  ] as const) {
    if (input[key] !== undefined)
      (values as Record<string, unknown>)[key] = input[key];
  }
  return values;
}

export async function addFmeaRow(
  row: FmeaRow,
  userId: string,
  input: FmeaRowInput & { failureMode: string },
) {
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`select 1 from ${fmeaTable} where ${fmeaTable.id} = ${row.id} for update`,
    );
    const [{ count, last } = { count: 0, last: -1 }] = await tx
      .select({
        count: sql<number>`count(*)::int`,
        last: sql<number>`coalesce(max(${fmeaRowTable.position}), -1)::int`,
      })
      .from(fmeaRowTable)
      .where(eq(fmeaRowTable.fmeaId, row.id));
    if (count >= MAX_ROWS) throw bad(`An FMEA holds at most ${MAX_ROWS} rows`);
    await tx.insert(fmeaRowTable).values({
      ...cleanRow(input),
      failureMode: input.failureMode.trim(),
      position: input.position ?? last + 1,
      workspaceId: row.workspaceId,
      fmeaId: row.id,
      createdBy: userId,
    });
    await touch(tx, row.id);
  });
  await fmeaChanged(row, userId, FMEA_EVENTS.updated, ["rows"]);
}

export async function updateFmeaRow(
  row: FmeaRow,
  rowId: string,
  userId: string,
  input: FmeaRowInput,
) {
  const values = cleanRow(input);
  if (Object.keys(values).length === 0) return;
  const updated = await db.transaction(async (tx) => {
    const rows = await tx
      .update(fmeaRowTable)
      .set(values)
      .where(and(eq(fmeaRowTable.id, rowId), eq(fmeaRowTable.fmeaId, row.id)))
      .returning({ id: fmeaRowTable.id });
    if (rows.length > 0) await touch(tx, row.id);
    return rows.length > 0;
  });
  if (!updated) throw notFound("Row not found");
  await fmeaChanged(row, userId, FMEA_EVENTS.updated, ["rows"]);
}

export async function deleteFmeaRow(
  row: FmeaRow,
  rowId: string,
  userId: string,
) {
  const removed = await db.transaction(async (tx) => {
    const rows = await tx
      .delete(fmeaRowTable)
      .where(and(eq(fmeaRowTable.id, rowId), eq(fmeaRowTable.fmeaId, row.id)))
      .returning({ id: fmeaRowTable.id });
    if (rows.length > 0) await touch(tx, row.id);
    return rows.length > 0;
  });
  if (!removed) throw notFound("Row not found");
  await fmeaChanged(row, userId, FMEA_EVENTS.updated, ["rows"]);
}
