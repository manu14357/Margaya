import type { Context } from "hono";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../../openapi";
import { requestHiddenProjectIds } from "../../project/visibility";
import { requestLocale } from "../../project-template/create";
import { requirePurchasingApp } from "../../purchasing/platform";
import { checkSignature, saveSignature } from "../../signature/service";
import { requireUserSession } from "../../utils/require-user-session";
import { requireWorkspacePermission } from "../../utils/require-workspace-permission";
import { workspaceAccess } from "../../utils/workspace-access-middleware";
import { requireWorkspaceApp } from "../../workspace-app/gate";
import { priceVariance, tieOut } from "./reports";
import {
  billableOrdersSchema,
  billReceiptsSchema,
  billTieOutSchema,
  priceVarianceSchema,
  supplierBillDetailSchema,
  supplierBillListSchema,
} from "./response";
import {
  addBillLinesBody,
  approveBillBody,
  billableOrdersQuery,
  billLineParam,
  billParam,
  createBillBody,
  listBillsQuery,
  paidBillBody,
  priceVarianceQuery,
  tieOutQuery,
  updateBillBody,
  updateBillLineBody,
  voidBillBody,
  workspaceParam,
} from "./schema";
import {
  addBillLines,
  approveBill,
  type BillCaller,
  billableOrders,
  billDetail,
  billReceipts,
  createBill,
  deleteBillLine,
  listBills,
  markBillPaid,
  matchBill,
  updateBill,
  updateBillLine,
  voidBill,
} from "./service";
import { SUPPLIER_BILL_RECORD_TYPE } from "./types";
import "./records";
import "./subscribers";

// Supplier bills under /finance (tag "Purchasing"): a bill against the
// orders and receipts of one supplier, the three-way match, approval (over a
// mismatch only with a reason), the paid date, void, and the tie-out. Bills
// live in the Purchasing app; the price variance report lives in Costing
// and needs cost:read. A bill on an order of a project the caller can't see
// answers 404.

const TAGS = ["Purchasing"];
const APP_OFF = "or the Purchasing app is off (code APP_DISABLED)";
const NOT_FOUND = "Bill not found";
const NOT_NOW =
  "The bill's status doesn't allow this now (approved and void bills can't change)";

type Variables = BaseVariables & { workspaceId: string };

const access = (permission: Record<string, string[]>) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requirePurchasingApp(),
];
const json = <T>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(`Missing ${permission}, ${APP_OFF}`);
const bill200 = jsonResponse("The bill", supplierBillDetailSchema);

async function callerOf(c: Context): Promise<BillCaller> {
  return {
    workspaceId: c.get("workspaceId"),
    userId: c.get("userId"),
    hiddenProjectIds: await requestHiddenProjectIds(c),
  };
}

// --- Reads ------------------------------------------------------------------

const listRoute = createRoute({
  method: "get",
  operationId: "listSupplierBills",
  path: "/workspace/{workspaceId}/bills",
  tags: TAGS,
  summary: "List supplier bills",
  description:
    "Bills, newest bill date first, 50 a page. Filters: status, supplier, text (number, supplier reference, supplier name) and unpaid. Needs supplier_bill:read.",
  middleware: access({ supplier_bill: ["read"] }),
  request: { params: workspaceParam, query: listBillsQuery },
  responses: {
    200: jsonResponse("A page of bills", supplierBillListSchema),
    400: errorResponse("An invalid filter"),
    403: denied("supplier_bill:read"),
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getSupplierBill",
  path: "/workspace/{workspaceId}/bills/{billId}",
  tags: TAGS,
  summary: "Get a supplier bill",
  description:
    "The bill with its lines, taxes, match problems and price variance. Needs supplier_bill:read.",
  middleware: access({ supplier_bill: ["read"] }),
  request: { params: billParam },
  responses: {
    200: bill200,
    403: denied("supplier_bill:read"),
    404: errorResponse(NOT_FOUND),
  },
});

const receiptsRoute = createRoute({
  method: "get",
  operationId: "listSupplierBillReceipts",
  path: "/workspace/{workspaceId}/bills/{billId}/receipts",
  tags: TAGS,
  summary: "List the receipts of a bill's orders",
  description:
    "Receipts of the orders the bill's lines name, for picking the receipt a line bills. Needs supplier_bill:read.",
  middleware: access({ supplier_bill: ["read"] }),
  request: { params: billParam },
  responses: {
    200: jsonResponse("The receipts", billReceiptsSchema),
    403: denied("supplier_bill:read"),
    404: errorResponse(NOT_FOUND),
  },
});

const billableRoute = createRoute({
  method: "get",
  operationId: "listBillableOrders",
  path: "/workspace/{workspaceId}/billable-orders",
  tags: TAGS,
  summary: "List a supplier's orders to bill",
  description:
    "Released and received purchase orders of the supplier, per line what was ordered, received, billed by open bills and still to bill. Needs supplier_bill:create.",
  middleware: access({ supplier_bill: ["create"] }),
  request: { params: workspaceParam, query: billableOrdersQuery },
  responses: {
    200: jsonResponse("The orders", billableOrdersSchema),
    400: errorResponse("An invalid filter"),
    403: denied("supplier_bill:create"),
  },
});

const tieOutRoute = createRoute({
  method: "get",
  operationId: "getSupplierBillTieOut",
  path: "/workspace/{workspaceId}/bill-tie-out",
  tags: TAGS,
  summary: "Tie receipts out against bills",
  description:
    "Per purchase order line, what was received and not billed and what was billed and not received, valued at the receipt price, with totals per currency (received − billed = open receipts − bills ahead). Counts matched and approved bills. At most 500 rows. Needs supplier_bill:read.",
  middleware: access({ supplier_bill: ["read"] }),
  request: { params: workspaceParam, query: tieOutQuery },
  responses: {
    200: jsonResponse("The tie-out", billTieOutSchema),
    400: errorResponse("An invalid filter"),
    403: denied("supplier_bill:read"),
  },
});

const priceVarianceRoute = createRoute({
  method: "get",
  operationId: "getPurchasePriceVariance",
  path: "/workspace/{workspaceId}/price-variance",
  tags: ["Costing"],
  summary: "Get the purchase price variance",
  description:
    "Lines of approved bills whose price differs from the receipt price, with the variance in the bill's currency and in the company currency through the bill's rate, split into the part on units still in stock and the part on units already used. Stock is not revalued. At most 500 lines. Needs cost:read and the Costing app.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ cost: ["read"] }),
    requireWorkspaceApp("costing"),
  ] as const,
  request: { params: workspaceParam, query: priceVarianceQuery },
  responses: {
    200: jsonResponse("The variance", priceVarianceSchema),
    400: errorResponse("An invalid filter"),
    403: errorResponse(
      "Missing cost:read, or the Costing app is off (code APP_DISABLED)",
    ),
  },
});

// --- Writes -----------------------------------------------------------------

const createBillRoute = createRoute({
  method: "post",
  operationId: "createSupplierBill",
  path: "/workspace/{workspaceId}/bills",
  tags: TAGS,
  summary: "Create a supplier bill",
  description:
    "A draft bill for one supplier, numbered BILL-. With orderIds the lines fill from what those orders received and no bill counts yet, and the first bill of an order takes its setup charges and shipping as lines of their own; the currency comes from the orders. Needs supplier_bill:create.",
  middleware: access({ supplier_bill: ["create"] }),
  request: { params: workspaceParam, body: json(createBillBody) },
  responses: {
    200: bill200,
    400: errorResponse(
      "An invalid field, or orders of another supplier or currency",
    ),
    403: denied("supplier_bill:create"),
    404: errorResponse("Supplier or order not found"),
  },
});

const updateBillRoute = createRoute({
  method: "patch",
  operationId: "updateSupplierBill",
  path: "/workspace/{workspaceId}/bills/{billId}",
  tags: TAGS,
  summary: "Update a supplier bill",
  description:
    "Change the supplier reference, dates or notes of a draft or matched bill. Needs supplier_bill:update.",
  middleware: access({ supplier_bill: ["update"] }),
  request: { params: billParam, body: json(updateBillBody) },
  responses: {
    200: bill200,
    400: errorResponse("An invalid field"),
    403: denied("supplier_bill:update"),
    404: errorResponse(NOT_FOUND),
    409: errorResponse(NOT_NOW),
  },
});

const addLinesRoute = createRoute({
  method: "post",
  operationId: "addSupplierBillLines",
  path: "/workspace/{workspaceId}/bills/{billId}/lines",
  tags: TAGS,
  summary: "Add lines to a supplier bill",
  description:
    "Add lines by hand, or with fromOrderIds what those orders received and no bill counts yet, with their setup charges and shipping the first time. The bill goes back to draft. Needs supplier_bill:update.",
  middleware: access({ supplier_bill: ["update"] }),
  request: { params: billParam, body: json(addBillLinesBody) },
  responses: {
    200: bill200,
    400: errorResponse("An invalid line"),
    403: denied("supplier_bill:update"),
    404: errorResponse(NOT_FOUND),
    409: errorResponse(NOT_NOW),
  },
});

const updateLineRoute = createRoute({
  method: "patch",
  operationId: "updateSupplierBillLine",
  path: "/workspace/{workspaceId}/bills/{billId}/lines/{lineId}",
  tags: TAGS,
  summary: "Update a supplier bill line",
  description:
    "Change a line's quantity, price, tax code, receipt or description. The bill goes back to draft. Needs supplier_bill:update.",
  middleware: access({ supplier_bill: ["update"] }),
  request: { params: billLineParam, body: json(updateBillLineBody) },
  responses: {
    200: bill200,
    400: errorResponse("An invalid field"),
    403: denied("supplier_bill:update"),
    404: errorResponse(`${NOT_FOUND}, or the line`),
    409: errorResponse(NOT_NOW),
  },
});

const deleteLineRoute = createRoute({
  method: "delete",
  operationId: "deleteSupplierBillLine",
  path: "/workspace/{workspaceId}/bills/{billId}/lines/{lineId}",
  tags: TAGS,
  summary: "Delete a supplier bill line",
  description: "The bill goes back to draft. Needs supplier_bill:update.",
  middleware: access({ supplier_bill: ["update"] }),
  request: { params: billLineParam },
  responses: {
    200: bill200,
    403: denied("supplier_bill:update"),
    404: errorResponse(`${NOT_FOUND}, or the line`),
    409: errorResponse(NOT_NOW),
  },
});

const matchRoute = createRoute({
  method: "post",
  operationId: "matchSupplierBill",
  path: "/workspace/{workspaceId}/bills/{billId}/match",
  tags: TAGS,
  summary: "Match a supplier bill",
  description:
    "Check every line against its order and receipts within the finance settings' tolerances, store the problems and price variance per line, and set the bill to matched. Needs supplier_bill:update.",
  middleware: access({ supplier_bill: ["update"] }),
  request: { params: billParam },
  responses: {
    200: bill200,
    403: denied("supplier_bill:update"),
    404: errorResponse(NOT_FOUND),
    409: errorResponse(`${NOT_NOW}, or the bill has no lines`),
  },
});

const approveRoute = createRoute({
  method: "post",
  operationId: "approveSupplierBill",
  path: "/workspace/{workspaceId}/bills/{billId}/approve",
  tags: TAGS,
  summary: "Approve a supplier bill",
  description:
    "Match the bill again and approve it. Never by someone who entered the bill or changed what it says, and only by a signed-in person, not an API key or a connection. A bill that does not match answers 409 unless overrideReason says why it is approved anyway. Takes a signature when the workspace asks one for supplier bills (400, code SIGNATURE_REQUIRED). Needs supplier_bill:approve.",
  middleware: [...access({ supplier_bill: ["approve"] }), requireUserSession],
  request: { params: billParam, body: json(approveBillBody) },
  responses: {
    200: bill200,
    400: errorResponse(
      "An invalid field, or the signing step is missing or wrong (codes SIGNATURE_REQUIRED, SIGNATURE_MEANING, SIGNATURE_NO_PASSWORD)",
    ),
    403: errorResponse(
      `Missing supplier_bill:approve, ${APP_OFF}, you entered or changed the bill yourself, the caller is an API key or a connection, or the signature was refused (codes SIGNATURE_SESSION_REQUIRED, SIGNATURE_INVALID)`,
    ),
    404: errorResponse(NOT_FOUND),
    409: errorResponse(`${NOT_NOW}, or the bill does not match`),
    429: errorResponse("Too many signing attempts; try again later"),
  },
});

const paidRoute = createRoute({
  method: "post",
  operationId: "markSupplierBillPaid",
  path: "/workspace/{workspaceId}/bills/{billId}/paid",
  tags: TAGS,
  summary: "Set or clear a bill's paid date",
  description:
    "Only a date: Margaya does not pay bills. Only for approved bills; paidOn null clears it. Needs supplier_bill:update.",
  middleware: access({ supplier_bill: ["update"] }),
  request: { params: billParam, body: json(paidBillBody) },
  responses: {
    200: bill200,
    400: errorResponse("An invalid date"),
    403: denied("supplier_bill:update"),
    404: errorResponse(NOT_FOUND),
    409: errorResponse("The bill is not approved"),
  },
});

const voidRoute = createRoute({
  method: "post",
  operationId: "voidSupplierBill",
  path: "/workspace/{workspaceId}/bills/{billId}/void",
  tags: TAGS,
  summary: "Void a supplier bill",
  description:
    "Void the bill with a reason; it stops counting against its orders. A paid bill needs its paid date cleared first. Needs supplier_bill:void.",
  middleware: access({ supplier_bill: ["void"] }),
  request: { params: billParam, body: json(voidBillBody) },
  responses: {
    200: bill200,
    400: errorResponse("A reason is needed"),
    403: denied("supplier_bill:void"),
    404: errorResponse(NOT_FOUND),
    409: errorResponse("The bill is void already, or it is paid"),
  },
});

const router = apiRouter<Variables>()
  .openapi(listRoute, async (c) =>
    c.json(await listBills(await callerOf(c), c.req.valid("query")), 200),
  )
  .openapi(billableRoute, async (c) =>
    c.json(
      await billableOrders(await callerOf(c), c.req.valid("query").supplierId),
      200,
    ),
  )
  .openapi(tieOutRoute, async (c) =>
    c.json(await tieOut(await callerOf(c), c.req.valid("query")), 200),
  )
  .openapi(priceVarianceRoute, async (c) =>
    c.json(await priceVariance(await callerOf(c), c.req.valid("query")), 200),
  )
  .openapi(getRoute, async (c) =>
    c.json(
      await billDetail(await callerOf(c), c.req.valid("param").billId),
      200,
    ),
  )
  .openapi(receiptsRoute, async (c) =>
    c.json(
      await billReceipts(await callerOf(c), c.req.valid("param").billId),
      200,
    ),
  )
  .openapi(createBillRoute, async (c) => {
    const caller = await callerOf(c);
    const bill = await createBill(
      { ...caller, locale: await requestLocale(c, undefined) },
      c.req.valid("json"),
    );
    return c.json(await billDetail(caller, bill.id), 200);
  })
  .openapi(updateBillRoute, async (c) => {
    const caller = await callerOf(c);
    const { billId } = c.req.valid("param");
    await updateBill(caller, billId, c.req.valid("json"));
    return c.json(await billDetail(caller, billId), 200);
  })
  .openapi(addLinesRoute, async (c) => {
    const caller = await callerOf(c);
    const { billId } = c.req.valid("param");
    await addBillLines(
      { ...caller, locale: await requestLocale(c, undefined) },
      billId,
      c.req.valid("json"),
    );
    return c.json(await billDetail(caller, billId), 200);
  })
  .openapi(updateLineRoute, async (c) => {
    const caller = await callerOf(c);
    const { billId, lineId } = c.req.valid("param");
    await updateBillLine(caller, billId, lineId, c.req.valid("json"));
    return c.json(await billDetail(caller, billId), 200);
  })
  .openapi(deleteLineRoute, async (c) => {
    const caller = await callerOf(c);
    const { billId, lineId } = c.req.valid("param");
    await deleteBillLine(caller, billId, lineId);
    return c.json(await billDetail(caller, billId), 200);
  })
  .openapi(matchRoute, async (c) => {
    const caller = await callerOf(c);
    const { billId } = c.req.valid("param");
    await matchBill(caller, billId);
    return c.json(await billDetail(caller, billId), 200);
  })
  .openapi(approveRoute, async (c) => {
    const caller = await callerOf(c);
    const { billId } = c.req.valid("param");
    const body = c.req.valid("json");
    // 404 for a bill the caller can't see, before anything is asked.
    await billDetail(caller, billId);
    // What is signed is read under the bill's lock and replaces this content,
    // so a change made meanwhile never ends up under another signature.
    const pending = await checkSignature(c, {
      workspaceId: caller.workspaceId,
      kind: "supplier_bill",
      recordType: SUPPLIER_BILL_RECORD_TYPE,
      recordId: billId,
      content: { billId },
      signature: body.signature,
      meanings: ["approved"],
    });
    await approveBill(caller, billId, {
      overrideReason: body.overrideReason,
      sign: async (tx, content) => {
        if (pending) await saveSignature(pending, tx, content);
      },
    });
    return c.json(await billDetail(caller, billId), 200);
  })
  .openapi(paidRoute, async (c) => {
    const caller = await callerOf(c);
    const { billId } = c.req.valid("param");
    await markBillPaid(caller, billId, c.req.valid("json").paidOn);
    return c.json(await billDetail(caller, billId), 200);
  })
  .openapi(voidRoute, async (c) => {
    const caller = await callerOf(c);
    const { billId } = c.req.valid("param");
    await voidBill(caller, billId, c.req.valid("json").reason);
    return c.json(await billDetail(caller, billId), 200);
  });

export default router;
