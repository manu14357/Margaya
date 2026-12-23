import { z } from "zod";

// Customer unit tools (Service app): read only. This file is kept
// byte-identical in apps/api/src/mcp/service-unit-tools.ts (the HTTP MCP
// server) and packages/mcp/src/tools/service-unit-tools.ts (the stdio
// package); it depends on zod only.
//
// Every answer is built from the named fields below, so a new field of the
// API stays out until it is added here.

type JsonClient = {
  json(path: string, init?: RequestInit): Promise<unknown>;
};

type UnitToolRegistrar<Result> = <Schema extends z.ZodObject>(
  name: string,
  config: { description: string; inputSchema: Schema },
  callback: (args: z.output<Schema>) => Promise<Result>,
) => unknown;

export type ServiceUnitToolAdapters<Result> = {
  register: UnitToolRegistrar<Result>;
  client: JsonClient;
  /** Runs one API call and wraps its JSON (or its error) as a tool result. */
  run: (fn: () => Promise<unknown>) => Promise<Result>;
};

type Json = Record<string, unknown>;

const id = z.string().trim().min(1).max(64);

const UNIT_FIELDS = [
  "id",
  "name",
  "serialNumber",
  "status",
  "shippedOn",
  "labourWarrantyEnds",
  "partsWarrantyEnds",
] as const;

function pick(value: unknown, fields: readonly string[]): Json {
  const source = (value ?? {}) as Json;
  return Object.fromEntries(
    fields
      .filter((field) => source[field] !== undefined)
      .map((field) => [field, source[field]]),
  );
}

const unitOf = (value: unknown) => {
  const unit = (value ?? {}) as Json;
  return {
    ...pick(unit, UNIT_FIELDS),
    warranty: pick(unit.warranty, ["labour", "parts"]),
    item: unit.item
      ? pick(unit.item, ["id", "number", "revision", "name"])
      : null,
    customer: pick(unit.customer, ["id", "number", "name"]),
    site: unit.site ? pick(unit.site, ["id", "name"]) : null,
  };
};

export function registerServiceUnitTools<Result>({
  register,
  client,
  run,
}: ServiceUnitToolAdapters<Result>) {
  register(
    "search_service_units",
    {
      description:
        "Find products at customers (units), up to 50 at a time: name, serial number, item, customer, status (in_service, at_depot, returned or retired), when it was shipped, when its labour and parts warranties end, and whether each covers it today. Give nextCursor back as cursor for the next page. Needs service_unit:read; the Service app must be on.",
      inputSchema: z.object({
        workspaceId: id,
        q: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe("Part of the serial number, the name, item or customer"),
        customerId: id.optional(),
        itemId: id.optional(),
        status: z
          .enum(["in_service", "at_depot", "returned", "retired", "current"])
          .optional()
          .describe("current: every unit that is not retired"),
        warranty: z
          .enum(["covered", "ending", "expired"])
          .optional()
          .describe(
            "covered: labour or parts are covered today; ending: the last of both ends within 30 days; expired: neither is",
          ),
        cursor: z.string().max(1000).optional(),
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
          `/api/service/${encodeURIComponent(workspaceId)}/units${query.size > 0 ? `?${query}` : ""}`,
          { method: "GET" },
        )) as Json;
        return {
          units: Array.isArray(page.units) ? page.units.map(unitOf) : [],
          nextCursor: page.nextCursor ?? null,
        };
      }),
  );
}
