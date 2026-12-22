import { z } from "zod";

// Work order tools (Production app): read only. This file is kept
// byte-identical in apps/api/src/mcp/work-order-tools.ts (the HTTP MCP
// server) and packages/mcp/src/tools/work-order-tools.ts (the stdio
// package); it depends on zod only.
//
// Every answer is built from the named fields below, so a new field of the
// API stays out until it is added here. No tool releases, finishes or
// cancels an order, reports pieces or names a cost: people do that in the
// app.

type JsonClient = {
  json(path: string, init?: RequestInit): Promise<unknown>;
};

type WorkOrderToolRegistrar<Result> = <Schema extends z.ZodObject>(
  name: string,
  config: { description: string; inputSchema: Schema },
  callback: (args: z.output<Schema>) => Promise<Result>,
) => unknown;

export type WorkOrderToolAdapters<Result> = {
  register: WorkOrderToolRegistrar<Result>;
  client: JsonClient;
  /** Runs one API call and wraps its JSON (or its error) as a tool result. */
  run: (fn: () => Promise<unknown>) => Promise<Result>;
};

type Json = Record<string, unknown>;

const id = z.string().trim().min(1).max(64);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const ITEM_FIELDS = ["id", "number", "revision", "name", "unit"] as const;
const NAMED = ["id", "name"] as const;
const ORDER_FIELDS = [
  "id",
  "number",
  "status",
  "priority",
  "quantity",
  "completedQuantity",
  "scrappedQuantity",
  "receivedQuantity",
  "startDate",
  "dueDate",
  "deadlineType",
  "late",
  "projected",
  "taskId",
  "reference",
  "customerName",
  "customerId",
  "operationCount",
  "doneOperationCount",
  "currentOperation",
] as const;
const DETAIL_FIELDS = [
  "id",
  "number",
  "status",
  "priority",
  "quantity",
  "scrapAllowance",
  "plannedQuantity",
  "completedQuantity",
  "scrappedQuantity",
  "receivedQuantity",
  "startDate",
  "dueDate",
  "deadlineType",
  "late",
  "projected",
  "reference",
  "customerName",
  "customerId",
  "notes",
  "newerMethodVersion",
  "createdAt",
  "releasedAt",
  "startedAt",
  "completedAt",
  "closedAt",
  "cancelledAt",
  "cancelReason",
] as const;
const OPERATION_FIELDS = [
  "id",
  "position",
  "name",
  "type",
  "status",
  "setupMinutes",
  "runMinutes",
  "targetQuantity",
  "goodQuantity",
  "scrappedQuantity",
  "reworkedQuantity",
  "dependsOn",
  "reworkOfId",
  "startedAt",
  "finishedAt",
  "shortReason",
] as const;
const CARD_FIELDS = [
  "id",
  "name",
  "status",
  "rework",
  "targetQuantity",
  "goodQuantity",
  "scrappedQuantity",
  "plannedMinutes",
] as const;

function pick(value: unknown, fields: readonly string[]): Json {
  const source = (value ?? {}) as Json;
  return Object.fromEntries(
    fields
      .filter((field) => source[field] !== undefined)
      .map((field) => [field, source[field]]),
  );
}

const list = (value: unknown) => (Array.isArray(value) ? value : []);
const pickOrNull = (value: unknown, fields: readonly string[]) =>
  value ? pick(value, fields) : null;

const orderOf = (value: unknown) => {
  const order = (value ?? {}) as Json;
  return {
    ...pick(order, ORDER_FIELDS),
    item: pick(order.item, ITEM_FIELDS),
    project: pick(order.project, NAMED),
    site: pickOrNull(order.site, NAMED),
  };
};

const relatedOf = (value: unknown) => ({
  ...pick(value, [
    "id",
    "number",
    "status",
    "dueDate",
    "quantity",
    "completedQuantity",
  ]),
  item: pick((value as Json).item, ITEM_FIELDS),
});

function detailOf(value: unknown) {
  const order = (value ?? {}) as Json;
  return {
    ...pick(order, DETAIL_FIELDS),
    item: pick(order.item, ITEM_FIELDS),
    project: pick(order.project, NAMED),
    site: pickOrNull(order.site, NAMED),
    task: pick(order.task, ["id", "key", "title", "status"]),
    method: pickOrNull(order.method, ["version"]),
    parent: order.parent ? relatedOf(order.parent) : null,
    children: list(order.children).map(relatedOf),
    operations: list(order.operations).map((entry) => {
      const operation = entry as Json;
      return {
        ...pick(operation, OPERATION_FIELDS),
        workCenter: pickOrNull(operation.workCenter, NAMED),
        assignee: pickOrNull(operation.assignee, NAMED),
        workInstruction: pickOrNull(operation.workInstruction, [
          "id",
          "number",
          "name",
          "version",
        ]),
      };
    }),
  };
}

const cardOf = (value: unknown) => {
  const card = (value ?? {}) as Json;
  return {
    ...pick(card, CARD_FIELDS),
    workCenter: pickOrNull(card.workCenter, NAMED),
    assignee: pickOrNull(card.assignee, NAMED),
    project: pick(card.project, NAMED),
    item: pick(card.item, ITEM_FIELDS),
    order: pick(card.order, [
      "id",
      "number",
      "status",
      "priority",
      "dueDate",
      "late",
    ]),
    running: list(card.running).length,
  };
};

const path = (workspaceId: string, rest: string) =>
  `/api/production/${encodeURIComponent(workspaceId)}/${rest}`;

function query(values: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

export function registerWorkOrderTools<Result>({
  register,
  client,
  run,
}: WorkOrderToolAdapters<Result>) {
  register(
    "search_work_orders",
    {
      description:
        "Find work orders: number, item, status, quantities, dates, the operation being worked on now, project, task and customer. customerName is the customer as written on the order; customerId is the customer record behind it (open it with get_customer), or null. deadlineType hard means the due date may not move, soft that it may. status takes draft, released, in_progress, paused, completed, closed and cancelled, plus open (not finished yet) and late (past its due date), separated by commas. projected is when the plan finishes the order and whether that is after its due date; null without the Scheduling app. Quantities are decimal text in the item's own unit. Returns up to limit orders from offset, and total. Needs work_order:read; the Production app must be on.",
      inputSchema: z.object({
        workspaceId: id,
        q: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe("Number, item, reference or customer."),
        status: z.string().trim().max(200).optional(),
        itemId: id.optional(),
        customerId: id
          .optional()
          .describe("Only orders for this customer record."),
        projectId: id.optional(),
        workCenterId: id.optional(),
        dueFrom: day.optional().describe("Due on this day or later."),
        dueTo: day.optional().describe("Due on this day or earlier."),
        limit: z.number().int().min(1).max(50).default(25),
        offset: z.number().int().min(0).max(100_000).default(0),
      }),
    },
    ({ workspaceId, dueFrom, dueTo, ...filter }) =>
      run(async () => {
        const result = (await client.json(
          path(
            workspaceId,
            `orders${query({ ...filter, from: dueFrom, to: dueTo })}`,
          ),
        )) as Json;
        return {
          orders: list(result.orders).map(orderOf),
          total: result.total,
        };
      }),
  );

  register(
    "get_work_order",
    {
      description:
        "One work order: what it makes, its quantities, dates and task, its customer (customerName as written, customerId the customer record or null), whether its due date is hard (may not move) or soft, its operations in order with their work center, status, pieces done and scrapped, and the orders above and below it. Costs are never included. Needs work_order:read; the Production app must be on.",
      inputSchema: z.object({ workspaceId: id, orderId: id }),
    },
    ({ workspaceId, orderId }) =>
      run(async () =>
        detailOf(
          await client.json(
            path(workspaceId, `orders/${encodeURIComponent(orderId)}`),
          ),
        ),
      ),
  );

  register(
    "list_work_center_queue",
    {
      description:
        'What waits at a work center, in the order it should be done: the operation, its work order and item, the pieces done so far, the planned minutes, who has it and how many timers run now. Leave workCenterId out for every work center; "none" lists operations without one. Needs work_order:read; the Production app must be on.',
      inputSchema: z.object({
        workspaceId: id,
        workCenterId: id.optional(),
        projectId: id.optional(),
      }),
    },
    ({ workspaceId, ...filter }) =>
      run(async () => {
        const result = (await client.json(
          path(workspaceId, `floor/queue${query(filter)}`),
        )) as Json;
        return {
          operations: list(result.cards).map(cardOf),
          total: result.total,
        };
      }),
  );
}
