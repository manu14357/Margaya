import { z } from "zod";

// Sales order tools (Sales app): read only. This file is kept byte-identical
// in apps/api/src/mcp/sales-order-tools.ts (the HTTP MCP server) and
// packages/mcp/src/tools/sales-order-tools.ts (the stdio package); it depends
// on zod only.
//
// Prices and totals never leave through these tools, whoever asks: every
// answer is built from the named fields below, so a new field of the API
// stays out until it is added here.

type JsonClient = {
  json(path: string, init?: RequestInit): Promise<unknown>;
};

type SalesOrderToolRegistrar<Result> = <Schema extends z.ZodObject>(
  name: string,
  config: { description: string; inputSchema: Schema },
  callback: (args: z.output<Schema>) => Promise<Result>,
) => unknown;

export type SalesOrderToolAdapters<Result> = {
  register: SalesOrderToolRegistrar<Result>;
  client: JsonClient;
  /** Runs one API call and wraps its JSON (or its error) as a tool result. */
  run: (fn: () => Promise<unknown>) => Promise<Result>;
};

type Json = Record<string, unknown>;

const id = z.string().trim().min(1).max(64);

const ORDER_FIELDS = [
  "id",
  "number",
  "status",
  "customer",
  "customerPo",
  "owner",
  "orderDate",
  "dueDate",
  "late",
  "lineCount",
  "shippedLineCount",
  "createdAt",
] as const;

const DETAIL_FIELDS = [
  "id",
  "number",
  "status",
  "customerPo",
  "quote",
  "owner",
  "shipTo",
  "site",
  "orderDate",
  "promisedDate",
  "needsApproval",
  "confirmedAt",
  "closedAt",
  "cancelledAt",
  "createdAt",
  "allowedActions",
] as const;

const LINE_FIELDS = [
  "id",
  "kind",
  "item",
  "description",
  "customerPartNumber",
  "unitCode",
  "quantity",
  "shippedQuantity",
  "toShipQuantity",
  "invoicedQuantity",
  "availableQuantity",
  "promisedDate",
  "dueDate",
  "late",
  "shipped",
  "fulfilment",
  "closedShortAt",
  "work",
] as const;

const SHIPMENT_FIELDS = [
  "id",
  "number",
  "status",
  "postingDate",
  "carrier",
  "trackingNumber",
  "siteName",
] as const;

function pick(value: unknown, fields: readonly string[]): Json {
  const source = (value ?? {}) as Json;
  return Object.fromEntries(
    fields
      .filter((field) => source[field] !== undefined)
      .map((field) => [field, source[field]]),
  );
}

const pickAll = (value: unknown, fields: readonly string[]) =>
  Array.isArray(value) ? value.map((entry) => pick(entry, fields)) : [];

const path = (workspaceId: string, orderId?: string) =>
  `/api/sales/${encodeURIComponent(workspaceId)}/orders${
    orderId === undefined ? "" : `/${encodeURIComponent(orderId)}`
  }`;

export function registerSalesOrderTools<Result>({
  register,
  client,
  run,
}: SalesOrderToolAdapters<Result>) {
  register(
    "search_sales_orders",
    {
      description:
        "Find sales orders, newest first, up to 50 at a time: number, status, customer, the customer's own order number, who looks after it, dates, how many lines have shipped in full, and whether something is late. Never prices or totals. Needs sales_order:read; the Sales app must be on.",
      inputSchema: z.object({
        workspaceId: id,
        q: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe(
            "Part of the number, the customer, the customer's order number, or a line's item or text",
          ),
        status: z
          .enum([
            "draft",
            "in_approval",
            "open",
            "partly_shipped",
            "shipped",
            "closed",
            "cancelled",
            "to_ship",
            "late",
          ])
          .optional()
          .describe(
            "to_ship: open with goods still to send; late: something should have left by now",
          ),
        customerId: id.optional(),
        itemId: id.optional(),
        limit: z.number().int().min(1).max(50).optional(),
        offset: z.number().int().min(0).max(100_000).optional(),
      }),
    },
    async ({ workspaceId, ...filters }) =>
      run(async () => {
        const query = new URLSearchParams();
        for (const [key, value] of Object.entries({ limit: 50, ...filters })) {
          if (value !== undefined && value !== "") {
            query.set(key, String(value));
          }
        }
        const page = (await client.json(`${path(workspaceId)}?${query}`, {
          method: "GET",
        })) as Json;
        return {
          orders: pickAll(page.orders, ORDER_FIELDS),
          total: page.total,
        };
      }),
  );

  register(
    "get_sales_order",
    {
      description:
        "Get one sales order: its customer, where it goes, promised dates, and for each line what was ordered, shipped, still to ship, invoiced and in stock, with the tasks and work orders made for it; its shipments with carrier and tracking number; and what you may do with it now. Never prices or totals. Needs sales_order:read; the Sales app must be on.",
      inputSchema: z.object({ workspaceId: id, orderId: id }),
    },
    async ({ workspaceId, orderId }) =>
      run(async () => {
        const order = (await client.json(path(workspaceId, orderId), {
          method: "GET",
        })) as Json;
        return {
          ...pick(order, DETAIL_FIELDS),
          customer: pick(order.customer, ["id", "number", "name", "status"]),
          lines: pickAll(order.lines, LINE_FIELDS),
          shipments: pickAll(order.shipments, SHIPMENT_FIELDS),
        };
      }),
  );
}
