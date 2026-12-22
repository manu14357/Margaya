import { z } from "zod";

// Records of every app through three tools with a record type, instead of a
// tool per record: find, read, and ask planning. Read only. This file is kept
// byte-identical in apps/api/src/mcp/record-tools.ts (the HTTP MCP server)
// and packages/mcp/src/tools/record-tools.ts (the stdio package); it depends
// on zod only.
//
// The API answers with a short list of named fields and never with prices,
// costs, pay or contact details, whoever asks.

type JsonClient = {
  json(path: string, init?: RequestInit): Promise<unknown>;
};

type RecordToolRegistrar<Result> = <Schema extends z.ZodObject>(
  name: string,
  config: { description: string; inputSchema: Schema },
  callback: (args: z.output<Schema>) => Promise<Result>,
) => unknown;

export type RecordToolAdapters<Result> = {
  register: RecordToolRegistrar<Result>;
  client: JsonClient;
  /** Runs one API call and wraps its JSON (or its error) as a tool result. */
  run: (fn: () => Promise<unknown>) => Promise<Result>;
};

/** Types with a list, and those that are only opened one at a time. */
export const FINDABLE_TYPES = [
  "item",
  "item_stock",
  "lot",
  "work_order",
  "purchase_order",
  "sales_order",
  "sales_quote",
  "supplier",
  "customer",
  "service_job",
  "service_unit",
  "maintenance_order",
  "work_center",
  "quality_issue",
  "inspection_lot",
  "rfq",
  "supplier_quote",
  "planning_action",
] as const;
export const READABLE_TYPES = [
  "item",
  "item_bom",
  "item_stock",
  "lot",
  "work_order",
  "purchase_order",
  "sales_order",
  "sales_quote",
  "supplier",
  "customer",
  "service_job",
  "service_unit",
  "maintenance_order",
  "work_center",
  "quality_issue",
  "inspection_lot",
  "rfq",
  "supplier_quote",
] as const;

const id = z.string().trim().min(1).max(64);

const base = (workspaceId: string) =>
  `/api/workspace/${encodeURIComponent(workspaceId)}`;

function queryOf(values: Record<string, unknown>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  return query.toString();
}

export function registerRecordTools<Result>({
  register,
  client,
  run,
}: RecordToolAdapters<Result>) {
  register(
    "find_records",
    {
      description:
        "Find records of one kind across the manufacturing apps: items, stock, lots, work orders, purchase and sales orders, quotes, suppliers, customers, service jobs and units, maintenance orders, work centers, quality issues, inspections, requests for quote and planning actions. Up to 50 with their telling fields. Never prices, costs or contact details. Needs the read permission of the kind; its app must be on.",
      inputSchema: z.object({
        workspaceId: id,
        type: z.enum(FINDABLE_TYPES),
        q: z
          .string()
          .trim()
          .max(100)
          .optional()
          .describe("Part of the number or name"),
        filter: z
          .string()
          .trim()
          .regex(/^[a-z_]{1,40}$/)
          .optional()
          .describe(
            "A named filter, such as open, late, draft, below_minimum, expiring, on_hold, critical or machine_down. Each kind has its own; an unknown one is answered with the list",
          ),
        item: id.optional().describe("Only for this item: its id or number"),
        supplier: id.optional().describe("Only of this supplier"),
        customer: id.optional().describe("Only of this customer"),
        workCenter: id.optional().describe("Only at this work center"),
        limit: z.number().int().min(1).max(50).optional(),
      }),
    },
    async ({ workspaceId, ...filters }) =>
      run(() =>
        client.json(`${base(workspaceId)}/record-facts?${queryOf(filters)}`, {
          method: "GET",
        }),
      ),
  );

  register(
    "read_record",
    {
      description:
        "Read one record of the manufacturing apps with its lines, by number (SO-12 finds SO-00012) or id. item_bom gives an item's bill of materials and item_stock its stock by place; both take an item. Never prices, costs or contact details. Needs the read permission of the kind; its app must be on.",
      inputSchema: z.object({
        workspaceId: id,
        type: z.enum(READABLE_TYPES),
        record: id.describe("Its number or id"),
      }),
    },
    async ({ workspaceId, type, record }) =>
      run(() =>
        client.json(
          `${base(workspaceId)}/record-facts/${type}/${encodeURIComponent(record)}`,
          { method: "GET" },
        ),
      ),
  );

  register(
    "ask_planning",
    {
      description:
        "Ask planning and scheduling a question that code answers. why_late: what holds up a sales, work or purchase order (needs order). can_build: how many of an item, or of everything made here, the parts in stock are enough for. runs_out: what is used up or short in the days ahead. The facts are worked out by Margaya; notChecked names what the caller may not read.",
      inputSchema: z.object({
        workspaceId: id,
        question: z.enum(["why_late", "can_build", "runs_out"]),
        order: id.optional().describe("why_late: the order's number or id"),
        orderType: z
          .enum(["sales_order", "work_order", "purchase_order"])
          .optional(),
        item: id.optional().describe("can_build: the item's number or id"),
        quantity: z
          .string()
          .regex(/^\d{1,9}(\.\d{1,6})?$/)
          .optional()
          .describe("can_build: how many are wanted"),
        days: z
          .number()
          .int()
          .min(1)
          .max(84)
          .optional()
          .describe("runs_out: days ahead; 14 when left out"),
      }),
    },
    async ({ workspaceId, ...ask }) =>
      run(async () => {
        if (ask.question === "why_late" && !ask.order) {
          throw new Error("why_late needs an order");
        }
        return client.json(
          `${base(workspaceId)}/plant-answers?${queryOf(ask)}`,
          { method: "GET" },
        );
      }),
  );
}
