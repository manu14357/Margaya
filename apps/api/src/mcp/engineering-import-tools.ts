import { z } from "zod";

// Engineering data import (Items app): items and BOM lines keyed by the other
// system's own keys. This file is kept byte-identical in
// apps/api/src/mcp/engineering-import-tools.ts (the HTTP MCP server) and
// packages/mcp/src/tools/engineering-import-tools.ts (the stdio package); it
// depends on zod only.
//
// Files are left out on purpose: base64 drawings do not belong in a model's
// context, and the app or the REST route takes them.

type JsonClient = {
  json(path: string, init?: RequestInit): Promise<unknown>;
};

type EngineeringImportToolRegistrar<Result> = <Schema extends z.ZodObject>(
  name: string,
  config: { description: string; inputSchema: Schema },
  callback: (args: z.output<Schema>) => Promise<Result>,
) => unknown;

export type EngineeringImportToolAdapters<Result> = {
  register: EngineeringImportToolRegistrar<Result>;
  client: JsonClient;
  /** Runs one API call and wraps its JSON (or its error) as a tool result. */
  run: (fn: () => Promise<unknown>) => Promise<Result>;
};

type Json = Record<string, unknown>;

// The route's own limits, so a model hears about them before the call.
const MAX_ITEMS = 500;
const MAX_LINES = 2000;

const id = z.string().trim().min(1).max(64);
const key = z.string().trim().min(1).max(200);
const decimal = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,12})?$/, {
    message: "A decimal number as text, zero or above",
  });

function pick(value: unknown, fields: readonly string[]): Json {
  const source = (value ?? {}) as Json;
  return Object.fromEntries(
    fields
      .filter((field) => source[field] !== undefined)
      .map((field) => [field, source[field]]),
  );
}

export function registerEngineeringImportTools<Result>({
  register,
  client,
  run,
}: EngineeringImportToolAdapters<Result>) {
  register(
    "import_engineering_data",
    {
      description:
        "Bring items and their BOMs from another system (a CAD vault, a parts list, an old ERP) into a workspace. Each item has its key in that system, kept as the item's external reference: a new key adds an item, a known key updates only what differs. BOM lines name a parent and a component by those keys; a parent gets a new draft method only when its lines differ from the current one. Sending the same data again changes nothing, so a failed call can simply be repeated. Each row answers on its own; one bad row does not stop the others. Returns counts (created, updated, boms, unchanged, failed) and one outcome per row. Drawings and other files are added in the app. Needs item:create, item:update and item_method:update; the Items app must be on.",
      inputSchema: z.object({
        workspaceId: id,
        items: z
          .array(
            z.object({
              key: key.describe("The item's key in the other system"),
              number: z
                .string()
                .max(60)
                .nullable()
                .optional()
                .describe(
                  "An item number to use; left out, the workspace's numbering gives one",
                ),
              name: z.string().trim().min(1).max(120),
              kind: z
                .enum(["part", "material", "tool", "consumable", "service"])
                .optional(),
              unit: z
                .string()
                .max(20)
                .nullable()
                .optional()
                .describe("A unit code of this workspace, like pcs or kg"),
              supply: z
                .enum(["make", "buy", "stock"])
                .optional()
                .describe(
                  "Whether the item is made, bought or taken from stock",
                ),
              description: z.string().max(2000).nullable().optional(),
              externalUrl: z
                .string()
                .max(2000)
                .nullable()
                .optional()
                .describe("A link back to the item in the other system"),
            }),
          )
          .max(MAX_ITEMS)
          .optional(),
        bomLines: z
          .array(
            z.object({
              parentKey: key,
              componentKey: key,
              quantity: decimal.describe(
                "Decimal text per one parent, like 2 or 0.25",
              ),
              lineType: z
                .enum(["sub_assembly", "kit", "bought", "stock"])
                .nullable()
                .optional(),
            }),
          )
          .max(MAX_LINES)
          .optional(),
      }),
    },
    async ({ workspaceId, items, bomLines }) =>
      run(async () => {
        const answer = (await client.json(
          `/api/configurator/${encodeURIComponent(workspaceId)}/import`,
          {
            method: "POST",
            body: JSON.stringify({
              items: items ?? [],
              bomLines: bomLines ?? [],
            }),
          },
        )) as Json | null;
        const outcomes = Array.isArray(answer?.outcomes)
          ? (answer.outcomes as unknown[])
          : [];
        return {
          summary: pick(answer?.summary, [
            "created",
            "updated",
            "boms",
            "unchanged",
            "failed",
          ]),
          outcomes: outcomes.map((outcome) =>
            pick(outcome, ["section", "key", "action", "message"]),
          ),
        };
      }),
  );
}
