import { z } from "zod";

// Customer tools (Sales and Service apps), read only. This file is kept
// byte-identical in apps/api/src/mcp/customer-tools.ts (the HTTP MCP server)
// and packages/mcp/src/tools/customer-tools.ts (the stdio package); it depends
// on zod only.
//
// Answers are built from the named fields below, so a new field of the API
// stays out until it is added here. Never prices, price lists, totals, tax
// details or internal notes.

type JsonClient = {
  json(path: string, init?: RequestInit): Promise<unknown>;
};

type CustomerToolRegistrar<Result> = <Schema extends z.ZodObject>(
  name: string,
  config: { description: string; inputSchema: Schema },
  callback: (args: z.output<Schema>) => Promise<Result>,
) => unknown;

export type CustomerToolAdapters<Result> = {
  register: CustomerToolRegistrar<Result>;
  client: JsonClient;
  /** Runs one API call and wraps its JSON (or its error) as a tool result. */
  run: (fn: () => Promise<unknown>) => Promise<Result>;
};

type Json = Record<string, unknown>;

const id = z.string().trim().min(1).max(64);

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

const path = (workspaceId: string, customerId?: string) =>
  `/api/customers/${encodeURIComponent(workspaceId)}/customers${
    customerId === undefined ? "" : `/${encodeURIComponent(customerId)}`
  }`;

const CUSTOMER_FIELDS = [
  "id",
  "number",
  "name",
  "status",
  "type",
  "currency",
  "email",
  "phone",
  "owner",
  "updatedAt",
] as const;
const CONTACT_FIELDS = [
  "id",
  "name",
  "email",
  "phone",
  "role",
  "isPrimary",
] as const;

export function registerCustomerTools<Result>({
  register,
  client,
  run,
}: CustomerToolAdapters<Result>) {
  register(
    "search_customers",
    {
      description:
        "Find customers by name, number, email, contact or external reference, up to 50 at a time: number, name, status, type, owner and the main contact. Pass nextCursor back as cursor for the next page. Status usable means everyone but the ones turned off. Never prices. Needs customer:read; the Sales or Service app must be on.",
      inputSchema: z.object({
        workspaceId: id,
        q: z.string().trim().max(200).optional(),
        status: z
          .enum(["prospect", "active", "on_hold", "inactive", "usable", "all"])
          .optional()
          .describe("Default all"),
        type: z
          .string()
          .trim()
          .max(60)
          .optional()
          .describe("The workspace's own label, for example Distributor"),
        ownerId: id.optional(),
        cursor: z.string().max(1_000).optional(),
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
          `${path(workspaceId)}${query.size > 0 ? `?${query}` : ""}`,
          { method: "GET" },
        )) as Json;
        const customers = Array.isArray(page.customers) ? page.customers : [];
        return {
          customers: customers.map((customer: Json) => ({
            ...pick(customer, CUSTOMER_FIELDS),
            contact: customer.contact
              ? pick(customer.contact, ["id", "name", "email", "phone"])
              : null,
          })),
          total: page.total,
          nextCursor: page.nextCursor ?? null,
        };
      }),
  );

  register(
    "get_customer",
    {
      description:
        "One customer by ID: status, owner, payment terms, contacts and addresses, and the numbers and statuses of its newest quotes, orders, invoices, service jobs, units and returns, as far as you may read them. Never prices, totals or tax details. Needs customer:read; the Sales or Service app must be on.",
      inputSchema: z.object({ workspaceId: id, customerId: id }),
    },
    async ({ workspaceId, customerId }) =>
      run(async () => {
        const customer = (await client.json(path(workspaceId, customerId), {
          method: "GET",
        })) as Json;
        const documents = (await client.json(
          `${path(workspaceId, customerId)}/documents`,
          { method: "GET" },
        )) as Json;
        const groups = Array.isArray(documents.groups) ? documents.groups : [];
        return {
          ...pick(customer, [
            ...CUSTOMER_FIELDS,
            "website",
            "paymentTerms",
            "paymentDays",
            "externalRef",
            "createdAt",
          ]),
          contacts: pickAll(customer.contacts, CONTACT_FIELDS),
          addresses: pickAll(customer.addresses, [
            "id",
            "name",
            "line1",
            "line2",
            "city",
            "region",
            "postalCode",
            "country",
            "isShipTo",
            "isBillTo",
          ]),
          documents: groups.map((group: Json) => ({
            kind: group.kind,
            total: group.total,
            entries: pickAll(group.entries, [
              "id",
              "number",
              "title",
              "status",
              "date",
            ]),
          })),
        };
      }),
  );
}
