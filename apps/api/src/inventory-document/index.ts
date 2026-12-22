import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import type { InventorySourceType } from "../database/schema";
import { taskCreateProbe } from "../inspection";
import { loadStockSettings } from "../inventory/catalog";
import { isInventoryAppOn, requireInventoryApp } from "../inventory/platform";
import { stockViewer } from "../inventory-count/access";
import { refusedMove } from "../inventory-count/floor";
import pickingRoutes from "../inventory-picking";
import { isMaintenanceAppOn } from "../maintenance/app-on";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  type z,
} from "../openapi";
import { isProductionAppOn } from "../production/platform";
import { requestHiddenProjectIds } from "../project/visibility";
import { isPurchasingAppOn } from "../purchasing/platform";
import { TASK_NOT_FOUND } from "../record-link/service";
import { isSalesAppOn } from "../sales/platform";
import { isServiceAppOn } from "../service/platform";
import { preflightResponses } from "../utils/posting";
import {
  requireWorkspacePermission,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { appDisabledError } from "../workspace-app/gate";
import { submitDocument, withdrawDocument } from "./approval";
import {
  addLines,
  createDraft,
  deleteDraft,
  deleteLine,
  updateDraft,
  updateLine,
} from "./drafts";
import {
  decideInspection,
  openLineIssue,
  putAway,
  startInspection,
} from "./inspection";
import {
  correctLine,
  type DocumentRef,
  postDocument,
  voidDocument,
} from "./post";
import { assertDocumentProject } from "./project-access";
import { adjustmentsNeedApproval, getDocument, listDocuments } from "./queries";
import { quickAdjust, quickMove } from "./quick";
import {
  documentListSchema,
  documentRefSchema,
  documentSchema,
  lineIssueSchema,
  quickAdjustmentSchema,
  reasonListSchema,
  ruleListSchema,
  settingsSchema,
  siteSettingsSchema,
} from "./response";
import {
  addLinesBody,
  closeTransitBody,
  correctLineBody,
  createDocumentBody,
  createReasonBody,
  createRuleBody,
  documentParam,
  inspectLineBody,
  lineIssueBody,
  lineParam,
  listDocumentsQuery,
  pickLineBody,
  postDocumentBody,
  putAwayBody,
  quickAdjustBody,
  quickMoveBody,
  reasonParam,
  receiveTransferBody,
  ruleParam,
  siteParam,
  submitDocumentBody,
  updateDocumentBody,
  updateLineBody,
  updateReasonBody,
  updateRuleBody,
  updateSettingsBody,
  updateSiteSettingsBody,
  voidDocumentBody,
  workspaceParam,
} from "./schema";
import {
  createReason,
  createStorageRule,
  deleteReason,
  deleteStorageRule,
  listReasons,
  listSiteSettings,
  listStorageRules,
  updateReason,
  updateSettings,
  updateSiteSettings,
  updateStorageRule,
} from "./settings";
import { type DocumentRights, mayWrite } from "./status";
import { findDocument } from "./store";
import {
  closeTransit,
  finishTransfer,
  pickLine,
  receiveTransfer,
  undoLine,
} from "./transfer";
import { DOCUMENT_NOT_FOUND } from "./types";
import "./pdf";
import "./records";
import "./subscribers";

// Stock documents, settings and rules (tag "Inventory"). Mounted under
// /inventory. Reading needs stock:read. Receipts, shipments and transfers
// are written with stock:move; adjustments, voids and corrections, which
// change what the books say without goods moving, with stock:adjust.
// Settings need workspace:manage_settings. Every route runs the app gate
// after its permission check.

const TAGS = ["Inventory"];
const APP_OFF = "the Inventory app is off (code APP_DISABLED)";

type Variables = BaseVariables & { workspaceId: string };

const jsonBody = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

type Permissions = Parameters<typeof requireWorkspacePermission>[0];
const inWorkspace = (permissions: Permissions) =>
  [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(permissions),
    requireInventoryApp(),
  ] as const;

/**
 * Orders, jobs and returns book their quantities with the Inventory app off
 * too, so those can be taken back while the app they belong to is on.
 * Everything else is refused while Inventory is off.
 */
const SOURCE_APP_ON: Record<
  InventorySourceType,
  (workspaceId: string) => Promise<boolean>
> = {
  purchase_order: isPurchasingAppOn,
  work_order: isProductionAppOn,
  sales_order: isSalesAppOn,
  service_return: isServiceAppOn,
  service_job: isServiceAppOn,
  // Parts are issued only with Inventory on; off, the app's switch decides.
  maintenance_order: isMaintenanceAppOn,
  supplier_return: isPurchasingAppOn,
  // A unit is moved only in Inventory itself.
  handling_unit: isInventoryAppOn,
};

async function requireInventoryOrOrderReceipt(
  c: Context<{ Variables: Variables }>,
  next: Next,
) {
  const workspaceId = c.get("workspaceId");
  if (!(await isInventoryAppOn(workspaceId))) {
    const document = await findDocument(
      db,
      workspaceId,
      c.req.param("documentId") ?? "",
    );
    const isOn = document?.sourceType && SOURCE_APP_ON[document.sourceType];
    if (!isOn || !(await isOn(workspaceId)))
      throw appDisabledError("inventory");
  }
  return next();
}

const takingBack = () =>
  [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(ADJUST),
    requireInventoryOrOrderReceipt,
  ] as const;

const READ = { stock: ["read"] } satisfies Permissions;
const MOVE = { stock: ["read", "move"] } satisfies Permissions;
const ADJUST = { stock: ["read", "adjust"] } satisfies Permissions;
const ADMIN = { workspace: ["manage_settings"] } satisfies Permissions;

async function rightsOf(c: Context): Promise<DocumentRights> {
  const can = await workspacePermissionChecker(c);
  return { move: can({ stock: ["move"] }), adjust: can({ stock: ["adjust"] }) };
}

const callerOf = (c: Context) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
});

async function documentOf(c: Context, documentId: string) {
  const document = await findDocument(db, callerOf(c).workspaceId, documentId);
  if (!document) throw new HTTPException(404, { message: DOCUMENT_NOT_FOUND });
  return document;
}

/**
 * The right a write needs depends on the document's kind, which never
 * changes, so it is checked here, before the write takes its lock.
 */
async function assertMayWrite(c: Context, documentId: string) {
  const document = await documentOf(c, documentId);
  if (!mayWrite(document.kind, await rightsOf(c))) {
    throw new HTTPException(403, { message: "Insufficient permissions" });
  }
  await assertDocumentProject(
    c,
    document,
    [document.kind === "adjustment" ? "adjust" : "move"],
    DOCUMENT_NOT_FOUND,
  );
}

/**
 * For the writes whose route already asked the workspace role for `rights`:
 * the same rights in the project the document belongs to.
 */
async function assertMayInProject(
  c: Context,
  documentId: string,
  ...rights: (keyof DocumentRights)[]
) {
  await assertDocumentProject(
    c,
    await documentOf(c, documentId),
    rights,
    DOCUMENT_NOT_FOUND,
  );
}

async function view(c: Context, documentId: string) {
  return getDocument(callerOf(c).workspaceId, documentId, {
    rights: await rightsOf(c),
    hiddenProjectIds: await requestHiddenProjectIds(c),
  });
}

const ref = ({ documentId, number }: DocumentRef) => ({
  id: documentId,
  number,
});

const refused = {
  403: errorResponse(`Missing permission, or ${APP_OFF}`),
  404: errorResponse("Not found in this workspace"),
};
const conflict = {
  409: errorResponse(
    "Not possible in the document's current status (code STATUS_CONFLICT), or somebody else changed it",
  ),
};

// --- Documents ------------------------------------------------------------

const listRoute = createRoute({
  method: "get",
  operationId: "listStockDocuments",
  path: "/{workspaceId}/documents",
  tags: TAGS,
  summary: "List stock documents",
  description:
    "Receipts, shipments, transfers, adjustments and issues to work orders, newest first. Needs stock:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: workspaceParam, query: listDocumentsQuery },
  responses: {
    200: jsonResponse("The documents", documentListSchema),
    400: errorResponse("An invalid filter or cursor"),
    ...refused,
  },
});

const createDocumentRoute = createRoute({
  method: "post",
  operationId: "createStockDocument",
  path: "/{workspaceId}/documents",
  tags: TAGS,
  summary: "Create a stock document",
  description:
    "Creates a draft; no stock moves until it is posted. Needs stock:move, or stock:adjust for an adjustment.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: workspaceParam, body: jsonBody(createDocumentBody) },
  responses: {
    201: jsonResponse("The draft", documentSchema),
    400: errorResponse("An invalid item, location, unit or quantity"),
    ...refused,
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getStockDocument",
  path: "/{workspaceId}/documents/{documentId}",
  tags: TAGS,
  summary: "Get a stock document",
  description:
    "The document with its lines, its stock movements and what the caller may do with it. Needs stock:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: documentParam },
  responses: {
    200: jsonResponse("The document", documentSchema),
    ...refused,
  },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateStockDocument",
  path: "/{workspaceId}/documents/{documentId}",
  tags: TAGS,
  summary: "Change a draft",
  description:
    "Drafts only. Changing the site chooses the lines' usual locations there. Needs stock:move, or stock:adjust for an adjustment.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: documentParam, body: jsonBody(updateDocumentBody) },
  responses: {
    200: jsonResponse("The document", documentSchema),
    400: errorResponse("An invalid field"),
    ...refused,
    ...conflict,
  },
});

const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteStockDocument",
  path: "/{workspaceId}/documents/{documentId}",
  tags: TAGS,
  summary: "Delete a draft",
  description:
    "Drafts only; a posted document is voided instead. Needs stock:move, or stock:adjust for an adjustment.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: documentParam },
  responses: {
    200: jsonResponse("The deleted draft", documentRefSchema),
    ...refused,
    ...conflict,
  },
});

const addLinesRoute = createRoute({
  method: "post",
  operationId: "addStockDocumentLines",
  path: "/{workspaceId}/documents/{documentId}/lines",
  tags: TAGS,
  summary: "Add lines to a draft",
  description:
    "Needs stock:move, or stock:adjust for an adjustment. A line without a location gets the item's usual one.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: documentParam, body: jsonBody(addLinesBody) },
  responses: {
    200: jsonResponse("The document", documentSchema),
    400: errorResponse("An invalid item, location, unit or quantity"),
    ...refused,
    ...conflict,
  },
});

const updateLineRoute = createRoute({
  method: "patch",
  operationId: "updateStockDocumentLine",
  path: "/{workspaceId}/documents/{documentId}/lines/{lineId}",
  tags: TAGS,
  summary: "Change a line of a draft",
  description: "Needs stock:move, or stock:adjust for an adjustment.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: lineParam, body: jsonBody(updateLineBody) },
  responses: {
    200: jsonResponse("The document", documentSchema),
    400: errorResponse("An invalid item, location, unit or quantity"),
    ...refused,
    ...conflict,
  },
});

const deleteLineRoute = createRoute({
  method: "delete",
  operationId: "deleteStockDocumentLine",
  path: "/{workspaceId}/documents/{documentId}/lines/{lineId}",
  tags: TAGS,
  summary: "Remove a line from a draft",
  description: "Needs stock:move, or stock:adjust for an adjustment.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: lineParam },
  responses: {
    200: jsonResponse("The document", documentSchema),
    ...refused,
    ...conflict,
  },
});

// --- Posting --------------------------------------------------------------

const posted = {
  200: jsonResponse("The document", documentSchema),
  400: errorResponse("An invalid quantity, location or date"),
  ...refused,
  ...preflightResponses,
};

const postRoute = createRoute({
  method: "post",
  operationId: "postStockDocument",
  path: "/{workspaceId}/documents/{documentId}/post",
  tags: TAGS,
  summary: "Post a stock document",
  description:
    "Moves the stock. A transfer to another site leaves the first one and is in transit until it is received; a started transfer inside a site moves the lines that are left. A 409 with code STATUS_CONFLICT means somebody else posted it. Needs stock:move, or stock:adjust for an adjustment.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: documentParam, body: jsonBody(postDocumentBody) },
  responses: posted,
});

const submitRoute = createRoute({
  method: "post",
  operationId: "submitStockAdjustment",
  path: "/{workspaceId}/documents/{documentId}/submit",
  tags: TAGS,
  summary: "Send an adjustment for approval",
  description:
    "Opens an approval task in the project the Inventory settings name. Once approved it posts by itself; if the stock changed so it can no longer post, it stays approved and the submitter is told. 422 with code approval_project_missing while none is set. Needs stock:adjust.",
  middleware: [...inWorkspace(ADJUST)] as const,
  request: { params: documentParam, body: jsonBody(submitDocumentBody) },
  responses: posted,
});

const withdrawRoute = createRoute({
  method: "post",
  operationId: "withdrawStockAdjustment",
  path: "/{workspaceId}/documents/{documentId}/withdraw",
  tags: TAGS,
  summary: "Take an adjustment back from approval",
  description:
    "Back to a draft that can be changed; it then needs approval again. Needs stock:adjust.",
  middleware: [...inWorkspace(ADJUST)] as const,
  request: { params: documentParam },
  responses: {
    200: jsonResponse("The document", documentSchema),
    ...refused,
    ...conflict,
  },
});

const voidRoute = createRoute({
  method: "post",
  operationId: "voidStockDocument",
  path: "/{workspaceId}/documents/{documentId}/void",
  tags: TAGS,
  summary: "Void a stock document",
  description:
    "Takes back everything it moved with opposite movements dated today. Refused (422) when the stock is no longer where the document put it. Needs stock:adjust. While Inventory is off it still works on the receipt of a purchase order as long as Purchasing is on, and on what a work order made or used as long as Production is on.",
  middleware: [...takingBack()] as const,
  request: { params: documentParam, body: jsonBody(voidDocumentBody) },
  responses: posted,
});

const correctRoute = createRoute({
  method: "post",
  operationId: "correctStockDocumentLine",
  path: "/{workspaceId}/documents/{documentId}/lines/{lineId}/correct",
  tags: TAGS,
  summary: "Correct a posted line",
  description:
    "Sets the quantity the line should have had, zero to take it back. Its movements are reversed and written again. Lines of an order only go down. Needs stock:adjust. Works on the receipt of a purchase order while Inventory is off too, as long as Purchasing is on.",
  middleware: [...takingBack()] as const,
  request: { params: lineParam, body: jsonBody(correctLineBody) },
  responses: posted,
});

// --- Transfers ------------------------------------------------------------

const pickRoute = createRoute({
  method: "post",
  operationId: "pickStockTransferLine",
  path: "/{workspaceId}/documents/{documentId}/lines/{lineId}/pick",
  tags: TAGS,
  summary: "Move one line of a transfer",
  description:
    "Transfers inside a site, line by line. Less than the line asks for leaves the rest as its own line. Needs stock:move.",
  middleware: [...inWorkspace(MOVE)] as const,
  request: { params: lineParam, body: jsonBody(pickLineBody) },
  responses: posted,
});

const undoRoute = createRoute({
  method: "post",
  operationId: "undoStockTransferLine",
  path: "/{workspaceId}/documents/{documentId}/lines/{lineId}/undo",
  tags: TAGS,
  summary: "Take one line of a transfer back",
  description:
    "Inside a site the stock returns to where it came from. Between sites, what arrived is in transit again. Needs stock:move.",
  middleware: [...inWorkspace(MOVE)] as const,
  request: { params: lineParam },
  responses: posted,
});

const finishRoute = createRoute({
  method: "post",
  operationId: "finishStockTransfer",
  path: "/{workspaceId}/documents/{documentId}/finish",
  tags: TAGS,
  summary: "Finish a transfer as it is",
  description:
    "Ends a started transfer inside a site; lines that were not moved are dropped. Needs stock:move.",
  middleware: [...inWorkspace(MOVE)] as const,
  request: { params: documentParam },
  responses: {
    200: jsonResponse("The document", documentSchema),
    400: errorResponse("Not a transfer inside a site"),
    ...refused,
    ...conflict,
  },
});

const receiveRoute = createRoute({
  method: "post",
  operationId: "receiveStockTransfer",
  path: "/{workspaceId}/documents/{documentId}/receive",
  tags: TAGS,
  summary: "Receive a transfer from another site",
  description:
    "All that is in transit, or the lines given; the rest stays in transit. Never more than was sent. Needs stock:move.",
  middleware: [...inWorkspace(MOVE)] as const,
  request: { params: documentParam, body: jsonBody(receiveTransferBody) },
  responses: posted,
});

const closeRoute = createRoute({
  method: "post",
  operationId: "closeStockTransfer",
  path: "/{workspaceId}/documents/{documentId}/close-transit",
  tags: TAGS,
  summary: "Close a transfer that will not arrive in full",
  description:
    "returned: what is in transit goes back to the first site. lost: it is written off as scrap, with a reason or a note. Needs stock:move, and stock:adjust for lost.",
  middleware: [...inWorkspace(MOVE)] as const,
  request: { params: documentParam, body: jsonBody(closeTransitBody) },
  responses: posted,
});

// --- Inspection and put-away ----------------------------------------------

const inspectRoute = createRoute({
  method: "post",
  operationId: "inspectReceiptLine",
  path: "/{workspaceId}/documents/{documentId}/lines/{lineId}/inspection",
  tags: TAGS,
  summary: "Enter an inspection result",
  description:
    "Whether a waiting receipt line passed. Refused (409) when the item has a checklist and the Quality app is on: then the inspection decides. Needs stock:move.",
  middleware: [...inWorkspace(MOVE)] as const,
  request: { params: lineParam, body: jsonBody(inspectLineBody) },
  responses: {
    200: jsonResponse("The document", documentSchema),
    ...refused,
    ...conflict,
  },
});

const startInspectionRoute = createRoute({
  method: "post",
  operationId: "startReceiptInspection",
  path: "/{workspaceId}/documents/{documentId}/lines/{lineId}/inspection-run",
  tags: TAGS,
  summary: "Start the inspection of a receipt line",
  description:
    "Opens a task with the item's checklist in the checklist's project. Completing it passes or fails the line. Needs stock:move and task:create there, and the Quality app.",
  middleware: [...inWorkspace(MOVE)] as const,
  request: { params: lineParam },
  responses: {
    200: jsonResponse("The document", documentSchema),
    ...refused,
    ...conflict,
  },
});

const lineIssueRoute = createRoute({
  method: "post",
  operationId: "openReceiptLineIssue",
  path: "/{workspaceId}/documents/{documentId}/lines/{lineId}/issue",
  tags: TAGS,
  summary: "Open an NCR for a failed line",
  description:
    "One NCR per line; the existing one is returned. Needs stock:move, quality_issue:create and task:create in the project, and the Quality app.",
  middleware: [
    ...inWorkspace({ stock: ["read", "move"], quality_issue: ["create"] }),
  ] as const,
  request: { params: lineParam, body: jsonBody(lineIssueBody) },
  responses: {
    200: jsonResponse("The NCR", lineIssueSchema),
    400: errorResponse("No project given"),
    ...refused,
    ...conflict,
  },
});

const putAwayRoute = createRoute({
  method: "post",
  operationId: "putAwayReceipt",
  path: "/{workspaceId}/documents/{documentId}/put-away",
  tags: TAGS,
  summary: "Put passed stock away",
  description:
    "Moves passed lines out of the inspection location with one posted transfer, at most what is left of each. Needs stock:move.",
  middleware: [...inWorkspace(MOVE)] as const,
  request: { params: documentParam, body: jsonBody(putAwayBody) },
  responses: posted,
});

// --- One-step postings ----------------------------------------------------

const moveRoute = createRoute({
  method: "post",
  operationId: "moveStock",
  path: "/{workspaceId}/moves",
  tags: TAGS,
  summary: "Move stock now",
  description:
    "Moves one item from one location to another in the same site, in one step: creates and posts a transfer. Needs stock:move. Without stock:read a refusal never says how much is there.",
  // Without stock:read too: the floor Scan page, and it answers no stock.
  middleware: [...inWorkspace({ stock: ["move"] })] as const,
  request: { params: workspaceParam, body: jsonBody(quickMoveBody) },
  responses: {
    201: jsonResponse("The posted transfer", documentRefSchema),
    400: errorResponse("An invalid item, location, unit or quantity"),
    ...refused,
    ...preflightResponses,
  },
});

const adjustRoute = createRoute({
  method: "post",
  operationId: "adjustStock",
  path: "/{workspaceId}/adjustments",
  tags: TAGS,
  summary: "Adjust stock now",
  description:
    "Adds, removes or sets the quantity of one item in one place. Where an approval policy covers adjustments, it is sent for approval instead of posted. Needs stock:adjust.",
  middleware: [...inWorkspace(ADJUST)] as const,
  request: { params: workspaceParam, body: jsonBody(quickAdjustBody) },
  responses: {
    201: jsonResponse("The adjustment", quickAdjustmentSchema),
    400: errorResponse("An invalid item, location, unit or quantity"),
    ...refused,
    ...preflightResponses,
  },
});

// --- Settings -------------------------------------------------------------

const getSettingsRoute = createRoute({
  method: "get",
  operationId: "getInventorySettings",
  path: "/{workspaceId}/settings",
  tags: TAGS,
  summary: "Get the Inventory settings",
  description: "Needs stock:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The settings", settingsSchema),
    ...refused,
  },
});

const updateSettingsRoute = createRoute({
  method: "patch",
  operationId: "updateInventorySettings",
  path: "/{workspaceId}/settings",
  tags: TAGS,
  summary: "Change the Inventory settings",
  description:
    "Negative stock, the over-shipment tolerance and the project for approval tasks. Needs workspace:manage_settings.",
  middleware: [...inWorkspace(ADMIN)] as const,
  request: { params: workspaceParam, body: jsonBody(updateSettingsBody) },
  responses: {
    200: jsonResponse("The settings", settingsSchema),
    400: errorResponse("An invalid tolerance, or an archived project"),
    ...refused,
  },
});

const listSitesRoute = createRoute({
  method: "get",
  operationId: "listInventorySiteSettings",
  path: "/{workspaceId}/site-settings",
  tags: TAGS,
  summary: "List the stock settings of each site",
  description: "Needs stock:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The sites", siteSettingsSchema),
    ...refused,
  },
});

const updateSiteRoute = createRoute({
  method: "patch",
  operationId: "updateInventorySiteSettings",
  path: "/{workspaceId}/site-settings/{siteId}",
  tags: TAGS,
  summary: "Change the stock settings of a site",
  description:
    "Negative stock, the receiving location and the inspection location, which must not count as available. Needs workspace:manage_settings.",
  middleware: [...inWorkspace(ADMIN)] as const,
  request: { params: siteParam, body: jsonBody(updateSiteSettingsBody) },
  responses: {
    200: jsonResponse("The sites", siteSettingsSchema),
    400: errorResponse("A location that can't be used here"),
    ...refused,
  },
});

const listReasonsRoute = createRoute({
  method: "get",
  operationId: "listStockReasons",
  path: "/{workspaceId}/reasons",
  tags: TAGS,
  summary: "List the reasons of adjustments",
  description: "Needs stock:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The reasons", reasonListSchema),
    ...refused,
  },
});

const createReasonRoute = createRoute({
  method: "post",
  operationId: "createStockReason",
  path: "/{workspaceId}/reasons",
  tags: TAGS,
  summary: "Add a reason",
  description:
    "Stock taken away for a scrap reason is recorded as scrap. Needs workspace:manage_settings.",
  middleware: [...inWorkspace(ADMIN)] as const,
  request: { params: workspaceParam, body: jsonBody(createReasonBody) },
  responses: {
    200: jsonResponse("The reasons", reasonListSchema),
    ...refused,
    409: errorResponse("The name is taken"),
  },
});

const updateReasonRoute = createRoute({
  method: "patch",
  operationId: "updateStockReason",
  path: "/{workspaceId}/reasons/{reasonId}",
  tags: TAGS,
  summary: "Change a reason",
  description: "Needs workspace:manage_settings.",
  middleware: [...inWorkspace(ADMIN)] as const,
  request: { params: reasonParam, body: jsonBody(updateReasonBody) },
  responses: {
    200: jsonResponse("The reasons", reasonListSchema),
    ...refused,
    409: errorResponse("The name is taken"),
  },
});

const deleteReasonRoute = createRoute({
  method: "delete",
  operationId: "deleteStockReason",
  path: "/{workspaceId}/reasons/{reasonId}",
  tags: TAGS,
  summary: "Delete a reason nobody used",
  description:
    "A reason in use is turned off instead (409). Needs workspace:manage_settings.",
  middleware: [...inWorkspace(ADMIN)] as const,
  request: { params: reasonParam },
  responses: {
    200: jsonResponse("The reasons", reasonListSchema),
    ...refused,
    409: errorResponse("The reason is in use"),
  },
});

const listRulesRoute = createRoute({
  method: "get",
  operationId: "listStorageRules",
  path: "/{workspaceId}/storage-rules",
  tags: TAGS,
  summary: "List the storage rules",
  description:
    "Which items may only be put in locations of certain types. Needs stock:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The rules", ruleListSchema),
    ...refused,
  },
});

const createRuleRoute = createRoute({
  method: "post",
  operationId: "createStorageRule",
  path: "/{workspaceId}/storage-rules",
  tags: TAGS,
  summary: "Add a storage rule",
  description:
    "For one item or one category. Checked whenever stock is put somewhere. Needs workspace:manage_settings.",
  middleware: [...inWorkspace(ADMIN)] as const,
  request: { params: workspaceParam, body: jsonBody(createRuleBody) },
  responses: {
    200: jsonResponse("The rules", ruleListSchema),
    400: errorResponse("Neither or both of an item and a category"),
    ...refused,
  },
});

const updateRuleRoute = createRoute({
  method: "patch",
  operationId: "updateStorageRule",
  path: "/{workspaceId}/storage-rules/{ruleId}",
  tags: TAGS,
  summary: "Change a storage rule",
  description: "Needs workspace:manage_settings.",
  middleware: [...inWorkspace(ADMIN)] as const,
  request: { params: ruleParam, body: jsonBody(updateRuleBody) },
  responses: {
    200: jsonResponse("The rules", ruleListSchema),
    400: errorResponse("Neither or both of an item and a category"),
    ...refused,
  },
});

const deleteRuleRoute = createRoute({
  method: "delete",
  operationId: "deleteStorageRule",
  path: "/{workspaceId}/storage-rules/{ruleId}",
  tags: TAGS,
  summary: "Delete a storage rule",
  description: "Needs workspace:manage_settings.",
  middleware: [...inWorkspace(ADMIN)] as const,
  request: { params: ruleParam },
  responses: {
    200: jsonResponse("The rules", ruleListSchema),
    ...refused,
  },
});

async function settingsView(workspaceId: string) {
  const [settings, needed] = await Promise.all([
    loadStockSettings(db, workspaceId),
    adjustmentsNeedApproval(workspaceId),
  ]);
  return { ...settings, adjustmentsNeedApproval: needed };
}

const inventoryDocument = apiRouter<Variables>()
  .openapi(listRoute, async (c) =>
    c.json(
      await listDocuments(
        c.req.valid("param").workspaceId,
        c.req.valid("query"),
      ),
      200,
    ),
  )
  .openapi(createDocumentRoute, async (c) => {
    const body = c.req.valid("json");
    if (!mayWrite(body.kind, await rightsOf(c))) {
      throw new HTTPException(403, { message: "Insufficient permissions" });
    }
    if (body.taskId) {
      await assertDocumentProject(
        c,
        {
          workspaceId: callerOf(c).workspaceId,
          taskId: body.taskId,
          sourceType: null,
          sourceId: null,
        },
        [body.kind === "adjustment" ? "adjust" : "move"],
        TASK_NOT_FOUND,
      );
    }
    const { documentId } = await createDraft({
      ...body,
      ...callerOf(c),
      hiddenProjectIds: await requestHiddenProjectIds(c),
    });
    return c.json(await view(c, documentId), 201);
  })
  .openapi(getRoute, async (c) =>
    c.json(await view(c, c.req.valid("param").documentId), 200),
  )
  .openapi(updateRoute, async (c) => {
    const { documentId } = c.req.valid("param");
    await assertMayWrite(c, documentId);
    await updateDraft({
      ...callerOf(c),
      documentId,
      fields: c.req.valid("json"),
    });
    return c.json(await view(c, documentId), 200);
  })
  .openapi(deleteRoute, async (c) => {
    const { documentId } = c.req.valid("param");
    await assertMayWrite(c, documentId);
    return c.json(ref(await deleteDraft({ ...callerOf(c), documentId })), 200);
  })
  .openapi(addLinesRoute, async (c) => {
    const { documentId } = c.req.valid("param");
    await assertMayWrite(c, documentId);
    await addLines({ ...callerOf(c), documentId, ...c.req.valid("json") });
    return c.json(await view(c, documentId), 200);
  })
  .openapi(updateLineRoute, async (c) => {
    const { documentId, lineId } = c.req.valid("param");
    await assertMayWrite(c, documentId);
    await updateLine({
      ...callerOf(c),
      documentId,
      lineId,
      patch: c.req.valid("json"),
    });
    return c.json(await view(c, documentId), 200);
  })
  .openapi(deleteLineRoute, async (c) => {
    const { documentId, lineId } = c.req.valid("param");
    await assertMayWrite(c, documentId);
    await deleteLine({ ...callerOf(c), documentId, lineId });
    return c.json(await view(c, documentId), 200);
  })
  .openapi(postRoute, async (c) => {
    const { documentId } = c.req.valid("param");
    await assertMayWrite(c, documentId);
    await postDocument({ ...c.req.valid("json"), ...callerOf(c), documentId });
    return c.json(await view(c, documentId), 200);
  })
  .openapi(submitRoute, async (c) => {
    const { documentId } = c.req.valid("param");
    await assertMayInProject(c, documentId, "adjust");
    await submitDocument({
      ...c.req.valid("json"),
      ...callerOf(c),
      documentId,
    });
    return c.json(await view(c, documentId), 200);
  })
  .openapi(withdrawRoute, async (c) => {
    const { documentId } = c.req.valid("param");
    await assertMayInProject(c, documentId, "adjust");
    await withdrawDocument({ ...callerOf(c), documentId });
    return c.json(await view(c, documentId), 200);
  })
  .openapi(voidRoute, async (c) => {
    const { documentId } = c.req.valid("param");
    await assertMayInProject(c, documentId, "adjust");
    await voidDocument({ ...c.req.valid("json"), ...callerOf(c), documentId });
    return c.json(await view(c, documentId), 200);
  })
  .openapi(correctRoute, async (c) => {
    const { documentId, lineId } = c.req.valid("param");
    await assertMayInProject(c, documentId, "adjust");
    await correctLine({
      ...c.req.valid("json"),
      ...callerOf(c),
      documentId,
      lineId,
    });
    return c.json(await view(c, documentId), 200);
  })
  .openapi(pickRoute, async (c) => {
    const { documentId, lineId } = c.req.valid("param");
    await assertMayInProject(c, documentId, "move");
    await pickLine({
      ...c.req.valid("json"),
      ...callerOf(c),
      documentId,
      lineId,
    });
    return c.json(await view(c, documentId), 200);
  })
  .openapi(undoRoute, async (c) => {
    const { documentId, lineId } = c.req.valid("param");
    await assertMayInProject(c, documentId, "move");
    await undoLine({ ...callerOf(c), documentId, lineId });
    return c.json(await view(c, documentId), 200);
  })
  .openapi(finishRoute, async (c) => {
    const { documentId } = c.req.valid("param");
    await assertMayInProject(c, documentId, "move");
    await finishTransfer({ ...callerOf(c), documentId });
    return c.json(await view(c, documentId), 200);
  })
  .openapi(receiveRoute, async (c) => {
    const { documentId } = c.req.valid("param");
    await assertMayInProject(c, documentId, "move");
    await receiveTransfer({
      ...c.req.valid("json"),
      ...callerOf(c),
      documentId,
    });
    return c.json(await view(c, documentId), 200);
  })
  .openapi(closeRoute, async (c) => {
    const { documentId } = c.req.valid("param");
    const body = c.req.valid("json");
    // Writing stock off changes the books without goods moving.
    if (body.outcome === "lost" && !(await rightsOf(c)).adjust) {
      throw new HTTPException(403, { message: "Insufficient permissions" });
    }
    await assertMayInProject(
      c,
      documentId,
      "move",
      ...(body.outcome === "lost" ? (["adjust"] as const) : []),
    );
    await closeTransit({ ...body, ...callerOf(c), documentId });
    return c.json(await view(c, documentId), 200);
  })
  .openapi(inspectRoute, async (c) => {
    const { documentId, lineId } = c.req.valid("param");
    await assertMayInProject(c, documentId, "move");
    await decideInspection({
      ...c.req.valid("json"),
      ...callerOf(c),
      documentId,
      lineId,
    });
    return c.json(await view(c, documentId), 200);
  })
  .openapi(startInspectionRoute, async (c) => {
    const { documentId, lineId } = c.req.valid("param");
    const caller = callerOf(c);
    await assertMayInProject(c, documentId, "move");
    await startInspection({
      ...caller,
      documentId,
      lineId,
      probe: taskCreateProbe(c),
      // Only the run's id is used: it has no answers, photos or asset yet,
      // so nothing here depends on what else the caller may do.
      caller: {
        userId: caller.userId,
        canManage: false,
        canWrite: false,
        canReadAssets: false,
        canUpdateAssets: false,
        apiBaseUrl: "",
      },
    });
    return c.json(await view(c, documentId), 200);
  })
  .openapi(lineIssueRoute, async (c) => {
    const { documentId, lineId } = c.req.valid("param");
    await assertMayInProject(c, documentId, "move");
    return c.json(
      await openLineIssue({
        ...c.req.valid("json"),
        ...callerOf(c),
        documentId,
        lineId,
        hiddenProjectIds: await requestHiddenProjectIds(c),
        probe: taskCreateProbe(c),
      }),
      200,
    );
  })
  .openapi(putAwayRoute, async (c) => {
    const { documentId } = c.req.valid("param");
    await assertMayInProject(c, documentId, "move");
    await putAway({ ...c.req.valid("json"), ...callerOf(c), documentId });
    return c.json(await view(c, documentId), 200);
  })
  .openapi(moveRoute, async (c) => {
    const move = { ...c.req.valid("json"), ...callerOf(c) };
    try {
      return c.json(ref(await quickMove(move)), 201);
    } catch (error) {
      throw await refusedMove(
        move.workspaceId,
        await stockViewer(c),
        move,
        error,
      );
    }
  })
  .openapi(adjustRoute, async (c) => {
    const result = await quickAdjust({
      ...c.req.valid("json"),
      ...callerOf(c),
    });
    return c.json({ ...ref(result), status: result.status }, 201);
  })
  .openapi(getSettingsRoute, async (c) =>
    c.json(await settingsView(c.req.valid("param").workspaceId), 200),
  )
  .openapi(updateSettingsRoute, async (c) => {
    const caller = callerOf(c);
    await updateSettings(caller, c.req.valid("json"));
    return c.json(await settingsView(caller.workspaceId), 200);
  })
  .openapi(listSitesRoute, async (c) =>
    c.json(await listSiteSettings(c.req.valid("param").workspaceId), 200),
  )
  .openapi(updateSiteRoute, async (c) =>
    c.json(
      await updateSiteSettings(
        callerOf(c),
        c.req.valid("param").siteId,
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(listReasonsRoute, async (c) =>
    c.json(await listReasons(c.req.valid("param").workspaceId), 200),
  )
  .openapi(createReasonRoute, async (c) =>
    c.json(await createReason(callerOf(c), c.req.valid("json")), 200),
  )
  .openapi(updateReasonRoute, async (c) =>
    c.json(
      await updateReason(
        callerOf(c),
        c.req.valid("param").reasonId,
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(deleteReasonRoute, async (c) =>
    c.json(await deleteReason(callerOf(c), c.req.valid("param").reasonId), 200),
  )
  .openapi(listRulesRoute, async (c) =>
    c.json(await listStorageRules(c.req.valid("param").workspaceId), 200),
  )
  .openapi(createRuleRoute, async (c) =>
    c.json(await createStorageRule(callerOf(c), c.req.valid("json")), 200),
  )
  .openapi(updateRuleRoute, async (c) =>
    c.json(
      await updateStorageRule(
        callerOf(c),
        c.req.valid("param").ruleId,
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(deleteRuleRoute, async (c) =>
    c.json(
      await deleteStorageRule(callerOf(c), c.req.valid("param").ruleId),
      200,
    ),
  )
  .route("/", pickingRoutes);

export default inventoryDocument;
