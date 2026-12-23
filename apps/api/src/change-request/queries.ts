import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import db from "../database";
import {
  changeRequestCategoryTable,
  changeRequestItemTable,
  changeRequestTable,
  itemMethodTable,
  itemTable,
  projectTable,
  taskApprovalRequestTable,
  taskTable,
  userTable,
} from "../database/schema";
import { escapeLikePattern } from "../search/like-pattern";
import type { ChangeRequestRow } from "./access";
import {
  changeRequestActions,
  isDeletable,
  isEngineeringEditable,
} from "./stages";
import { type ChangeRequestStage, OPEN_STAGES } from "./types";

// Reads: the change request detail, lists and per-item lookups. Every read
// is scoped by workspace, and lists leave out change requests whose task is
// in a project the caller can't see (or in the trash).

export type Rights = { update: boolean; release: boolean };

const sourceItem = alias(itemTable, "cr_source_item");
const newItem = alias(itemTable, "cr_new_item");
const draftMethod = alias(itemMethodTable, "cr_draft_method");
const baseMethod = alias(itemMethodTable, "cr_base_method");
const releasedByUser = alias(userTable, "cr_released_by");
const createdByUser = alias(userTable, "cr_created_by");

const itemRefColumns = (table: typeof sourceItem | typeof newItem) => ({
  id: table.id,
  number: table.number,
  revision: table.revision,
  name: table.name,
  kind: table.kind,
  revisionStatus: table.revisionStatus,
  active: table.active,
});

type ItemRef = {
  id: string | null;
  number: string | null;
  revision: string | null;
  name: string | null;
  kind: string | null;
  revisionStatus: string | null;
  active: boolean | null;
};

function itemRef(row: ItemRef | null) {
  if (!row?.id) return null;
  return {
    id: row.id,
    number: row.number ?? "",
    revision: row.revision ?? "",
    name: row.name ?? "",
    kind: row.kind ?? "part",
    revisionStatus: row.revisionStatus ?? "draft",
    active: row.active ?? false,
  };
}

function methodRef(
  row: {
    id: string | null;
    version: number | null;
    status: string | null;
  } | null,
) {
  return row?.id
    ? { id: row.id, version: row.version ?? 0, status: row.status ?? "draft" }
    : null;
}

/** The affected items of change requests, in their order. */
export async function affectedItemsOf(changeRequestIds: readonly string[]) {
  if (changeRequestIds.length === 0) return [];
  const rows = await db
    .select({
      row: changeRequestItemTable,
      item: itemRefColumns(sourceItem),
      newItem: itemRefColumns(newItem),
      draft: {
        id: draftMethod.id,
        version: draftMethod.version,
        status: draftMethod.status,
      },
      base: {
        id: baseMethod.id,
        version: baseMethod.version,
        status: baseMethod.status,
      },
    })
    .from(changeRequestItemTable)
    .leftJoin(sourceItem, eq(sourceItem.id, changeRequestItemTable.itemId))
    .leftJoin(newItem, eq(newItem.id, changeRequestItemTable.newItemId))
    .leftJoin(
      draftMethod,
      eq(draftMethod.id, changeRequestItemTable.draftMethodId),
    )
    .leftJoin(
      baseMethod,
      eq(baseMethod.id, changeRequestItemTable.baseMethodId),
    )
    .where(
      inArray(changeRequestItemTable.changeRequestId, [...changeRequestIds]),
    )
    .orderBy(
      asc(changeRequestItemTable.position),
      asc(changeRequestItemTable.createdAt),
    );
  return rows.map(({ row, item, newItem: created, draft, base }) => ({
    changeRequestId: row.changeRequestId,
    id: row.id,
    changeType: row.changeType,
    position: row.position,
    note: row.note,
    item: itemRef(item),
    newItem: itemRef(created),
    draftMethod: methodRef(draft),
    baseMethod: methodRef(base),
    supersessionMode: row.supersessionMode ?? null,
    discontinuedOn: row.discontinuedOn ?? null,
    effectiveFrom: row.effectiveFrom ?? null,
    releasedAt: row.releasedAt,
  }));
}

export type AffectedItem = Awaited<ReturnType<typeof affectedItemsOf>>[number];

/** The approval the stage cares about: the task's newest live request. */
async function approvalState(taskId: string, stage: ChangeRequestStage) {
  const [request] = await db
    .select({
      id: taskApprovalRequestTable.id,
      status: taskApprovalRequestTable.status,
    })
    .from(taskApprovalRequestTable)
    .where(
      and(
        eq(taskApprovalRequestTable.taskId, taskId),
        sql`${taskApprovalRequestTable.status} <> 'cancelled'`,
      ),
    )
    .orderBy(desc(taskApprovalRequestTable.createdAt))
    .limit(1);
  if (!request) return { state: "none" as const, requestId: null };
  // Back in draft, only a pending request matters; an old decision is
  // history of an earlier round. A released change keeps who approved it.
  const reviewed =
    stage === "in_review" || stage === "approved" || stage === "released";
  if (!reviewed && request.status !== "pending") {
    return { state: "none" as const, requestId: null };
  }
  return {
    state: request.status as
      | "pending"
      | "approved"
      | "rejected"
      | "changes_requested",
    requestId: request.id,
  };
}

/** The full change request as the API returns it. */
export async function changeRequestDetail(
  changeRequestId: string,
  rights: Rights,
) {
  const [row] = await db
    .select({
      changeRequest: changeRequestTable,
      title: taskTable.title,
      taskNumber: taskTable.number,
      projectId: taskTable.projectId,
      projectSlug: projectTable.slug,
      categoryName: changeRequestCategoryTable.name,
      releasedByName: releasedByUser.name,
      createdByName: createdByUser.name,
    })
    .from(changeRequestTable)
    .innerJoin(taskTable, eq(taskTable.id, changeRequestTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(
      changeRequestCategoryTable,
      eq(changeRequestCategoryTable.id, changeRequestTable.categoryId),
    )
    .leftJoin(
      releasedByUser,
      eq(releasedByUser.id, changeRequestTable.releasedBy),
    )
    .leftJoin(createdByUser, eq(createdByUser.id, changeRequestTable.createdBy))
    .where(eq(changeRequestTable.id, changeRequestId))
    .limit(1);
  if (!row) return null;
  const cr = row.changeRequest;
  const items = (await affectedItemsOf([cr.id])).map(
    ({ changeRequestId: _owner, ...item }) => item,
  );
  const stage = cr.stage;
  return {
    id: cr.id,
    workspaceId: cr.workspaceId,
    number: cr.number,
    stage,
    title: row.title,
    taskId: cr.taskId,
    taskNumber: row.taskNumber ?? null,
    projectId: row.projectId,
    projectSlug: row.projectSlug,
    category:
      cr.categoryId && row.categoryName
        ? { id: cr.categoryId, name: row.categoryName }
        : null,
    reason: cr.reason,
    stageChangedAt: cr.stageChangedAt,
    releasedAt: cr.releasedAt,
    releasedBy:
      cr.releasedBy && row.releasedByName
        ? { id: cr.releasedBy, name: row.releasedByName }
        : null,
    createdBy:
      cr.createdBy && row.createdByName
        ? { id: cr.createdBy, name: row.createdByName }
        : null,
    createdAt: cr.createdAt,
    updatedAt: cr.updatedAt,
    items,
    approval: await approvalState(cr.taskId, stage),
    allowedActions: changeRequestActions(stage, rights),
    canEditItems: rights.update && isEngineeringEditable(stage),
    canDelete: rights.update && isDeletable(stage),
    releaseProgress: {
      released: items.filter((item) => item.releasedAt !== null).length,
      total: items.length,
    },
  };
}

export type ChangeRequestDetail = NonNullable<
  Awaited<ReturnType<typeof changeRequestDetail>>
>;

/** The change request a task carries, if any (task in the workspace). */
export async function changeRequestIdOfTask(taskId: string) {
  const [row] = await db
    .select({ id: changeRequestTable.id })
    .from(changeRequestTable)
    .where(eq(changeRequestTable.taskId, taskId))
    .limit(1);
  return row?.id ?? null;
}

export type ListQuery = {
  stage: "open" | "all" | ChangeRequestStage;
  categoryId?: string;
  itemId?: string;
  q?: string;
  limit: number;
  offset: number;
};

/**
 * Change requests that touch the item (changed, replaced or created), on any
 * revision of its number: the change that made revision B belongs to the
 * history of A and C too.
 */
export function touchesItem(itemId: string): SQL {
  const family = sql`(select r.id from item me join item r on r.workspace_id = me.workspace_id and r.kind = me.kind and lower(r.number) = lower(me.number) where me.id = ${itemId})`;
  return sql`exists (select 1 from ${changeRequestItemTable} where ${changeRequestItemTable.changeRequestId} = ${changeRequestTable.id} and (${changeRequestItemTable.itemId} in ${family} or ${changeRequestItemTable.newItemId} in ${family}))`;
}

export function listConditions(
  workspaceId: string,
  query: Omit<ListQuery, "limit" | "offset">,
  hiddenProjectIds: readonly string[],
) {
  const conditions: (SQL | undefined)[] = [
    eq(changeRequestTable.workspaceId, workspaceId),
    isNull(taskTable.deletedAt),
    hiddenProjectIds.length > 0
      ? notInArray(taskTable.projectId, [...hiddenProjectIds])
      : undefined,
  ];
  if (query.stage === "open") {
    conditions.push(inArray(changeRequestTable.stage, [...OPEN_STAGES]));
  } else if (query.stage !== "all") {
    conditions.push(eq(changeRequestTable.stage, query.stage));
  }
  if (query.categoryId) {
    conditions.push(eq(changeRequestTable.categoryId, query.categoryId));
  }
  if (query.itemId) conditions.push(touchesItem(query.itemId));
  const text = query.q?.trim();
  if (text) {
    const pattern = `%${escapeLikePattern(text)}%`;
    conditions.push(
      or(
        ilike(changeRequestTable.number, pattern),
        ilike(taskTable.title, pattern),
      ),
    );
  }
  return and(...conditions);
}

export async function listChangeRequests(
  workspaceId: string,
  query: ListQuery,
  hiddenProjectIds: readonly string[],
) {
  const where = listConditions(workspaceId, query, hiddenProjectIds);
  const [rows, [totalRow]] = await Promise.all([
    db
      .select({
        changeRequest: changeRequestTable,
        title: taskTable.title,
        projectId: taskTable.projectId,
        categoryName: changeRequestCategoryTable.name,
      })
      .from(changeRequestTable)
      .innerJoin(taskTable, eq(taskTable.id, changeRequestTable.taskId))
      .leftJoin(
        changeRequestCategoryTable,
        eq(changeRequestCategoryTable.id, changeRequestTable.categoryId),
      )
      .where(where)
      .orderBy(desc(changeRequestTable.createdAt), desc(changeRequestTable.id))
      .limit(query.limit)
      .offset(query.offset),
    db
      .select({ total: count() })
      .from(changeRequestTable)
      .innerJoin(taskTable, eq(taskTable.id, changeRequestTable.taskId))
      .where(where),
  ]);
  const items = await affectedItemsOf(rows.map((row) => row.changeRequest.id));
  const byChange = new Map<string, AffectedItem[]>();
  for (const item of items) {
    const list = byChange.get(item.changeRequestId) ?? [];
    list.push(item);
    byChange.set(item.changeRequestId, list);
  }
  return {
    changeRequests: rows.map(({ changeRequest: cr, ...row }) => {
      const affected = byChange.get(cr.id) ?? [];
      return {
        id: cr.id,
        number: cr.number,
        stage: cr.stage,
        title: row.title,
        taskId: cr.taskId,
        projectId: row.projectId,
        category:
          cr.categoryId && row.categoryName
            ? { id: cr.categoryId, name: row.categoryName }
            : null,
        items: affected.slice(0, 5).flatMap((item) => {
          const shown = item.item ?? item.newItem;
          if (!shown) return [];
          return [
            {
              changeType: item.changeType,
              number: shown.number,
              revision: shown.revision,
              name: shown.name,
              newRevision:
                item.changeType === "revision"
                  ? (item.newItem?.revision ?? null)
                  : null,
            },
          ];
        }),
        itemCount: affected.length,
        stageChangedAt: cr.stageChangedAt,
        releasedAt: cr.releasedAt,
        createdAt: cr.createdAt,
        updatedAt: cr.updatedAt,
      };
    }),
    total: Number(totalRow?.total ?? 0),
  };
}

/** Open change requests that touch any of the items, per item. */
export async function openChangesByItem(
  workspaceId: string,
  itemIds: readonly string[],
  exceptChangeRequestId?: string,
) {
  if (itemIds.length === 0) return new Map<string, string[]>();
  const rows = await db
    .select({
      number: changeRequestTable.number,
      itemId: changeRequestItemTable.itemId,
    })
    .from(changeRequestItemTable)
    .innerJoin(
      changeRequestTable,
      eq(changeRequestTable.id, changeRequestItemTable.changeRequestId),
    )
    .innerJoin(taskTable, eq(taskTable.id, changeRequestTable.taskId))
    .where(
      and(
        eq(changeRequestTable.workspaceId, workspaceId),
        isNull(taskTable.deletedAt),
        inArray(changeRequestTable.stage, [...OPEN_STAGES]),
        inArray(changeRequestItemTable.itemId, [...itemIds]),
        exceptChangeRequestId
          ? sql`${changeRequestTable.id} <> ${exceptChangeRequestId}`
          : undefined,
      ),
    );
  const out = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.itemId) continue;
    const list = out.get(row.itemId) ?? [];
    list.push(row.number);
    out.set(row.itemId, list);
  }
  return out;
}

export type { ChangeRequestRow };
