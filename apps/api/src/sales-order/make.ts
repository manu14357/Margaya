import { addDecimal, compareDecimal, roundDecimal } from "@margaya/apps";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { configureNewOrder } from "../configurator/configure";
import { loadFamily } from "../configurator/family";
import { type ConfigurationRow, configurationOf } from "../configurator/uses";
import { loadCustomer } from "../customer/service";
import db from "../database";
import {
  columnTable,
  salesOrderLineTable,
  salesOrderWorkTable,
  taskTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import {
  type Executor,
  loadStockItems,
  stockItemLabel,
} from "../inventory/catalog";
import { isProductionAppOn } from "../production/platform";
import { requestHiddenProjectIds } from "../project/visibility";
import { isPurchasingAppOn } from "../purchasing/platform";
import { linkRecordToTask } from "../record-link/service";
import { salesSettings } from "../sales/settings";
import { SALES_ORDER_RECORD_TYPE } from "../sales/types";
import { createRequest } from "../supplier/requests";
import {
  type CreateTaskInput,
  insertTaskInTransaction,
  prepareTaskCreate,
  publishTaskCreated,
} from "../task/controllers/create-task";
import { landingColumns, openToNewTasks } from "../task/landing";
import { entryColumn, PLANNED_STATUS } from "../task/scope";
import { addTemplateParts, templateTaskInput } from "../task-template/apply";
import { getTemplate, type TemplateResponse } from "../task-template/templates";
import {
  assertPreflight,
  type PostingContext,
  type PostingProblem,
} from "../utils/posting";
import { assertProjectPermission } from "../utils/project-permission-probe";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { getWorkspaceTimezone, startOfLocalDayUtc } from "../utils/timezone";
import { createWorkOrder, prepareOrderTask } from "../work-order/service";
import { loadProductionSettings } from "../work-order/settings";
import {
  acknowledgeInHistory,
  assertAllowed,
  type OrderCall,
  onOrder,
} from "./action";
import {
  announceOrder,
  loadOrder,
  loadOrderLines,
  type OrderLineRow,
  type OrderRow,
  orderHistory,
} from "./core";
import { bad, checkedDecimal } from "./lines";
import { isLineShipped, quantityToShip } from "./status";
import { LINE_NOT_FOUND, ORDER_LINE_TARGET } from "./types";

// Work for an order line: a work order (Production), a plain task with or
// without a template, or a purchase request (Purchasing), which is a task of
// the request project. Each is linked to the order and to its line, so both
// sides show the other.

export type WorkKind = "work_order" | "task" | "purchase_request";

export type WorkInput = {
  as: WorkKind;
  lineId: string;
  /** Left out: what is still to ship and nobody works on yet. */
  quantity?: string;
  /** Left out: the project the settings name. Not for a purchase request. */
  projectId?: string;
  /** Tasks only: a template of that project. */
  templateId?: string;
  /** YYYY-MM-DD; left out: the promised date. */
  dueDate?: string | null;
  acknowledgedWarnings?: readonly string[];
};

const FULFILMENT = {
  work_order: "make",
  task: "make",
  purchase_request: "buy",
} as const;

/** What standing work covers of a line: cancelled work counts for nothing. */
async function quantityInWork(
  executor: Executor,
  lineId: string,
): Promise<string> {
  const [row] = await executor
    .select({
      quantity: sql<string>`coalesce(sum(${salesOrderWorkTable.quantity}), 0)::text`,
    })
    .from(salesOrderWorkTable)
    .innerJoin(taskTable, eq(taskTable.id, salesOrderWorkTable.taskId))
    .leftJoin(columnTable, eq(columnTable.id, taskTable.columnId))
    .leftJoin(
      workOrderTable,
      eq(workOrderTable.id, salesOrderWorkTable.workOrderId),
    )
    .where(
      and(
        eq(salesOrderWorkTable.lineId, lineId),
        isNull(taskTable.deletedAt),
        sql`coalesce(${workOrderTable.status}, '') <> 'cancelled'`,
        sql`coalesce(${columnTable.group}, '') <> 'cancelled'`,
      ),
    );
  return roundDecimal(row?.quantity ?? "0");
}

async function coveredProblems(
  executor: Executor,
  line: OrderLineRow,
  label: string,
  quantity: string,
): Promise<PostingProblem[]> {
  const working = await quantityInWork(executor, line.id);
  const total = addDecimal(working, quantity);
  if (compareDecimal(total, line.quantity) <= 0) return [];
  return [
    {
      code: "work_over_order",
      severity: "warn",
      message: `${label}: ${total} would be made or bought, ${roundDecimal(line.quantity)} ordered.`,
      values: {
        item: label,
        total,
        ordered: roundDecimal(line.quantity),
      },
      target: { type: ORDER_LINE_TARGET, id: line.id },
    },
  ];
}

/**
 * An item made to order needs its options. Without them a work order
 * would get every optional part and step; a purchase request always asks for
 * the plain item and can only name them.
 */
async function optionProblems(
  executor: Executor,
  input: {
    kind: WorkKind;
    line: OrderLineRow;
    label: string;
    configuration: ConfigurationRow | null;
  },
): Promise<PostingProblem[]> {
  const { kind, line, label, configuration } = input;
  const target = { type: ORDER_LINE_TARGET, id: line.id };
  if (kind === "purchase_request" && configuration) {
    return [
      {
        code: "options_on_request",
        severity: "warn",
        message: `${label}: a purchase request asks for the plain item. The chosen options are only written in its description.`,
        values: { item: label },
        target,
      },
    ];
  }
  if (kind !== "work_order" || configuration || !line.itemId) return [];
  if (!(await loadFamily(executor, line.itemId))) return [];
  return [
    {
      code: "options_not_chosen",
      severity: "warn",
      message: `${label}: no options were chosen for this line, so the work order gets every part and step. Choose them on the work order before you release it.`,
      values: { item: label },
      target,
    },
  ];
}

function workLine(lines: readonly OrderLineRow[], lineId: string) {
  const line = lines.find((entry) => entry.id === lineId);
  if (!line) throw new HTTPException(404, { message: LINE_NOT_FOUND });
  if (line.kind === "charge") bad("lineId: nothing is made for a charge");
  if (isLineShipped(line)) {
    throw new HTTPException(409, {
      message: "Nothing of this line is left to make",
    });
  }
  return line;
}

async function projectFor(
  c: Context,
  call: OrderCall,
  input: WorkInput,
): Promise<string> {
  const settings =
    input.as === "work_order"
      ? (await loadProductionSettings(db, call.workspaceId)).defaultProjectId
      : (await salesSettings(db, call.workspaceId)).workProjectId;
  const projectId = input.projectId ?? settings;
  if (!projectId) {
    throw new HTTPException(422, {
      message:
        input.as === "work_order"
          ? "Choose a project, or set one for new work orders in the Production settings"
          : "Choose a project, or set one for work from orders in the Sales settings",
    });
  }
  await assertProjectPermission(
    c,
    projectId,
    input.as === "work_order"
      ? { work_order: ["create"] }
      : { task: ["create"] },
    {
      notFound: "Project not found",
      forbidden:
        input.as === "work_order"
          ? "You can't create work orders in this project"
          : "You can't create tasks in this project",
    },
  );
  return projectId;
}

/** The task's own fields, checked before the transaction that writes it. */
async function plainTask(
  c: Context,
  call: OrderCall,
  input: { projectId: string; templateId?: string; title: string },
): Promise<{ task: CreateTaskInput; template: TemplateResponse | null }> {
  if (!input.templateId) {
    const columns = await landingColumns(db, input.projectId);
    return {
      template: null,
      task: {
        projectId: input.projectId,
        currentUserId: call.userId,
        assigneeIds: [],
        title: input.title,
        status:
          entryColumn(columns.filter(openToNewTasks))?.slug ?? PLANNED_STATUS,
      },
    };
  }
  const template = await getTemplate(input.templateId);
  if (template.projectId !== input.projectId) {
    throw new HTTPException(404, { message: "Template not found" });
  }
  if (
    template.subtasks.length > 0 &&
    !(await hasWorkspacePermission(c, { task: ["update"] }))
  ) {
    throw new HTTPException(403, {
      message: "Creating sub-tasks needs the task:update permission",
    });
  }
  return {
    template,
    task: await templateTaskInput(template, {
      title: input.title,
      userId: call.userId,
    }),
  };
}

type Work = { taskId: string; workOrderId: string | null; number?: string };

/** Keeps the work on its line, linked both ways. Twice changes nothing. */
async function attachWork(
  context: PostingContext,
  input: {
    order: OrderRow;
    line: OrderLineRow;
    userId: string;
    kind: WorkKind;
    quantity: string;
    work: Work;
  },
) {
  const { tx } = context;
  const { order, line, userId, work } = input;
  const [added] = await tx
    .insert(salesOrderWorkTable)
    .values({
      workspaceId: order.workspaceId,
      lineId: line.id,
      taskId: work.taskId,
      workOrderId: work.workOrderId,
      quantity: input.quantity,
      createdBy: userId,
    })
    .onConflictDoNothing()
    .returning({ id: salesOrderWorkTable.id });
  if (!added) return;
  const { task } = await linkRecordToTask(tx, {
    workspaceId: order.workspaceId,
    recordType: SALES_ORDER_RECORD_TYPE,
    recordId: order.id,
    taskId: work.taskId,
    userId,
    role: "created_from",
  });
  await tx
    .update(salesOrderLineTable)
    .set({ fulfilment: FULFILMENT[input.kind], updatedAt: new Date() })
    .where(eq(salesOrderLineTable.id, line.id));
  await orderHistory(tx, order, "work_created", userId, {
    line: line.description,
    quantity: input.quantity,
    kind: input.kind,
    ...(work.number ? { number: work.number } : {}),
  });
  context.afterCommit(() =>
    publishEvent("record.task_linked", {
      workspaceId: order.workspaceId,
      recordType: SALES_ORDER_RECORD_TYPE,
      recordId: order.id,
      taskId: work.taskId,
      projectId: task.projectId,
      userId,
    }),
  );
  announceOrder(context, order);
}

/**
 * Starts the work for one line. The right to change the order was checked by
 * the route; the right to make the task or work order in its project is
 * checked here. The same key answers with the first work again.
 */
export async function createLineWork(
  c: Context,
  call: OrderCall,
  input: WorkInput,
): Promise<{ taskId: string; workOrderId: string | null }> {
  const { workspaceId, userId } = call;
  const order = await loadOrder(db, workspaceId, call.orderId);
  const lines = await loadOrderLines(db, order.id);
  // On a retry the line may be done with; only the first try is refused.
  const line = lines.find((entry) => entry.id === input.lineId);
  if (!line) throw new HTTPException(404, { message: LINE_NOT_FOUND });
  const item = line.itemId
    ? (await loadStockItems(db, workspaceId, [line.itemId])).get(line.itemId)
    : undefined;
  const label = item
    ? stockItemLabel(item)
    : (line.description.split("\n")[0] ?? "");
  // Fixed once the order is confirmed, and only then is work made.
  const options = await configurationOf(db, "sales_order_line", line.id);
  const open = addDecimal(
    quantityToShip(line),
    `-${await quantityInWork(db, line.id)}`,
  );
  const quantity = checkedDecimal(
    input.quantity ??
      (compareDecimal(open, "0") > 0 ? open : roundDecimal(line.quantity)),
    "quantity",
    { aboveZero: true },
  );
  const dueDate =
    input.dueDate === undefined
      ? (line.promisedDate ?? order.promisedDate)
      : input.dueDate;
  const check = async (
    context: PostingContext,
    locked: OrderRow,
    now: readonly OrderLineRow[],
  ) => {
    await assertAllowed(context.tx, "make", locked, now);
    const current = workLine(now, line.id);
    const { acknowledged } = assertPreflight(
      [
        ...(await coveredProblems(context.tx, current, label, quantity)),
        ...(await optionProblems(context.tx, {
          kind: input.as,
          line: current,
          label,
          configuration: options,
        })),
      ],
      input.acknowledgedWarnings,
    );
    await acknowledgeInHistory(context.tx, locked, userId, acknowledged);
    return current;
  };

  if (input.as === "purchase_request") {
    return buyLine(c, call, {
      order,
      line,
      label,
      quantity,
      options,
      dueDate,
      acknowledgedWarnings: input.acknowledgedWarnings,
      check,
    });
  }

  if (input.as === "work_order") {
    if (!(await isProductionAppOn(workspaceId))) {
      throw new HTTPException(409, {
        message: "The Production module is off, so make a task instead",
      });
    }
    if (!line.itemId) bad("lineId: a work order needs an item");
    const itemId = line.itemId;
    const projectId = await projectFor(c, call, input);
    const prepared = await prepareOrderTask(db, { projectId, userId });
    const { result } = await onOrder(
      call,
      "order_make",
      async (locked, now, context) => {
        const current = await check(context, locked, now);
        const customer = await loadCustomer(
          context.tx,
          workspaceId,
          locked.customerId,
        );
        const made = await createWorkOrder(context, {
          workspaceId,
          userId,
          itemId,
          quantity,
          projectId,
          // The site it ships from; without one, Production's own default.
          ...(locked.siteId ? { siteId: locked.siteId } : {}),
          dueDate,
          reference: locked.number,
          customerName: customer.name,
          customerId: customer.id,
          prepared,
        });
        if (options) {
          await configureNewOrder(context, {
            orderId: made.id,
            configuration: options,
            userId,
          });
        }
        const work = {
          taskId: made.taskId,
          workOrderId: made.id,
          number: made.number,
        };
        await attachWork(context, {
          order: locked,
          line: current,
          userId,
          kind: input.as,
          quantity,
          work,
        });
        return { taskId: made.taskId, workOrderId: made.id as string | null };
      },
    );
    return result;
  }

  const projectId = await projectFor(c, call, input);
  const { task, template } = await plainTask(c, call, {
    projectId,
    templateId: input.templateId,
    title: `${order.number}: ${label} x ${quantity}`,
  });
  const prepared = await prepareTaskCreate({
    ...task,
    // A plain task has no parts list, so it names the chosen options.
    ...(options
      ? {
          description: [options.summary, task.description]
            .filter(Boolean)
            .join("\n\n"),
        }
      : {}),
    ...(dueDate
      ? {
          dueDate: startOfLocalDayUtc(
            dueDate,
            await getWorkspaceTimezone(workspaceId),
          ),
        }
      : {}),
  });
  const { result, replayed } = await onOrder(
    call,
    "order_make",
    async (locked, now, context) => {
      const current = await check(context, locked, now);
      const created = await insertTaskInTransaction(context.tx, prepared);
      context.afterCommit(() =>
        publishTaskCreated(created, prepared, { source: "app_record" }),
      );
      const work = { taskId: created.id, workOrderId: null };
      await attachWork(context, {
        order: locked,
        line: current,
        userId,
        kind: input.as,
        quantity,
        work,
      });
      return work;
    },
  );
  if (template && !replayed) {
    await addTemplateParts(template, {
      taskId: result.taskId,
      workspaceId,
      userId,
    });
  }
  return result;
}

/**
 * A purchase request is made by Purchasing, in its own transaction. With the
 * same key a retry finds the request again and only links it.
 */
async function buyLine(
  c: Context,
  call: OrderCall,
  input: {
    order: OrderRow;
    line: OrderLineRow;
    label: string;
    quantity: string;
    options: ConfigurationRow | null;
    dueDate: string | null;
    acknowledgedWarnings?: readonly string[];
    check: (
      context: PostingContext,
      order: OrderRow,
      lines: readonly OrderLineRow[],
    ) => Promise<OrderLineRow>;
  },
) {
  const { workspaceId, userId } = call;
  const { order, line, quantity } = input;
  if (!(await isPurchasingAppOn(workspaceId))) {
    throw new HTTPException(409, {
      message: "The Purchasing module is off, so make a task instead",
    });
  }
  if (!(await hasWorkspacePermission(c, { purchase_order: ["read"] }))) {
    throw new HTTPException(403, {
      message: "You can't make purchase requests",
    });
  }
  // Refused before the request exists, not after.
  await onOrder(
    { ...call, idempotencyKey: null },
    "order_buy_check",
    async (locked, now, context) => {
      await input.check(context, locked, now);
    },
  );
  const request = await createRequest(
    c,
    { workspaceId, userId, hidden: await requestHiddenProjectIds(c) },
    {
      title: `${order.number}: ${input.label} x ${quantity}`,
      description: line.itemId
        ? (input.options?.summary ?? null)
        : line.description,
      neededBy: input.dueDate,
      ...(line.itemId ? { items: [{ itemId: line.itemId, quantity }] } : {}),
      acknowledgedWarnings: [...(input.acknowledgedWarnings ?? [])],
      idempotencyKey: call.idempotencyKey,
    },
  );
  const work = { taskId: request.taskId, workOrderId: null };
  await onOrder(call, "order_buy", async (locked, _, context) => {
    await attachWork(context, {
      order: locked,
      line,
      userId,
      kind: "purchase_request",
      quantity,
      work,
    });
  });
  return work;
}
