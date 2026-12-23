import { z } from "zod";

// Purchase order tools (Purchasing app): read, and create a draft. This file
// is kept byte-identical in apps/api/src/mcp/purchasing-tools.ts (the HTTP MCP
// server) and packages/mcp/src/tools/purchasing-tools.ts (the stdio package);
// it depends on zod only.
//
// Prices never leave through these tools, whoever asks: every answer is built
// from the named fields below, so a new field of the API stays out until it is
// added here. No tool releases, sends, receives or sets a price.

type JsonClient = {
  json(path: string, init?: RequestInit): Promise<unknown>;
};

type PurchasingToolRegistrar<Result> = <Schema extends z.ZodObject>(
  name: string,
  config: { description: string; inputSchema: Schema },
  callback: (args: z.output<Schema>) => Promise<Result>,
) => unknown;

export type PurchasingToolAdapters<Result> = {
  register: PurchasingToolRegistrar<Result>;
  client: JsonClient;
  /** Runs one API call and wraps its JSON (or its error) as a tool result. */
  run: (fn: () => Promise<unknown>) => Promise<Result>;
};

type Json = Record<string, unknown>;

const id = z.string().trim().min(1).max(64);
const decimal = z
  .string()
  .trim()
  .regex(/^\d{1,18}(\.\d{1,12})?$/, "Use a decimal number as text, like 12.5");

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

const day = z
  .string()
  .refine(isCalendarDate, "Use a real calendar date in YYYY-MM-DD form");

const STATUSES = [
  "draft",
  "in_approval",
  "released",
  "partially_received",
  "received",
  "closed",
  "cancelled",
  "open",
  "late",
] as const;

const ORDER_FIELDS = [
  "id",
  "number",
  "status",
  "amending",
  "revision",
  "supplier",
  "buyer",
  "project",
  "orderDate",
  "requiredDate",
  "promisedDate",
  "dueDate",
  "late",
  "currency",
  "lineCount",
  "completeLineCount",
  "shipToSite",
  "releasedAt",
  "closedAt",
  "sentAt",
  "acknowledgedAt",
  "createdAt",
] as const;

const LINE_FIELDS = [
  "id",
  "kind",
  "item",
  "description",
  "supplierPartNumber",
  "quantity",
  "unitCode",
  "conversionFactor",
  "requiredDate",
  "promisedDate",
  "dueDate",
  "late",
  "receivedQuantity",
  "outstandingQuantity",
  "complete",
  "shortClosedAt",
  "lastReceivedAt",
  "task",
] as const;

const RECEIPT_FIELDS = [
  "id",
  "number",
  "status",
  "postingDate",
  "reference",
  "siteName",
  "receivedBy",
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
  `/api/purchasing/${encodeURIComponent(workspaceId)}/orders${
    orderId === undefined ? "" : `/${encodeURIComponent(orderId)}`
  }`;

export function registerPurchasingTools<Result>({
  register,
  client,
  run,
}: PurchasingToolAdapters<Result>) {
  register(
    "list_purchase_orders",
    {
      description:
        "List purchase orders, newest first, up to 50 at a time: number, status, supplier, buyer, project, dates, how many lines have arrived in full, and whether something is late. Status open means released and not finished; late means something should have arrived by now. Never prices or totals. Needs purchase_order:read; the Purchasing app must be on.",
      inputSchema: z.object({
        workspaceId: id,
        q: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe(
            "Matches the number, supplier, supplier reference, or a line's item or text",
          ),
        status: z
          .array(z.enum(STATUSES))
          .max(STATUSES.length)
          .optional()
          .describe("Any of these statuses"),
        supplierId: id.optional(),
        itemId: id.optional(),
        projectId: id.optional(),
        siteId: id.optional().describe("The site it ships to"),
        from: day.optional().describe("First order date, YYYY-MM-DD"),
        to: day.optional().describe("Last order date, YYYY-MM-DD"),
        offset: z.number().int().min(0).max(100_000).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
    },
    async ({ workspaceId, status, ...filters }) =>
      run(async () => {
        const query = new URLSearchParams();
        if (status?.length) query.set("status", status.join(","));
        for (const [key, value] of Object.entries(filters)) {
          if (value !== undefined && value !== "") {
            query.set(key, String(value));
          }
        }
        const page = (await client.json(
          `${path(workspaceId)}${query.size > 0 ? `?${query}` : ""}`,
          { method: "GET" },
        )) as Json;
        return {
          orders: pickAll(page.orders, ORDER_FIELDS),
          total: page.total,
        };
      }),
  );

  register(
    "get_purchase_order",
    {
      description:
        "One purchase order by ID: its status, supplier, dates and every line with the item or text, quantity, unit, what has arrived, what is still to come and when it is due. Quantities are decimal text in the line's purchase unit; conversionFactor is how many of the item's own unit one purchase unit holds. Never prices or totals. Needs purchase_order:read; the Purchasing app must be on.",
      inputSchema: z.object({ workspaceId: id, orderId: id }),
    },
    async ({ workspaceId, orderId }) =>
      run(async () => {
        const order = (await client.json(path(workspaceId, orderId), {
          method: "GET",
        })) as Json;
        return {
          ...pick(order, ORDER_FIELDS),
          supplier: pick(order.supplier, ["id", "name", "status"]),
          lines: pickAll(order.lines, LINE_FIELDS),
        };
      }),
  );

  register(
    "list_purchase_receipts",
    {
      description:
        "The receipts posted against one purchase order, with their number, status (a voided one no longer counts), day, packing slip reference and site, and per order line how much has arrived and how much is still to come. Never prices. Needs purchase_order:read; the Purchasing app must be on.",
      inputSchema: z.object({ workspaceId: id, orderId: id }),
    },
    async ({ workspaceId, orderId }) =>
      run(async () => {
        const order = (await client.json(path(workspaceId, orderId), {
          method: "GET",
        })) as Json;
        return {
          order: pick(order, ["id", "number", "status"]),
          receipts: pickAll(order.receipts, RECEIPT_FIELDS),
          lines: pickAll(order.lines, [
            "id",
            "item",
            "description",
            "quantity",
            "unitCode",
            "receivedQuantity",
            "outstandingQuantity",
            "complete",
            "lastReceivedAt",
          ]),
        };
      }),
  );

  register(
    "create_purchase_order_draft",
    {
      description:
        "Create a draft purchase order for a supplier and return its ID and number. A person reviews, releases and sends it in the app; no tool does. Each line names an item (itemId) or describes what to buy (description). Units, part numbers and prices are filled in from the supplier's price list and cannot be given here. Needs purchase_order:create; the Purchasing app must be on.",
      inputSchema: z.object({
        workspaceId: id,
        supplierId: id,
        requiredDate: day
          .optional()
          .describe("When the goods are needed, YYYY-MM-DD"),
        shipToSiteId: id.optional(),
        projectId: id.optional(),
        taskId: id
          .optional()
          .describe("The purchase request task this order answers"),
        supplierNotes: z
          .string()
          .max(5000)
          .optional()
          .describe("Printed on the order, for the supplier"),
        lines: z
          .array(
            z
              .object({
                itemId: id.optional(),
                description: z.string().trim().min(1).max(2000).optional(),
                quantity: decimal.describe(
                  "Decimal text in the purchase unit, like 12.5",
                ),
                requiredDate: day.optional(),
                note: z.string().max(2000).optional(),
              })
              .refine((line) => line.itemId || line.description, {
                message: "Give a line an itemId or a description",
              }),
          )
          .min(1)
          .max(100),
        idempotencyKey: z
          .string()
          .min(8)
          .max(200)
          .optional()
          .describe(
            "Your own key for this draft: repeating the call with it creates nothing new",
          ),
      }),
    },
    async ({ workspaceId, ...body }) =>
      run(async () =>
        pick(
          await client.json(path(workspaceId), {
            method: "POST",
            body: JSON.stringify(body),
          }),
          ["id", "number"],
        ),
      ),
  );
}
