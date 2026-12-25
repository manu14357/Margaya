import { client, windowId } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "@/fetchers/purchasing/suppliers";
import { HttpError } from "@/lib/http-error";
import { fileNameFromDisposition } from "@/lib/task-export/file-name";

// Supplier bills, the tie-out and the purchase price variance, plus the bill match tolerances of the finance settings. Amounts
// are decimal strings in the bill's currency.

const ws = () => client.finance.workspace[":workspaceId"];
const bills = () => ws().bills;
const one = () => bills()[":billId"];
type Bills = ReturnType<typeof bills>;
type One = ReturnType<typeof one>;
type Line = One["lines"][":lineId"];
type Ws = ReturnType<typeof ws>;

export type BillList = InferResponseType<Bills["$get"], 200>;
export type BillSummary = BillList["bills"][number];
export type BillStatus = BillSummary["status"];
export type BillListQuery = InferRequestType<Bills["$get"]>["query"];
export type Bill = InferResponseType<One["$get"], 200>;
export type BillLine = Bill["lines"][number];
export type BillProblem = NonNullable<BillLine["matchProblems"]>[number];
export type CreateBillInput = InferRequestType<Bills["$post"]>["json"];
export type UpdateBillInput = InferRequestType<One["$patch"]>["json"];
export type AddBillLinesInput = InferRequestType<One["lines"]["$post"]>["json"];
export type BillLineInput = NonNullable<AddBillLinesInput["lines"]>[number];
export type UpdateBillLineInput = InferRequestType<Line["$patch"]>["json"];
export type ApproveBillInput = InferRequestType<
  One["approve"]["$post"]
>["json"];
export type BillableOrders = InferResponseType<
  Ws["billable-orders"]["$get"],
  200
>;
export type BillableOrder = BillableOrders["orders"][number];
export type BillReceipts = InferResponseType<One["receipts"]["$get"], 200>;
export type TieOut = InferResponseType<Ws["bill-tie-out"]["$get"], 200>;
export type TieOutRow = TieOut["rows"][number];
export type PriceVariance = InferResponseType<
  Ws["price-variance"]["$get"],
  200
>;
export type PriceVarianceQuery = InferRequestType<
  Ws["price-variance"]["$get"]
>["query"];
export type FinanceSettings = InferResponseType<Ws["settings"]["$get"], 200>;
export type FinanceSettingsInput = InferRequestType<
  Ws["settings"]["$put"]
>["json"];

export type TaxCode = InferResponseType<Ws["tax-codes"]["$get"], 200>[number];

export const BILLS_PAGE = 50;

export async function listBills(workspaceId: string, query: BillListQuery) {
  return json<BillList>(await bills().$get({ param: { workspaceId }, query }));
}

export async function getBill(workspaceId: string, billId: string) {
  return json<Bill>(await one().$get({ param: { workspaceId, billId } }));
}

// Files are binary: read with fetch, as every other download is.
async function download(url: URL, fallback: string) {
  const response = await fetch(url, {
    credentials: "include",
    headers: { "X-Margaya-Window-Id": windowId },
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return {
    blob: await response.blob(),
    fileName: fileNameFromDisposition(
      response.headers.get("Content-Disposition"),
      fallback,
    ),
    truncated: response.headers.get("X-Margaya-Truncated") === "true",
  };
}

export async function downloadBillPdf(
  param: { workspaceId: string; billId: string },
  locale: string,
) {
  const url = one().pdf.$url({ param, query: {} });
  url.searchParams.set("locale", locale);
  return download(url, "bill.pdf");
}

/** The list as CSV, one row per line; `query` holds the list's own filters. */
export async function exportBills(workspaceId: string, query: BillListQuery) {
  const url = bills().export.$url({ param: { workspaceId }, query: {} });
  for (const [key, value] of Object.entries(query)) {
    if (value) url.searchParams.set(key, String(value));
  }
  return download(url, "supplier-bills.csv");
}

export async function createBill(workspaceId: string, input: CreateBillInput) {
  return json<Bill>(
    await bills().$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateBill(
  workspaceId: string,
  billId: string,
  input: UpdateBillInput,
) {
  return json<Bill>(
    await one().$patch({ param: { workspaceId, billId }, json: input }),
  );
}

export async function addBillLines(
  workspaceId: string,
  billId: string,
  input: AddBillLinesInput,
) {
  return json<Bill>(
    await one().lines.$post({ param: { workspaceId, billId }, json: input }),
  );
}

export async function updateBillLine(
  workspaceId: string,
  billId: string,
  lineId: string,
  input: UpdateBillLineInput,
) {
  return json<Bill>(
    await one().lines[":lineId"].$patch({
      param: { workspaceId, billId, lineId },
      json: input,
    }),
  );
}

export async function deleteBillLine(
  workspaceId: string,
  billId: string,
  lineId: string,
) {
  return json<Bill>(
    await one().lines[":lineId"].$delete({
      param: { workspaceId, billId, lineId },
    }),
  );
}

export async function matchBill(workspaceId: string, billId: string) {
  return json<Bill>(
    await one().match.$post({ param: { workspaceId, billId } }),
  );
}

export async function approveBill(
  workspaceId: string,
  billId: string,
  input: ApproveBillInput,
) {
  return json<Bill>(
    await one().approve.$post({ param: { workspaceId, billId }, json: input }),
  );
}

export async function markBillPaid(
  workspaceId: string,
  billId: string,
  paidOn: string | null,
) {
  return json<Bill>(
    await one().paid.$post({
      param: { workspaceId, billId },
      json: { paidOn },
    }),
  );
}

export async function voidBill(
  workspaceId: string,
  billId: string,
  reason: string,
) {
  return json<Bill>(
    await one().void.$post({
      param: { workspaceId, billId },
      json: { reason },
    }),
  );
}

export async function listBillReceipts(workspaceId: string, billId: string) {
  return json<BillReceipts>(
    await one().receipts.$get({ param: { workspaceId, billId } }),
  );
}

export async function listBillableOrders(
  workspaceId: string,
  supplierId: string,
) {
  return json<BillableOrders>(
    await ws()["billable-orders"].$get({
      param: { workspaceId },
      query: { supplierId },
    }),
  );
}

export async function getTieOut(workspaceId: string, supplierId?: string) {
  return json<TieOut>(
    await ws()["bill-tie-out"].$get({
      param: { workspaceId },
      query: supplierId ? { supplierId } : {},
    }),
  );
}

export async function getPriceVariance(
  workspaceId: string,
  query: PriceVarianceQuery,
) {
  return json<PriceVariance>(
    await ws()["price-variance"].$get({ param: { workspaceId }, query }),
  );
}

export async function getFinanceSettings(workspaceId: string) {
  return json<FinanceSettings>(
    await ws().settings.$get({ param: { workspaceId } }),
  );
}

export async function saveFinanceSettings(
  workspaceId: string,
  input: FinanceSettingsInput,
) {
  return json<FinanceSettings>(
    await ws().settings.$put({ param: { workspaceId }, json: input }),
  );
}

/** Active tax codes a purchase line may use. */
export async function listPurchaseTaxCodes(workspaceId: string) {
  const codes = await json<TaxCode[]>(
    await ws()["tax-codes"].$get({ param: { workspaceId } }),
  );
  return codes.filter((code) => code.active && code.appliesTo !== "sales");
}
