import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
} from "@margaya/apps";
import {
  and,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { Executor } from "../approval-policy/service";
import db from "../database";
import {
  columnTable,
  customFieldDefinitionTable,
  customFieldValueTable,
  intakeFormTable,
  itemTable,
  type PurchaseOrderStatus,
  projectTable,
  purchaseOrderTable,
  recordTaskLinkTable,
  supplierItemTable,
  supplierTable,
  taskApprovalRequestTable,
  taskItemTable,
  taskTable,
  unitTable,
  userTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { linkProblems, setTaskItems, taskItemsOf } from "../item/task-items";
import { createPurchaseOrder } from "../purchase-order/create";
import {
  PURCHASE_ORDER_RECORD_TYPE,
  SUPPLIER_RECORD_TYPE,
} from "../purchasing/types";
import { linkRecordToTask } from "../record-link/service";
import { escapeLikePattern } from "../search/like-pattern";
import {
  insertTaskInTransaction,
  prepareTaskCreate,
  publishTaskCreated,
} from "../task/controllers/create-task";
import { landingColumns, openToNewTasks } from "../task/landing";
import { moveRecordCard } from "../task/move-card";
import {
  completedColumn,
  entryColumn,
  inTriageColumnSql,
  PLANNED_STATUS,
  type TaskGroup,
  taskColumnJoin,
  taskGroupSql,
} from "../task/scope";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { assertQuantityFitsUnit } from "../unit/service";
import { assertPreflight, withSafePosting } from "../utils/posting";
import { assertProjectPermission } from "../utils/project-permission-probe";
import {
  getWorkspaceTimezone,
  localDateString,
  startOfLocalDayUtc,
} from "../utils/timezone";
import { bad, cleanNotes, requiredLine } from "./clean";
import { loadSupplier } from "./lookup";
import { liveProject, loadPurchasingSettings } from "./settings";
import { cleanNumber } from "./supplier-items";
import { MAX_NOTES } from "./types";

// Purchase requests are ordinary tasks of one project, chosen in the
// Purchasing settings. Nothing marks a task as a request: this file reads
// the project's tasks and the links other features keep (items on the task,
// a linked supplier, the orders made from it). Tasks, boards and every other
// project know nothing about it.

export const REQUEST_NOT_FOUND = "Purchase request not found";
const NO_PROJECT =
  "Choose the project for purchase requests in the Purchasing settings first";

export const REQUEST_BLOCKS = [
  "ordered",
  "approval_pending",
  "changes_requested",
  "rejected",
  "closed",
] as const;
export type RequestBlock = (typeof REQUEST_BLOCKS)[number];

const BLOCK_MESSAGES: Record<Exclude<RequestBlock, "ordered">, string> = {
  approval_pending:
    "This request is waiting for approval. Order it once it is approved.",
  changes_requested:
    "The approver asked for changes to this request. Ask for approval again first.",
  rejected: "This request was rejected.",
  closed: "This request is closed. Open it again to order it.",
};

/** An order of the request that still stands: a cancelled one doesn't. */
const standingOrder = (taskId: SQL | typeof taskTable.id) => sql`exists (
  select 1 from ${purchaseOrderTable}
  where ${purchaseOrderTable.status} <> 'cancelled'
    and (${purchaseOrderTable.requestTaskId} = ${taskId}
      or ${purchaseOrderTable.id} in (
        select ${recordTaskLinkTable.recordId} from ${recordTaskLinkTable}
        where ${recordTaskLinkTable.recordType} = ${PURCHASE_ORDER_RECORD_TYPE}
          and ${recordTaskLinkTable.taskId} = ${taskId}))
)`;

/** The last approval asked for and not withdrawn. */
const lastApproval = sql<string | null>`(
  select ${taskApprovalRequestTable.status} from ${taskApprovalRequestTable}
  where ${taskApprovalRequestTable.taskId} = ${taskTable.id}
    and ${taskApprovalRequestTable.status} <> 'cancelled'
  order by ${taskApprovalRequestTable.createdAt} desc limit 1
)`;

/** Why a request can't become an order now, or null when it can. */
export function requestBlock(input: {
  ordered: boolean;
  approval: string | null;
  group: TaskGroup;
}): RequestBlock | null {
  if (input.ordered) return "ordered";
  if (input.approval === "pending") return "approval_pending";
  if (input.approval === "changes_requested") return "changes_requested";
  if (input.approval === "rejected" || input.group === "cancelled") {
    return "rejected";
  }
  return input.group === "completed" ? "closed" : null;
}

/** The request project when it is set, live and visible to the caller. */
async function requestProject(workspaceId: string, hidden: readonly string[]) {
  const settings = await loadPurchasingSettings(db, workspaceId);
  const project = await liveProject(db, workspaceId, settings.requestProjectId);
  return {
    project: project && !hidden.includes(project.id) ? project : null,
    hidden: project !== null && hidden.includes(project.id),
  };
}

const selection = {
  id: taskTable.id,
  title: taskTable.title,
  number: taskTable.number,
  projectId: taskTable.projectId,
  slug: projectTable.slug,
  dueDate: taskTable.dueDate,
  createdAt: taskTable.createdAt,
  statusName: columnTable.name,
  group: taskGroupSql,
  approval: lastApproval,
  ordered: sql<boolean>`${standingOrder(taskTable.id)}`,
  requesterId: userTable.id,
  requesterName: userTable.name,
  itemCount: sql<number>`(select count(*)::int from ${taskItemTable} where ${taskItemTable.taskId} = ${taskTable.id})`,
};

function requestRows(where: SQL | undefined) {
  return db
    .select(selection)
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(columnTable, taskColumnJoin)
    .leftJoin(userTable, eq(userTable.id, taskTable.createdBy))
    .where(where)
    .$dynamic();
}
type RequestRow = Awaited<ReturnType<typeof requestRows>>[number];

/** Orders made from, or linked to, these requests; newest first. */
async function ordersOf(executor: Executor, taskIds: string[]) {
  const byTask = new Map<
    string,
    {
      id: string;
      number: string;
      status: PurchaseOrderStatus;
      projectId: string | null;
    }[]
  >();
  if (taskIds.length === 0) return byTask;
  const order = {
    id: purchaseOrderTable.id,
    number: purchaseOrderTable.number,
    status: purchaseOrderTable.status,
    projectId: purchaseOrderTable.projectId,
    createdAt: purchaseOrderTable.createdAt,
  };
  const [own, linked] = [
    await executor
      .select({ ...order, taskId: purchaseOrderTable.requestTaskId })
      .from(purchaseOrderTable)
      .where(inArray(purchaseOrderTable.requestTaskId, taskIds)),
    await executor
      .select({ ...order, taskId: recordTaskLinkTable.taskId })
      .from(recordTaskLinkTable)
      .innerJoin(
        purchaseOrderTable,
        eq(purchaseOrderTable.id, recordTaskLinkTable.recordId),
      )
      .where(
        and(
          eq(recordTaskLinkTable.recordType, PURCHASE_ORDER_RECORD_TYPE),
          inArray(recordTaskLinkTable.taskId, taskIds),
        ),
      ),
  ];
  const rows = [...own, ...linked].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
  );
  for (const { taskId, createdAt: _, ...order } of rows) {
    if (!taskId) continue;
    const list = byTask.get(taskId) ?? [];
    if (!list.some((row) => row.id === order.id)) list.push(order);
    byTask.set(taskId, list);
  }
  return byTask;
}

const inHiddenProject = (
  order: { projectId: string | null },
  hidden: readonly string[],
) => order.projectId !== null && hidden.includes(order.projectId);

type SupplierRef = { id: string; number: string; name: string };

/**
 * The supplier each request asks for: one linked to the task, else one whose
 * name or number someone typed in a text field of the request form.
 */
async function suppliersOf(workspaceId: string, taskIds: string[]) {
  const byTask = new Map<string, SupplierRef>();
  if (taskIds.length === 0) return byTask;
  const ref = {
    id: supplierTable.id,
    number: supplierTable.number,
    name: supplierTable.name,
  };
  const [typed, linked] = await Promise.all([
    db
      .select({ ...ref, taskId: customFieldValueTable.taskId })
      .from(customFieldValueTable)
      .innerJoin(
        customFieldDefinitionTable,
        eq(customFieldDefinitionTable.id, customFieldValueTable.fieldId),
      )
      .innerJoin(
        supplierTable,
        and(
          eq(supplierTable.workspaceId, workspaceId),
          sql`lower(trim(${customFieldValueTable.value})) in (lower(${supplierTable.name}), lower(${supplierTable.number}))`,
        ),
      )
      .where(
        and(
          inArray(customFieldValueTable.taskId, taskIds),
          eq(customFieldDefinitionTable.type, "text"),
        ),
      ),
    db
      .select({ ...ref, taskId: recordTaskLinkTable.taskId })
      .from(recordTaskLinkTable)
      .innerJoin(
        supplierTable,
        eq(supplierTable.id, recordTaskLinkTable.recordId),
      )
      .where(
        and(
          eq(recordTaskLinkTable.workspaceId, workspaceId),
          eq(recordTaskLinkTable.recordType, SUPPLIER_RECORD_TYPE),
          inArray(recordTaskLinkTable.taskId, taskIds),
        ),
      )
      .orderBy(desc(recordTaskLinkTable.createdAt)),
  ]);
  // Linked ones second, oldest last, so the first link wins.
  for (const { taskId, ...supplier } of [...typed, ...linked]) {
    byTask.set(taskId, supplier);
  }
  return byTask;
}

async function shapeRequests(
  workspaceId: string,
  rows: RequestRow[],
  hidden: readonly string[],
) {
  const ids = rows.map((row) => row.id);
  const [orders, suppliers] = await Promise.all([
    ordersOf(db, ids),
    suppliersOf(workspaceId, ids),
  ]);
  return rows.map((row) => {
    const own = orders.get(row.id) ?? [];
    const order =
      own.find((entry) => entry.status !== "cancelled") ?? own[0] ?? null;
    return {
      taskId: row.id,
      key: formatTaskKey(row.slug, row.number),
      title: row.title,
      projectId: row.projectId,
      statusName: row.statusName,
      group: row.group,
      dueDate: row.dueDate,
      createdAt: row.createdAt,
      requester: row.requesterId
        ? { id: row.requesterId, name: row.requesterName ?? "" }
        : null,
      itemCount: row.itemCount,
      supplier: suppliers.get(row.id) ?? null,
      // Ordered in a project the caller can't see: no word of which order.
      order:
        order && !inHiddenProject(order, hidden)
          ? { id: order.id, number: order.number, status: order.status }
          : null,
      blockedBy: requestBlock(row),
    };
  });
}

export type RequestListQuery = {
  q?: string;
  status?: "open" | "ordered" | "closed" | "all";
  limit: number;
  offset: number;
};

const inProject = (projectId: string) =>
  and(
    eq(taskTable.projectId, projectId),
    isNull(taskTable.deletedAt),
    isNull(taskTable.archivedAt),
  );

export async function listRequests(
  workspaceId: string,
  query: RequestListQuery,
  viewer: { hiddenProjectIds: readonly string[]; readIntake: boolean },
) {
  const { project, hidden } = await requestProject(
    workspaceId,
    viewer.hiddenProjectIds,
  );
  const empty = { requests: [], total: 0, inIntake: 0, formPath: null };
  if (!project) return { project: null, projectHidden: hidden, ...empty };

  const text = query.q?.trim();
  const pattern = text ? `%${escapeLikePattern(text)}%` : null;
  const ordered = standingOrder(taskTable.id);
  const closed = sql`${taskGroupSql} in ('completed', 'cancelled')`;
  const status = query.status ?? "all";
  const where = and(
    inProject(project.id),
    // Requests nobody accepted yet stay in the project's Intake.
    sql`not ${inTriageColumnSql}`,
    pattern
      ? or(
          ilike(taskTable.title, pattern),
          sql`(${projectTable.slug} || '-' || ${taskTable.number}) ilike ${pattern}`,
        )
      : undefined,
    status === "open"
      ? sql`not ${ordered} and not ${closed}`
      : status === "ordered"
        ? ordered
        : status === "closed"
          ? sql`not ${ordered} and ${closed}`
          : undefined,
  );
  const [rows, [total], [waiting], [form]] = await Promise.all([
    requestRows(where)
      .orderBy(desc(taskTable.createdAt), desc(taskTable.id))
      .limit(query.limit)
      .offset(query.offset),
    db
      .select({ value: count() })
      .from(taskTable)
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .leftJoin(columnTable, taskColumnJoin)
      .where(where),
    db
      .select({ value: count() })
      .from(taskTable)
      .where(and(inProject(project.id), inTriageColumnSql)),
    db
      .select({ token: intakeFormTable.token })
      .from(intakeFormTable)
      .innerJoin(projectTable, eq(projectTable.id, intakeFormTable.projectId))
      .where(
        and(
          eq(intakeFormTable.projectId, project.id),
          eq(intakeFormTable.enabled, true),
          eq(projectTable.intakeEnabled, true),
        ),
      )
      .limit(1),
  ]);
  return {
    project,
    projectHidden: false,
    requests: await shapeRequests(workspaceId, rows, viewer.hiddenProjectIds),
    total: total?.value ?? 0,
    inIntake: viewer.readIntake ? (waiting?.value ?? 0) : 0,
    formPath: form ? `/request-form/${form.token}` : null,
  };
}

/** One request, only while it is in the request project. */
async function loadRequest(
  workspaceId: string,
  taskId: string,
  hidden: readonly string[],
) {
  const { project } = await requestProject(workspaceId, hidden);
  const [row] = project
    ? await requestRows(
        and(
          eq(taskTable.id, taskId),
          inProject(project.id),
          sql`not ${inTriageColumnSql}`,
        ),
      ).limit(1)
    : [];
  const [request] = row ? await shapeRequests(workspaceId, [row], hidden) : [];
  if (!request) throw new HTTPException(404, { message: REQUEST_NOT_FOUND });
  return request;
}

/** What an order would hold: things to buy, not outputs or mentions. */
async function itemsToBuy(taskId: string) {
  return (await taskItemsOf(taskId)).filter((row) => row.role === "material");
}

/** A request with its items and the supplier to suggest for the order. */
export async function requestDetail(
  workspaceId: string,
  taskId: string,
  hidden: readonly string[],
) {
  const request = await loadRequest(workspaceId, taskId, hidden);
  const items = await itemsToBuy(taskId);
  let { supplier } = request;
  if (!supplier && items.length > 0) {
    const [preferred] = await db
      .select({
        id: supplierTable.id,
        number: supplierTable.number,
        name: supplierTable.name,
      })
      .from(supplierItemTable)
      .innerJoin(
        supplierTable,
        eq(supplierTable.id, supplierItemTable.supplierId),
      )
      .where(
        and(
          eq(supplierItemTable.workspaceId, workspaceId),
          eq(supplierItemTable.preferred, true),
          inArray(
            supplierItemTable.itemId,
            items.map((row) => row.item.id),
          ),
          inArray(supplierTable.status, ["active", "pending"]),
        ),
      )
      .limit(1);
    supplier = preferred ?? null;
  }
  return {
    ...request,
    suggestedSupplier: supplier,
    items: items.map(({ item, quantity, unit }) => ({
      id: item.id,
      number: item.number,
      revision: item.revision,
      name: item.name,
      quantity,
      unitCode: unit.code,
    })),
  };
}

export type NewRequest = {
  title: string;
  description?: string | null;
  /** YYYY-MM-DD; becomes the task's due date. */
  neededBy?: string | null;
  supplierId?: string | null;
  items?: { itemId: string; quantity: string }[];
  acknowledgedWarnings?: string[];
  idempotencyKey?: string | null;
};

/** The request's items, checked before the task exists. */
async function checkItems(
  workspaceId: string,
  wanted: { itemId: string; quantity: string }[],
  acknowledgedWarnings: string[] | undefined,
) {
  if (wanted.length === 0) return [];
  const ids = [...new Set(wanted.map((row) => row.itemId))];
  if (ids.length !== wanted.length) bad("items: each item appears once");
  const rows = await db
    .select({ item: itemTable, unit: unitTable })
    .from(itemTable)
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(
      and(eq(itemTable.workspaceId, workspaceId), inArray(itemTable.id, ids)),
    );
  if (rows.length !== ids.length) {
    bad("items: an item isn't in this workspace");
  }
  const units = new Map(rows.map((row) => [row.item.id, row.unit]));
  const items = wanted.map((row) => {
    const quantity = cleanNumber(row.quantity, "items.quantity", {
      digits: 12,
      decimals: 6,
    });
    const unit = units.get(row.itemId);
    if (unit) assertQuantityFitsUnit(quantity, unit);
    return { itemId: row.itemId, quantity };
  });
  assertPreflight(
    await linkProblems(
      workspaceId,
      rows.map((row) => row.item),
    ),
    acknowledgedWarnings,
  );
  return items;
}

/**
 * A request from the Purchasing page: a normal task in the request project,
 * with its items and supplier linked. The route checked purchase_order:read;
 * creating the task needs task:create in that project.
 */
export async function createRequest(
  c: Context,
  input: { workspaceId: string; userId: string; hidden: readonly string[] },
  body: NewRequest,
) {
  const { workspaceId, userId, hidden } = input;
  const { project } = await requestProject(workspaceId, hidden);
  if (!project) throw new HTTPException(409, { message: NO_PROJECT });
  await assertProjectPermission(
    c,
    project.id,
    { task: ["create"] },
    {
      notFound: NO_PROJECT,
      forbidden: "You can't create tasks in the purchase request project",
    },
  );
  const title = requiredLine(body.title, "title", 500);
  const description = cleanNotes(body.description, "description", MAX_NOTES);
  if (body.supplierId) await loadSupplier(db, workspaceId, body.supplierId);
  const items = await checkItems(
    workspaceId,
    body.items ?? [],
    body.acknowledgedWarnings,
  );
  const timezone = await getWorkspaceTimezone(workspaceId);
  const columns = await landingColumns(db, project.id);
  const prepared = await prepareTaskCreate({
    projectId: project.id,
    currentUserId: userId,
    assigneeIds: [],
    title,
    description: description ?? "",
    dueDate: body.neededBy
      ? startOfLocalDayUtc(body.neededBy, timezone)
      : undefined,
    status: entryColumn(columns.filter(openToNewTasks))?.slug ?? PLANNED_STATUS,
  });
  const { result: task } = await withSafePosting(
    {
      workspaceId,
      userId,
      scope: "purchasing.request_create",
      recordType: "task",
      // There is no task to lock yet; the key makes a retry safe.
      recordId: "new",
      idempotencyKey: body.idempotencyKey,
      lock: async () => true,
    },
    async (_, context) => {
      const { tx } = context;
      const created = await insertTaskInTransaction(tx, prepared);
      if (body.supplierId) {
        await linkRecordToTask(tx, {
          workspaceId,
          recordType: SUPPLIER_RECORD_TYPE,
          recordId: body.supplierId,
          taskId: created.id,
          userId,
        });
      }
      context.afterCommit(() =>
        publishTaskCreated(created, prepared, { source: "purchase_request" }),
      );
      return { id: created.id, number: created.number };
    },
  );
  const key = formatTaskKey(project.slug, task.number);
  // Also on a retry, when the first try stopped before the items were linked.
  if (items.length > 0 && (await taskItemsOf(task.id)).length === 0) {
    await setTaskItems({
      task: { id: task.id, projectId: project.id, workspaceId, key, title },
      userId,
      items: items.map((row) => ({ ...row, role: "material" })),
      acknowledgedWarnings: body.acknowledgedWarnings,
    });
  }
  return loadRequest(workspaceId, task.id, hidden);
}

/**
 * How many purchase units cover `quantity`, rounded up to what the unit can
 * count: 250 pieces in boxes of 100 are 3 boxes.
 */
export function purchaseQuantity(
  quantity: string,
  factor: string,
  decimals: number,
): string {
  const rounded = divideDecimal(quantity, factor, decimals);
  if (compareDecimal(multiplyDecimal(rounded, factor, 12), quantity) >= 0) {
    return rounded;
  }
  const step = decimals === 0 ? "1" : `0.${"0".repeat(decimals - 1)}1`;
  return addDecimal(rounded, step, decimals);
}

/** Order lines for the request's items, in the supplier's own units. */
async function orderLines(
  workspaceId: string,
  supplierId: string,
  request: { taskId: string; title: string },
) {
  const items = await itemsToBuy(request.taskId);
  if (items.length === 0) {
    return [
      { kind: "text" as const, description: request.title, quantity: "1" },
    ];
  }
  const supplied = await db
    .select({
      itemId: supplierItemTable.itemId,
      factor: supplierItemTable.conversionFactor,
      ownUnitId: itemTable.unitId,
      unitId: unitTable.id,
      decimals: unitTable.decimals,
    })
    .from(supplierItemTable)
    .innerJoin(itemTable, eq(itemTable.id, supplierItemTable.itemId))
    .innerJoin(unitTable, eq(unitTable.id, supplierItemTable.purchaseUnitId))
    .where(
      and(
        eq(supplierItemTable.workspaceId, workspaceId),
        eq(supplierItemTable.supplierId, supplierId),
      ),
    );
  const byItem = new Map(supplied.map((row) => [row.itemId, row]));
  return items.map(({ item, quantity, unit }) => {
    const pack = byItem.get(item.id);
    // A request without a quantity asks for one.
    const wanted = quantity ?? "1";
    if (pack && unit.id === pack.ownUnitId) {
      return {
        itemId: item.id,
        quantity: purchaseQuantity(wanted, pack.factor, pack.decimals),
      };
    }
    return { itemId: item.id, quantity: wanted, unitId: unit.id };
  });
}

/**
 * Makes a draft order from a request, once. The task's row lock makes two
 * people at once take turns, and the second one finds the first one's order.
 * Cancelling or deleting that order frees the request again.
 */
export async function orderFromRequest(input: {
  workspaceId: string;
  userId: string;
  taskId: string;
  supplierId: string;
  hidden: readonly string[];
  idempotencyKey?: string | null;
}): Promise<{ id: string; number: string }> {
  const { workspaceId, userId, taskId } = input;
  const request = await loadRequest(workspaceId, taskId, input.hidden);
  const supplier = await loadSupplier(db, workspaceId, input.supplierId);
  const [lines, timezone] = await Promise.all([
    orderLines(workspaceId, supplier.id, request),
    getWorkspaceTimezone(workspaceId),
  ]);
  const { result } = await withSafePosting(
    {
      workspaceId,
      userId,
      scope: "purchasing.request_order",
      recordType: "task",
      recordId: taskId,
      idempotencyKey: input.idempotencyKey,
      notFoundMessage: REQUEST_NOT_FOUND,
      lock: async (tx) => {
        const [task] = await tx
          .select({ id: taskTable.id })
          .from(taskTable)
          .where(
            and(
              eq(taskTable.id, taskId),
              eq(taskTable.projectId, request.projectId),
              isNull(taskTable.deletedAt),
            ),
          )
          // Not "for update": comments and other links stay free.
          .for("no key update");
        return task;
      },
    },
    async (_task, context) => {
      const { tx } = context;
      const standing = ((await ordersOf(tx, [taskId])).get(taskId) ?? []).find(
        (order) => order.status !== "cancelled",
      );
      if (standing) {
        throw new HTTPException(409, {
          message: inHiddenProject(standing, input.hidden)
            ? "This request is ordered already"
            : `This request is ordered already, on ${standing.number}`,
        });
      }
      const [state] = await tx
        .select({ approval: lastApproval, group: taskGroupSql })
        .from(taskTable)
        .leftJoin(columnTable, taskColumnJoin)
        .where(eq(taskTable.id, taskId));
      const block = state
        ? requestBlock({ ordered: false, ...state })
        : "closed";
      if (block && block !== "ordered") {
        assertPreflight([
          {
            code: `request_${block}`,
            severity: "block",
            message: BLOCK_MESSAGES[block],
            target: { type: "task", id: taskId },
          },
        ]);
      }
      const order = await createPurchaseOrder(context, {
        workspaceId,
        userId,
        supplierId: supplier.id,
        requiredDate: request.dueDate
          ? localDateString(request.dueDate, timezone)
          : null,
        taskId,
        lines,
      });
      // P3-2: when the setting says so, the request reads as done once it is
      // ordered. The order stays linked either way; a column that asks for
      // an approval is never entered this way.
      const settings = await loadPurchasingSettings(tx, workspaceId);
      if (settings.requestDoneOnOrder) {
        const columns = (await landingColumns(tx, request.projectId)).filter(
          (column) => !column.requiresApproval,
        );
        await moveRecordCard(context, {
          taskId,
          projectId: request.projectId,
          userId,
          column: completedColumn(columns),
          stayInGroup: true,
        });
      }
      context.afterCommit(() =>
        publishEvent("record.task_linked", {
          workspaceId,
          recordType: PURCHASE_ORDER_RECORD_TYPE,
          recordId: order.id,
          taskId,
          projectId: request.projectId,
          userId,
        }),
      );
      return order;
    },
  );
  return result;
}
