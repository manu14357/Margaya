import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Open orders from another system at go-live: sales, purchase and work
// orders from CSV. A check reports every problem and the numbers the orders
// would get; the import makes them as drafts.

export type OpenOrderKind = "sales" | "purchase" | "work";

type Api = (typeof client)["record-import"][":workspaceId"];
export type OrderImportReport = InferResponseType<
  Api["sales-orders"]["$post"],
  200
>;
export type OrderImportInput = {
  csv: string;
  dryRun?: boolean;
  createMissing?: boolean;
};

const PATH = {
  sales: "sales-orders",
  purchase: "purchase-orders",
  work: "work-orders",
} as const;

export async function importOpenOrders(
  workspaceId: string,
  kind: OpenOrderKind,
  input: OrderImportInput,
): Promise<OrderImportReport> {
  const response = await client["record-import"][":workspaceId"][
    PATH[kind]
  ].$post({ param: { workspaceId }, json: input });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as OrderImportReport;
}
