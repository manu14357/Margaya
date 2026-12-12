import { z } from "zod";

// Quote tools (Sales app): read only. This file is kept byte-identical in
// apps/api/src/mcp/sales-quote-tools.ts (the HTTP MCP server) and
// packages/mcp/src/tools/sales-quote-tools.ts (the stdio package); it depends
// on zod only.
//
// Prices, discounts, totals, costs, notes and contact details never leave
// through these tools, whoever asks: every answer is built from the named
// fields below, so a new field of the API stays out until it is added here.

type JsonClient = {
  json(path: string, init?: RequestInit): Promise<unknown>;
};

type SalesQuoteToolRegistrar<Result> = <Schema extends z.ZodObject>(
  name: string,
  config: { description: string; inputSchema: Schema },
  callback: (args: z.output<Schema>) => Promise<Result>,
) => unknown;

export type SalesQuoteToolAdapters<Result> = {
  register: SalesQuoteToolRegistrar<Result>;
  client: JsonClient;
  /** Runs one API call and wraps its JSON (or its error) as a tool result. */
  run: (fn: () => Promise<unknown>) => Promise<Result>;
};

type Json = Record<string, unknown>;

const id = z.string().trim().min(1).max(64);

const STATUSES = [
  "draft",
  "sent",
  "accepted",
  "partly_accepted",
  "lost",
  "expired",
  "cancelled",
  "replaced",
  "open",
  "won",
] as const;

const QUOTE_FIELDS = [
  "id",
  "number",
  "revision",
  "status",
  "customer",
  "owner",
  "reference",
  "expiresOn",
  "lineCount",
  "order",
  "sentAt",
  "answeredAt",
  "createdAt",
] as const;

const DETAIL_FIELDS = [
  "id",
  "number",
  "revision",
  "status",
  "reference",
  "owner",
  "expiresOn",
  "opportunityTask",
  "requestTask",
  "order",
  "sentAt",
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
  "noQuote",
  "acceptedBreakId",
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

const path = (workspaceId: string, quoteId?: string) =>
  `/api/sales/${encodeURIComponent(workspaceId)}/quotes${
    quoteId === undefined ? "" : `/${encodeURIComponent(quoteId)}`
  }`;

export function registerSalesQuoteTools<Result>({
  register,
  client,
  run,
}: SalesQuoteToolAdapters<Result>) {
  register(
    "search_quotes",
    {
      description:
        "Search quotes to customers, newest first, up to 50 at a time: number, revision, status, customer, owner, the customer's reference, last valid day, how many lines, and the order made from it. Status open means draft or sent; won means accepted, also in part. Replaced revisions are left out unless asked for. Never prices or totals. Needs sales_quote:read; the Sales app must be on.",
      inputSchema: z.object({
        workspaceId: id,
        q: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe(
            "Matches the number, customer, the customer's reference, or a line's item or text",
          ),
        status: z
          .array(z.enum(STATUSES))
          .max(STATUSES.length)
          .optional()
          .describe("Any of these statuses"),
        customerId: id.optional(),
        ownerId: id.optional(),
        itemId: id.optional(),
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
          quotes: pickAll(page.quotes, QUOTE_FIELDS),
          total: page.total,
        };
      }),
  );

  register(
    "get_quote",
    {
      description:
        "One quote by ID: its status, customer, last valid day, revisions, the order made from it, and every line with the item or text and the quantities offered with their lead times in days. acceptedBreakId is the quantity the customer took. Quantities are decimal text in the line's unit. Never prices, discounts, totals, costs or notes. Needs sales_quote:read; the Sales app must be on.",
      inputSchema: z.object({ workspaceId: id, quoteId: id }),
    },
    async ({ workspaceId, quoteId }) =>
      run(async () => {
        const quote = (await client.json(path(workspaceId, quoteId), {
          method: "GET",
        })) as Json;
        const lines = Array.isArray(quote.lines) ? quote.lines : [];
        return {
          ...pick(quote, DETAIL_FIELDS),
          customer: pick(quote.customer, ["id", "number", "name"]),
          revisions: pickAll(quote.revisions, [
            "id",
            "revision",
            "status",
            "sentAt",
          ]),
          lines: lines.map((line: Json) => ({
            ...pick(line, LINE_FIELDS),
            breaks: pickAll(line.breaks, ["id", "quantity", "leadTimeDays"]),
          })),
        };
      }),
  );
}
