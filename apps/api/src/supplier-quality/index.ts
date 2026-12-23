import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { supplierTable } from "../database/schema";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { issueAccess } from "../quality/access";
import { requireQualityApp } from "../quality/platform";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { requireWorkspaceApp } from "../workspace-app/gate";
import { scarAccess } from "./access";
import {
  deletedSchema,
  okSchema,
  scarListSchema,
  scarSchema,
  scorecardSchema,
  supplierTrendSchema,
} from "./response";
import {
  closeScar,
  createScar,
  decideScar,
  deleteScar,
  listScars,
  scarDetail,
  sendScar,
  setIssueSupplier,
  updateScar,
} from "./scars";
import {
  createScarBody,
  decideScarBody,
  issueParam,
  issueSupplierBody,
  listScarsQuery,
  scarParam,
  scorecardQuery,
  supplierParam,
  supplierTrendQuery,
  updateScarBody,
  workspaceIdParam,
} from "./schema";
import { supplierScorecard, supplierTrend } from "./scorecard";
import "./records";
import "./share";
import "./subscribers";

// Quality II: supplier quality. An NCR's supplier, the
// corrective action requests (SCARs) sent to that supplier, and the
// supplier scorecard. Mounted on the Quality router (paths under
// /api/quality). Every route needs both the Quality and the Purchasing app,
// and supplier:read besides the Quality right: a SCAR names a supplier. The
// supplier answers through /public-supplier/scar (public.ts).

const TAGS = ["Quality"];
const APPS_OFF = "the Quality or Purchasing app is off (code APP_DISABLED)";

type Variables = BaseVariables & {
  workspaceId: string;
  projectId?: string;
};

const json = <T>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

type Permissions = Parameters<typeof requireWorkspacePermission>[0];
const gates = [requireQualityApp(), requireWorkspaceApp("purchasing")] as const;
const inWorkspace = (permissions: Permissions) =>
  [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(permissions),
    ...gates,
  ] as const;
const onIssue = (permissions: Permissions) =>
  [issueAccess(), requireWorkspacePermission(permissions), ...gates] as const;
const onScar = (permissions: Permissions) =>
  [scarAccess(), requireWorkspacePermission(permissions), ...gates] as const;

const READ = { quality_issue: ["read"], supplier: ["read"] };
const UPDATE = { quality_issue: ["update"], supplier: ["read"] };
const CLOSE = { quality_issue: ["close"], supplier: ["read"] };

const setSupplierRoute = createRoute({
  method: "put",
  operationId: "setQualityIssueSupplier",
  path: "/issue/{issueId}/supplier",
  tags: TAGS,
  summary: "Set an NCR's supplier",
  description:
    "Names the supplier the problem came from (an internal NCR becomes a supplier NCR), or clears it with null. Refused while the NCR is closed or has an open SCAR for its supplier. Needs quality_issue:update and supplier:read.",
  middleware: [...onIssue(UPDATE)] as const,
  request: { params: issueParam, body: json(issueSupplierBody) },
  responses: {
    200: jsonResponse("Saved", okSchema),
    400: errorResponse("Unknown supplier"),
    403: errorResponse(`Missing a permission, or ${APPS_OFF}`),
    404: errorResponse("NCR not found"),
    409: errorResponse("Closed, or an open SCAR"),
  },
});

const listScarsRoute = createRoute({
  method: "get",
  operationId: "listScars",
  path: "/workspace/{workspaceId}/scars",
  tags: TAGS,
  summary: "List SCARs",
  description:
    "Corrective action requests, newest first, 100 a page. Leaves out those of NCRs in projects you can't see. Needs quality_issue:read and supplier:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: workspaceIdParam, query: listScarsQuery },
  responses: {
    200: jsonResponse("The SCARs", scarListSchema),
    403: errorResponse(`Missing a permission, or ${APPS_OFF}`),
  },
});

const createScarRoute = createRoute({
  method: "post",
  operationId: "createScar",
  path: "/issue/{issueId}/scars",
  tags: TAGS,
  summary: "Request corrective action from the NCR's supplier",
  description:
    "Opens a draft SCAR for the NCR's supplier. One open SCAR per NCR and supplier. Share it with the supplier through a share link of kind scar, which sends it. Needs quality_issue:update and supplier:read.",
  middleware: [...onIssue(UPDATE)] as const,
  request: { params: issueParam, body: json(createScarBody) },
  responses: {
    200: jsonResponse("The SCAR", scarSchema),
    400: errorResponse("An invalid field"),
    403: errorResponse(`Missing a permission, or ${APPS_OFF}`),
    404: errorResponse("NCR not found"),
    409: errorResponse("The NCR is closed, or has an open SCAR"),
    422: errorResponse("The NCR names no supplier"),
  },
});

const getScarRoute = createRoute({
  method: "get",
  operationId: "getScar",
  path: "/scar/{scarId}",
  tags: TAGS,
  summary: "Get a SCAR",
  description:
    "The request, the supplier's answer and who decided. Needs quality_issue:read and supplier:read.",
  middleware: [...onScar(READ)] as const,
  request: { params: scarParam },
  responses: {
    200: jsonResponse("The SCAR", scarSchema),
    403: errorResponse(`Missing a permission, or ${APPS_OFF}`),
    404: errorResponse("SCAR not found"),
  },
});

const updateScarRoute = createRoute({
  method: "patch",
  operationId: "updateScar",
  path: "/scar/{scarId}",
  tags: TAGS,
  summary: "Edit a SCAR",
  description:
    "Changes the sections asked, the request or the due date: while a draft, or while it is with the supplier. Needs quality_issue:update and supplier:read.",
  middleware: [...onScar(UPDATE)] as const,
  request: { params: scarParam, body: json(updateScarBody) },
  responses: {
    200: jsonResponse("The SCAR", scarSchema),
    400: errorResponse("An invalid field"),
    403: errorResponse(`Missing a permission, or ${APPS_OFF}`),
    404: errorResponse("SCAR not found"),
    409: errorResponse("Answered, decided or closed"),
  },
});

const sendScarRoute = createRoute({
  method: "post",
  operationId: "sendScar",
  path: "/scar/{scarId}/send",
  tags: TAGS,
  summary: "Mark a SCAR sent",
  description:
    "For a SCAR sent outside Margaya (by mail). Making a supplier link sends a draft by itself. Needs quality_issue:update and supplier:read.",
  middleware: [...onScar(UPDATE)] as const,
  request: { params: scarParam },
  responses: {
    200: jsonResponse("The SCAR", scarSchema),
    403: errorResponse(`Missing a permission, or ${APPS_OFF}`),
    404: errorResponse("SCAR not found"),
    409: errorResponse("Sent already"),
  },
});

const decideScarRoute = createRoute({
  method: "post",
  operationId: "decideScar",
  path: "/scar/{scarId}/decide",
  tags: TAGS,
  summary: "Accept or send back a supplier's answer",
  description:
    "accept closes the loop with the supplier; reject sends it back with a note they read, and they may answer again through their link. Only an answered SCAR. Needs quality_issue:close and supplier:read.",
  middleware: [...onScar(CLOSE)] as const,
  request: { params: scarParam, body: json(decideScarBody) },
  responses: {
    200: jsonResponse("The SCAR", scarSchema),
    400: errorResponse("A send-back without a note"),
    403: errorResponse(`Missing a permission, or ${APPS_OFF}`),
    404: errorResponse("SCAR not found"),
    409: errorResponse("Not answered, or decided already"),
  },
});

const closeScarRoute = createRoute({
  method: "post",
  operationId: "closeScar",
  path: "/scar/{scarId}/close",
  tags: TAGS,
  summary: "Close a SCAR",
  description:
    "Closes it after its answer was accepted, or withdraws it. Its links stop taking answers. Needs quality_issue:close and supplier:read.",
  middleware: [...onScar(CLOSE)] as const,
  request: { params: scarParam },
  responses: {
    200: jsonResponse("The SCAR", scarSchema),
    403: errorResponse(`Missing a permission, or ${APPS_OFF}`),
    404: errorResponse("SCAR not found"),
    409: errorResponse("A draft, or closed already"),
  },
});

const deleteScarRoute = createRoute({
  method: "delete",
  operationId: "deleteScar",
  path: "/scar/{scarId}",
  tags: TAGS,
  summary: "Delete a draft SCAR",
  description:
    "Only a draft, which the supplier never saw. Needs quality_issue:update and supplier:read.",
  middleware: [...onScar(UPDATE)] as const,
  request: { params: scarParam },
  responses: {
    200: jsonResponse("Deleted", deletedSchema),
    403: errorResponse(`Missing a permission, or ${APPS_OFF}`),
    404: errorResponse("SCAR not found"),
    409: errorResponse("Not a draft"),
  },
});

const scorecardRoute = createRoute({
  method: "get",
  operationId: "getSupplierScorecard",
  path: "/workspace/{workspaceId}/supplier-scorecard",
  tags: TAGS,
  summary: "Get the supplier scorecard",
  description:
    "Per supplier, for one month or quarter: reject rate from receipt inspections, on-time receipt lines, SCARs answered by their due date, NCR count, and a score (the average of the rates it has), best first. Counts only, no money. Needs quality_issue:read and supplier:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: workspaceIdParam, query: scorecardQuery },
  responses: {
    200: jsonResponse("The scorecard", scorecardSchema),
    403: errorResponse(`Missing a permission, or ${APPS_OFF}`),
  },
});

const supplierTrendRoute = createRoute({
  method: "get",
  operationId: "getSupplierScorecardTrend",
  path: "/workspace/{workspaceId}/suppliers/{supplierId}/scorecard",
  tags: TAGS,
  summary: "Get one supplier's scorecard over time",
  description:
    "The supplier's scorecard for its last six months or quarters, oldest first. Needs quality_issue:read and supplier:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: supplierParam, query: supplierTrendQuery },
  responses: {
    200: jsonResponse("The periods", supplierTrendSchema),
    403: errorResponse(`Missing a permission, or ${APPS_OFF}`),
    404: errorResponse("Supplier not found"),
  },
});

const supplierQuality = apiRouter<Variables>()
  .openapi(setSupplierRoute, async (c) => {
    await setIssueSupplier({
      workspaceId: c.get("workspaceId"),
      issueId: c.req.valid("param").issueId,
      supplierId: c.req.valid("json").supplierId,
      userId: c.get("userId"),
    });
    return c.json({ ok: true as const }, 200);
  })
  .openapi(listScarsRoute, async (c) =>
    c.json(
      await listScars({
        workspaceId: c.get("workspaceId"),
        hidden: await requestHiddenProjectIds(c),
        ...c.req.valid("query"),
      }),
      200,
    ),
  )
  .openapi(createScarRoute, async (c) =>
    c.json(
      await createScar({
        workspaceId: c.get("workspaceId"),
        issueId: c.req.valid("param").issueId,
        userId: c.get("userId"),
        hidden: await requestHiddenProjectIds(c),
        ...c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(getScarRoute, async (c) =>
    c.json(
      await scarDetail(
        c.req.valid("param").scarId,
        await requestHiddenProjectIds(c),
      ),
      200,
    ),
  )
  .openapi(updateScarRoute, async (c) =>
    c.json(
      await updateScar({
        scarId: c.req.valid("param").scarId,
        userId: c.get("userId"),
        hidden: await requestHiddenProjectIds(c),
        ...c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(sendScarRoute, async (c) =>
    c.json(
      await sendScar({
        scarId: c.req.valid("param").scarId,
        userId: c.get("userId"),
        hidden: await requestHiddenProjectIds(c),
      }),
      200,
    ),
  )
  .openapi(decideScarRoute, async (c) =>
    c.json(
      await decideScar({
        scarId: c.req.valid("param").scarId,
        userId: c.get("userId"),
        hidden: await requestHiddenProjectIds(c),
        ...c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(closeScarRoute, async (c) =>
    c.json(
      await closeScar({
        scarId: c.req.valid("param").scarId,
        userId: c.get("userId"),
        hidden: await requestHiddenProjectIds(c),
      }),
      200,
    ),
  )
  .openapi(deleteScarRoute, async (c) =>
    c.json(
      await deleteScar({
        scarId: c.req.valid("param").scarId,
        userId: c.get("userId"),
      }),
      200,
    ),
  )
  .openapi(scorecardRoute, async (c) => {
    const query = c.req.valid("query");
    return c.json(
      await supplierScorecard({
        workspaceId: c.get("workspaceId"),
        hidden: await requestHiddenProjectIds(c),
        period: query.period ?? "month",
        date: query.date,
      }),
      200,
    );
  })
  .openapi(supplierTrendRoute, async (c) => {
    const { workspaceId, supplierId } = c.req.valid("param");
    const [supplier] = await db
      .select({ id: supplierTable.id })
      .from(supplierTable)
      .where(
        and(
          eq(supplierTable.id, supplierId),
          eq(supplierTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!supplier) {
      throw new HTTPException(404, { message: "Supplier not found" });
    }
    return c.json(
      await supplierTrend({
        workspaceId,
        hidden: await requestHiddenProjectIds(c),
        supplierId,
        period: c.req.valid("query").period ?? "month",
      }),
      200,
    );
  });

export default supplierQuality;
