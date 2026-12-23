import { z } from "zod";

// Batch and serial number tools (Lots app): read only. This file is kept
// byte-identical in apps/api/src/mcp/lot-tools.ts (the HTTP MCP server) and
// packages/mcp/src/tools/lot-tools.ts (the stdio package); it depends on zod
// only.
//
// Every answer is built from the named fields below, so a new field of the
// API stays out until it is added here. No tool holds, releases, rejects or
// recalls a lot: a person does that in the app.

type JsonClient = {
  json(path: string, init?: RequestInit): Promise<unknown>;
};

type LotToolRegistrar<Result> = <Schema extends z.ZodObject>(
  name: string,
  config: { description: string; inputSchema: Schema },
  callback: (args: z.output<Schema>) => Promise<Result>,
) => unknown;

export type LotToolAdapters<Result> = {
  register: LotToolRegistrar<Result>;
  client: JsonClient;
  /** Runs one API call and wraps its JSON (or its error) as a tool result. */
  run: (fn: () => Promise<unknown>) => Promise<Result>;
};

type Json = Record<string, unknown>;

const id = z.string().trim().min(1).max(64);

const LOT_FIELDS = [
  "id",
  "number",
  "kind",
  "status",
  "expiresOn",
  "expiry",
  "manufacturedOn",
  "supplierLot",
  "supplierName",
  "onHand",
  "available",
] as const;
const ITEM_FIELDS = ["id", "number", "revision", "name", "unitCode"] as const;
const DOCUMENT_FIELDS = [
  "documentId",
  "number",
  "purpose",
  "partnerName",
  "postingDate",
  "lotId",
  "quantity",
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

const lotOf = (value: unknown, fields: readonly string[] = LOT_FIELDS) => ({
  ...pick(value, fields),
  item: pick((value as Json | null)?.item, ITEM_FIELDS),
});

function tracedOf(value: unknown) {
  if (!value) return null;
  const traced = value as Json;
  const list = (key: string) =>
    Array.isArray(traced[key]) ? (traced[key] as unknown[]) : [];
  return {
    lots: list("lots").map((lot) => lotOf(lot, [...LOT_FIELDS, "depth"])),
    workOrders: list("orders").map((order) => ({
      ...pick(order, ["id", "number", "status"]),
      item: (order as Json).item
        ? pick((order as Json).item, [...ITEM_FIELDS, "tracked"])
        : null,
    })),
    links: pickAll(traced.links, [
      "kind",
      "fromLotId",
      "toLotId",
      "orderId",
      "lotId",
      "quantity",
    ]),
    documents: traced.documents
      ? pickAll(traced.documents, DOCUMENT_FIELDS)
      : null,
    stopped: traced.stopped ?? null,
  };
}

const path = (workspaceId: string, rest: string) =>
  `/api/lots/${encodeURIComponent(workspaceId)}/${rest}`;

export function registerLotTools<Result>({
  register,
  client,
  run,
}: LotToolAdapters<Result>) {
  register(
    "search_lots",
    {
      description:
        "Find batches and serial numbers (lots), up to 50 at a time: number, item, status (available, on_hold or rejected), expiry date and how much is in stock. Give nextCursor back as cursor for the next page. Quantities are decimal text in the item's own unit and null without stock:read. Needs lot:read; the Lots app must be on.",
      inputSchema: z.object({
        workspaceId: id,
        q: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe("Part of the lot number, the supplier's lot or the item"),
        itemId: id.optional(),
        status: z.enum(["available", "on_hold", "rejected"]).optional(),
        kind: z.enum(["batch", "serial"]).optional(),
        siteId: id.optional().describe("With stock at this site"),
        view: z
          .enum(["all", "in_stock", "expiring", "expired", "used_up"])
          .optional()
          .describe("expiring: in stock and near its expiry date"),
        cursor: z.string().max(600).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
    },
    async ({ workspaceId, ...filters }) =>
      run(async () => {
        const query = new URLSearchParams();
        for (const [key, value] of Object.entries(filters)) {
          if (value !== undefined && value !== "") {
            query.set(key, String(value));
          }
        }
        const page = (await client.json(
          path(workspaceId, `lots${query.size > 0 ? `?${query}` : ""}`),
          { method: "GET" },
        )) as Json;
        return {
          lots: Array.isArray(page.lots)
            ? page.lots.map((lot) => lotOf(lot))
            : [],
          nextCursor: page.nextCursor ?? null,
        };
      }),
  );

  register(
    "get_lot",
    {
      description:
        "One batch or serial number by ID: its item, status, dates, properties, where its stock is, why it is on hold, its recalls, and the document or work order it came from. Quantities are decimal text in the item's own unit. Needs lot:read (and stock:read for quantities and places); the Lots app must be on.",
      inputSchema: z.object({ workspaceId: id, lotId: id }),
    },
    async ({ workspaceId, lotId }) =>
      run(async () => {
        const lot = (await client.json(
          path(workspaceId, `lots/${encodeURIComponent(lotId)}`),
          { method: "GET" },
        )) as Json;
        return {
          ...lotOf(lot),
          notes: lot.notes ?? null,
          properties: pickAll(lot.properties, ["label", "value"]),
          stock: lot.stock
            ? pickAll(lot.stock, ["site", "bin", "onHand", "available"])
            : null,
          holds: pickAll(lot.holds, [
            "id",
            "source",
            "sourceNumber",
            "reason",
            "createdAt",
            "releasedAt",
            "releaseNote",
          ]),
          recalls: pickAll(lot.recalls, ["id", "number", "title", "status"]),
          sourceDocument: lot.sourceDocument
            ? pick(lot.sourceDocument, ["id", "number", "kind"])
            : null,
          workOrder: lot.workOrder
            ? pick(lot.workOrder, ["id", "number"])
            : null,
        };
      }),
  );

  register(
    "trace_lot",
    {
      description:
        "Trace one batch or serial number. up: the lots it was made from and the receipts that brought them in, with the supplier. down: the lots it went into and the shipments that sent them out, with the customer. depth is how many steps a lot is from this one; stopped is not null when there is more than the trace shows. A work order without a number is one you may not see. Needs lot:read (and stock:read for quantities and documents); the Lots app must be on.",
      inputSchema: z.object({
        workspaceId: id,
        lotId: id,
        direction: z
          .enum(["up", "down", "both"])
          .optional()
          .describe("Default both"),
      }),
    },
    async ({ workspaceId, lotId, direction }) =>
      run(async () => {
        const trace = (await client.json(
          path(
            workspaceId,
            `trace/${encodeURIComponent(lotId)}${direction ? `?direction=${direction}` : ""}`,
          ),
          { method: "GET" },
        )) as Json;
        return { up: tracedOf(trace.up), down: tracedOf(trace.down) };
      }),
  );
}
