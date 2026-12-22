import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { assertRecordAccess } from "../app-record/access";
import { registerItemAccess } from "../asset-register/access";
import type { ItemRow } from "../asset-register/service";
import controlledDocuments from "../controlled-document";
import { taskCreateProbe } from "../inspection";
import inspectionLots from "../inspection-lot";
import inspectionPlans from "../inspection-plan";
import { assertItemsAppOn } from "../item/platform";
import { LOTS_APP_KEY } from "../lot/types";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import {
  isWorkspaceGuest,
  requestHiddenProjectIds,
} from "../project/visibility";
import risks from "../risk";
import { signingStep } from "../signature/service";
import supplierQuality from "../supplier-quality";
import { lockedTaskIds } from "../task-approval/guards";
import { preflightResponses } from "../utils/posting/preflight";
import {
  assertProjectPermission,
  probeProjectPermission,
} from "../utils/project-permission-probe";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { assertWorkspaceAppEnabled } from "../workspace-app/gate";
import { type IssueRow, issueAccess, issueTypeAccess } from "./access";
import qualityAnalysis from "./analysis-routes";
import calibrationRoutes from "./calibration-routes";
import { qualityDashboard } from "./dashboard";
import gaugeStudyRoutes from "./gauge-study-routes";
import gaugeTypeRoutes from "./gauge-type-routes";
import {
  gaugeDetail,
  listCalibrations,
  listGauges,
  recordCalibration,
  removeGauge,
  upsertGauge,
} from "./gauges";
import { failedItemsOf } from "./inspection-link";
import {
  askTemplateReviewers,
  createIssueTemplate,
  deleteIssueTemplate,
  listIssueTemplates,
  updateIssueTemplate,
  withTemplate,
} from "./issue-templates";
import {
  createIssueType,
  listIssueTypes,
  updateIssueType,
} from "./issue-types";
import {
  addAction,
  addLine,
  addLink,
  closeIssue,
  createIssue,
  createIssueFromInspection,
  deleteIssue,
  deleteLine,
  holdIssueLots,
  type IssueCaller,
  issueIdForTask,
  listWorkspaceActions,
  removeAction,
  removeLink,
  reopenIssue,
  setDisposition,
  setReworkDone,
  updateAction,
  updateIssue,
  updateLine,
} from "./issues";
import ncrRoutes from "./ncr-routes";
import { RECORD_TYPE, requireQualityApp } from "./platform";
import { issueDetail, listIssues } from "./queries";
import {
  actionListSchema,
  calibrationListSchema,
  createdIssueSchema,
  dashboardSchema,
  deletedSchema,
  gaugeDetailSchema,
  gaugeListSchema,
  issueForTaskSchema,
  issueListSchema,
  issueSchema,
  issueTemplateListSchema,
  issueTemplateSchema,
  issueTypeListSchema,
  issueTypeSchema,
  qualitySettingsSchema,
} from "./response";
import {
  actionParam,
  closeIssueBody,
  createActionBody,
  createFromInspectionBody,
  createIssueBody,
  createIssueTemplateBody,
  createIssueTypeBody,
  createLineBody,
  createLinkBody,
  dashboardQuery,
  dispositionBody,
  gaugeParam,
  issueIdParam,
  issueTemplateIdParam,
  issueTypeIdParam,
  lineParam,
  linkParam,
  listActionsQuery,
  listGaugesQuery,
  listIssuesQuery,
  recordCalibrationBody,
  reopenIssueBody,
  reworkDoneBody,
  taskIdParam,
  updateActionBody,
  updateIssueBody,
  updateIssueTemplateBody,
  updateIssueTypeBody,
  updateLineBody,
  updateSettingsBody,
  upsertGaugeBody,
  workspaceIdParam,
} from "./schema";
import { qualitySettings, updateQualitySettings } from "./settings";
import "./pdf";
import "./gauge-pdf";
import "./records";
import "./subscribers";

// The Quality app (tag "Quality"): nonconformance reports (NCRs) attached
// to tasks, their affected material and dispositions, typed links and CAPA
// actions, gauges with calibration records, and a dashboard. Every route
// runs the app gate after its permission check: while the app is off it
// answers 403 with code APP_DISABLED.

const TAGS = ["Quality"];
const APP_OFF = "the Quality app is off (code APP_DISABLED)";

type Variables = BaseVariables & {
  workspaceId: string;
  projectId?: string;
  projectIds?: string[];
  qualityIssue: IssueRow;
  registerItem: ItemRow;
};

function jsonBody<T>(schema: T) {
  return { required: true, content: { "application/json": { schema } } };
}

async function callerOf(c: Context): Promise<IssueCaller> {
  return {
    userId: c.get("userId"),
    hidden: await requestHiddenProjectIds(c),
    mayHoldLots: await hasWorkspacePermission(c, { lot: ["hold"] }),
  };
}

const inWorkspace = (
  permissions: Parameters<typeof requireWorkspacePermission>[0],
) =>
  [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(permissions),
    requireQualityApp(),
  ] as const;

const onIssue = (
  permissions: Parameters<typeof requireWorkspacePermission>[0],
) =>
  [
    issueAccess(),
    requireWorkspacePermission(permissions),
    requireQualityApp(),
  ] as const;

const onGauge = (
  permissions: Parameters<typeof requireWorkspacePermission>[0],
) =>
  [
    registerItemAccess("registerItemId"),
    requireWorkspacePermission(permissions),
    requireQualityApp(),
  ] as const;

// --- Settings ----------------------------------------------------------------

const getSettingsRoute = createRoute({
  method: "get",
  operationId: "getQualitySettings",
  path: "/workspace/{workspaceId}/settings",
  tags: TAGS,
  summary: "Get Quality settings",
  description:
    "The workspace's gauge gate, due-soon window, calibration project and close rule. Needs quality_issue:read.",
  middleware: [...inWorkspace({ quality_issue: ["read"] })] as const,
  request: { params: workspaceIdParam },
  responses: {
    200: jsonResponse("The settings", qualitySettingsSchema),
    403: errorResponse(
      `No workspace access, missing quality_issue:read, or ${APP_OFF}`,
    ),
  },
});

const updateSettingsRoute = createRoute({
  method: "patch",
  operationId: "updateQualitySettings",
  path: "/workspace/{workspaceId}/settings",
  tags: TAGS,
  summary: "Update Quality settings",
  description: "Saves the fields given. Needs workspace:manage_settings.",
  middleware: [...inWorkspace({ workspace: ["manage_settings"] })] as const,
  request: { params: workspaceIdParam, body: jsonBody(updateSettingsBody) },
  responses: {
    200: jsonResponse("The settings", qualitySettingsSchema),
    400: errorResponse("The calibration project is archived"),
    403: errorResponse(`Missing workspace:manage_settings, or ${APP_OFF}`),
    404: errorResponse("Calibration project not found"),
  },
});

// --- NCR types ---------------------------------------------------------------

const listTypesRoute = createRoute({
  method: "get",
  operationId: "listQualityIssueTypes",
  path: "/workspace/{workspaceId}/issue-types",
  tags: TAGS,
  summary: "List NCR types",
  description:
    "The workspace's NCR types by name, with how many NCRs use each. Archived ones only with includeArchived=true.",
  middleware: [...inWorkspace({ quality_issue: ["read"] })] as const,
  request: {
    params: workspaceIdParam,
    query: z.object({ includeArchived: z.enum(["true", "false"]).optional() }),
  },
  responses: {
    200: jsonResponse("The types", issueTypeListSchema),
    403: errorResponse(`Missing quality_issue:read, or ${APP_OFF}`),
  },
});

const createTypeRoute = createRoute({
  method: "post",
  operationId: "createQualityIssueType",
  path: "/workspace/{workspaceId}/issue-types",
  tags: TAGS,
  summary: "Create an NCR type",
  description:
    "Names are unique in the workspace, ignoring case. Needs workspace:manage_settings.",
  middleware: [...inWorkspace({ workspace: ["manage_settings"] })] as const,
  request: { params: workspaceIdParam, body: jsonBody(createIssueTypeBody) },
  responses: {
    200: jsonResponse("The type", issueTypeSchema),
    403: errorResponse(`Missing workspace:manage_settings, or ${APP_OFF}`),
    409: errorResponse("The name is taken"),
  },
});

const updateTypeRoute = createRoute({
  method: "patch",
  operationId: "updateQualityIssueType",
  path: "/issue-type/{typeId}",
  tags: TAGS,
  summary: "Rename, archive or restore an NCR type",
  description:
    "Types are never deleted: archived ones stay on their NCRs. Needs workspace:manage_settings.",
  middleware: [
    issueTypeAccess(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
    requireQualityApp(),
  ] as const,
  request: { params: issueTypeIdParam, body: jsonBody(updateIssueTypeBody) },
  responses: {
    200: jsonResponse("The type", issueTypeSchema),
    403: errorResponse(`Missing workspace:manage_settings, or ${APP_OFF}`),
    404: errorResponse("Type not found"),
    409: errorResponse("The name is taken"),
  },
});

// --- NCR templates -----------------------------------------------------------

const listTemplatesRoute = createRoute({
  method: "get",
  operationId: "listQualityIssueTemplates",
  path: "/workspace/{workspaceId}/issue-templates",
  tags: TAGS,
  summary: "List NCR templates",
  description:
    "Presets that fill a new NCR, by name. Needs quality_issue:read.",
  middleware: [...inWorkspace({ quality_issue: ["read"] })] as const,
  request: { params: workspaceIdParam },
  responses: {
    200: jsonResponse("The templates", issueTemplateListSchema),
    403: errorResponse(`Missing quality_issue:read, or ${APP_OFF}`),
  },
});

const createTemplateRoute = createRoute({
  method: "post",
  operationId: "createQualityIssueTemplate",
  path: "/workspace/{workspaceId}/issue-templates",
  tags: TAGS,
  summary: "Create an NCR template",
  description:
    "Names are unique in the workspace, ignoring case. Needs workspace:manage_settings.",
  middleware: [...inWorkspace({ workspace: ["manage_settings"] })] as const,
  request: {
    params: workspaceIdParam,
    body: jsonBody(createIssueTemplateBody),
  },
  responses: {
    200: jsonResponse("The template", issueTemplateSchema),
    400: errorResponse("An unknown or archived NCR type"),
    403: errorResponse(`Missing workspace:manage_settings, or ${APP_OFF}`),
    409: errorResponse("The name is taken"),
  },
});

const updateTemplateRoute = createRoute({
  method: "patch",
  operationId: "updateQualityIssueTemplate",
  path: "/workspace/{workspaceId}/issue-templates/{templateId}",
  tags: TAGS,
  summary: "Change an NCR template",
  description:
    "NCRs made from it keep their own values. Needs workspace:manage_settings.",
  middleware: [...inWorkspace({ workspace: ["manage_settings"] })] as const,
  request: {
    params: issueTemplateIdParam,
    body: jsonBody(updateIssueTemplateBody),
  },
  responses: {
    200: jsonResponse("The template", issueTemplateSchema),
    400: errorResponse("An unknown or archived NCR type"),
    403: errorResponse(`Missing workspace:manage_settings, or ${APP_OFF}`),
    404: errorResponse("Template not found"),
    409: errorResponse("The name is taken"),
  },
});

const deleteTemplateRoute = createRoute({
  method: "delete",
  operationId: "deleteQualityIssueTemplate",
  path: "/workspace/{workspaceId}/issue-templates/{templateId}",
  tags: TAGS,
  summary: "Delete an NCR template",
  description:
    "NCRs made from it keep their own values. Needs workspace:manage_settings.",
  middleware: [...inWorkspace({ workspace: ["manage_settings"] })] as const,
  request: { params: issueTemplateIdParam },
  responses: {
    200: jsonResponse("The deleted template's id", deletedSchema),
    403: errorResponse(`Missing workspace:manage_settings, or ${APP_OFF}`),
    404: errorResponse("Template not found"),
  },
});

// --- NCRs ----------------------------------------------------------------------

const listIssuesRoute = createRoute({
  method: "get",
  operationId: "listQualityIssues",
  path: "/workspace/{workspaceId}/issues",
  tags: TAGS,
  summary: "List NCRs",
  description:
    "The workspace's NCRs, newest first, over the projects the caller can see. Needs quality_issue:read.",
  middleware: [...inWorkspace({ quality_issue: ["read"] })] as const,
  request: { params: workspaceIdParam, query: listIssuesQuery },
  responses: {
    200: jsonResponse("A page of NCRs", issueListSchema),
    400: errorResponse("Invalid cursor"),
    403: errorResponse(`Missing quality_issue:read, or ${APP_OFF}`),
  },
});

const createIssueRoute = createRoute({
  method: "post",
  operationId: "createQualityIssue",
  path: "/workspace/{workspaceId}/issues",
  tags: TAGS,
  summary: "Open an NCR",
  description:
    "On an existing task (taskId; needs task:update in its project) or on a new task (projectId and title; needs task:create there). Takes the next number of the quality_issue sequence. With a templateId, the template's reviewers who can approve tasks in the project (never the caller) are asked to approve the NCR's task, unless an approval is already pending there. Needs quality_issue:create.",
  middleware: [...inWorkspace({ quality_issue: ["create"] })] as const,
  request: { params: workspaceIdParam, body: jsonBody(createIssueBody) },
  responses: {
    200: jsonResponse("The NCR", issueSchema),
    400: errorResponse(
      "Neither a task nor a project and title, or an unknown or archived type",
    ),
    403: errorResponse(
      `Missing quality_issue:create, task rights in the project, or ${APP_OFF}`,
    ),
    404: errorResponse("Task or project not found"),
    409: errorResponse("The task already has an NCR, or it is locked"),
  },
});

const createFromInspectionRoute = createRoute({
  method: "post",
  operationId: "createQualityIssueFromInspection",
  path: "/workspace/{workspaceId}/issues/from-inspection",
  tags: TAGS,
  summary: "Open an NCR from a failed inspection",
  description:
    "One NCR per inspection, with a line per failed item and links to the inspection and its asset. When the inspection already has its NCR, that one comes back with created false. Needs quality_issue:create and task:create in the NCR's project.",
  middleware: [...inWorkspace({ quality_issue: ["create"] })] as const,
  request: {
    params: workspaceIdParam,
    body: jsonBody(createFromInspectionBody),
  },
  responses: {
    200: jsonResponse("The NCR", createdIssueSchema),
    400: errorResponse("The inspection is not completed or has no failed item"),
    403: errorResponse(`Missing rights, or ${APP_OFF}`),
    404: errorResponse("Inspection or project not found"),
    409: errorResponse(
      "The inspection already has an NCR, in a project the caller can't see",
    ),
  },
});

const listActionsRoute = createRoute({
  method: "get",
  operationId: "listQualityActions",
  path: "/workspace/{workspaceId}/actions",
  tags: TAGS,
  summary: "List CAPA actions across NCRs",
  description:
    "Typed actions of every NCR the caller can see: open ones by default. Needs quality_issue:read.",
  middleware: [...inWorkspace({ quality_issue: ["read"] })] as const,
  request: { params: workspaceIdParam, query: listActionsQuery },
  responses: {
    200: jsonResponse("The actions", actionListSchema),
    403: errorResponse(`Missing quality_issue:read, or ${APP_OFF}`),
  },
});

const dashboardRoute = createRoute({
  method: "get",
  operationId: "getQualityDashboard",
  path: "/workspace/{workspaceId}/dashboard",
  tags: TAGS,
  summary: "Quality dashboard",
  description:
    "Open and closed NCRs, weekly trend, Pareto by type, severity, source and supplier, ageing, inspection fail rate and gauges by status. With from or to, the Pareto counts the NCRs opened in that period. Needs quality_issue:read; gauge counts need gauge:read and the supplier Pareto supplier:read.",
  middleware: [...inWorkspace({ quality_issue: ["read"] })] as const,
  request: { params: workspaceIdParam, query: dashboardQuery },
  responses: {
    200: jsonResponse("The figures", dashboardSchema),
    403: errorResponse(`Missing quality_issue:read, or ${APP_OFF}`),
  },
});

const taskIssueRoute = createRoute({
  method: "get",
  operationId: "getQualityIssueForTask",
  path: "/task/{taskId}/issue",
  tags: TAGS,
  summary: "Get a task's NCR",
  description:
    "The NCR attached to the task, or null. Needs quality_issue:read.",
  middleware: [
    workspaceAccess.fromTaskId("taskId"),
    requireWorkspacePermission({ quality_issue: ["read"] }),
    requireQualityApp(),
  ] as const,
  request: { params: taskIdParam },
  responses: {
    200: jsonResponse("The NCR or null", issueForTaskSchema),
    403: errorResponse(`Missing quality_issue:read, or ${APP_OFF}`),
    404: errorResponse("Task not found"),
  },
});

const getIssueRoute = createRoute({
  method: "get",
  operationId: "getQualityIssue",
  path: "/issue/{issueId}",
  tags: TAGS,
  summary: "Get an NCR",
  description:
    "With its affected material, links, typed actions and what closing it would meet. Needs quality_issue:read.",
  middleware: [...onIssue({ quality_issue: ["read"] })] as const,
  request: { params: issueIdParam },
  responses: {
    200: jsonResponse("The NCR", issueSchema),
    403: errorResponse(`Missing quality_issue:read, or ${APP_OFF}`),
    404: errorResponse("NCR not found"),
  },
});

const updateIssueRoute = createRoute({
  method: "patch",
  operationId: "updateQualityIssue",
  path: "/issue/{issueId}",
  tags: TAGS,
  summary: "Update an NCR",
  description:
    "Source, severity, type and quantity. Needs quality_issue:update.",
  middleware: [...onIssue({ quality_issue: ["update"] })] as const,
  request: { params: issueIdParam, body: jsonBody(updateIssueBody) },
  responses: {
    200: jsonResponse("The NCR", issueSchema),
    400: errorResponse("Unknown or archived type"),
    403: errorResponse(`Missing quality_issue:update, or ${APP_OFF}`),
    404: errorResponse("NCR not found"),
    409: errorResponse("The NCR is closed or its task is locked"),
  },
});

const deleteIssueRoute = createRoute({
  method: "delete",
  operationId: "deleteQualityIssue",
  path: "/issue/{issueId}",
  tags: TAGS,
  summary: "Delete an NCR",
  description:
    "Removes the NCR record and keeps its task, only while nothing was decided and it has no links or actions. Its number is not reused. Needs quality_issue:update.",
  middleware: [...onIssue({ quality_issue: ["update"] })] as const,
  request: { params: issueIdParam },
  responses: {
    200: jsonResponse("Deleted", deletedSchema),
    403: errorResponse(`Missing quality_issue:update, or ${APP_OFF}`),
    404: errorResponse("NCR not found"),
    409: errorResponse(
      "Decided material, links or actions remain, or it is closed",
    ),
  },
});

const closeIssueRoute = createRoute({
  method: "post",
  operationId: "closeQualityIssue",
  path: "/issue/{issueId}/close",
  tags: TAGS,
  summary: "Close an NCR",
  description:
    "Refuses while a line has no disposition (and, when the workspace asks for it, without a done verification action); open actions and missing material are warnings to acknowledge. Moves the task into the project's closed column, whose approval gate (MRB) and lock apply. Takes your electronic signature (meaning approved) when the workspace asks one for closing NCRs. A repeated close changes nothing. Needs quality_issue:close.",
  middleware: [...onIssue({ quality_issue: ["close"] })] as const,
  request: { params: issueIdParam, body: jsonBody(closeIssueBody) },
  responses: {
    200: jsonResponse("The NCR", issueSchema),
    400: errorResponse(
      "The signature: SIGNATURE_REQUIRED, SIGNATURE_MEANING or SIGNATURE_NO_PASSWORD",
    ),
    403: errorResponse(
      `Missing quality_issue:close, the signature was refused (SIGNATURE_SESSION_REQUIRED, SIGNATURE_INVALID), or ${APP_OFF}`,
    ),
    404: errorResponse("NCR not found"),
    // Warnings (open actions, no material) answer 409 with the shared
    // preflight body; blocks (undecided material, missing verification) 422.
    // A 409 without that body: the closed column needs an approval first, or
    // the project has no closed column.
    ...preflightResponses,
  },
});

const reopenIssueRoute = createRoute({
  method: "post",
  operationId: "reopenQualityIssue",
  path: "/issue/{issueId}/reopen",
  tags: TAGS,
  summary: "Reopen an NCR",
  description:
    "Moves the task back to an open column with a reason. Needs quality_issue:close, and locked_task:reopen when the task is locked.",
  middleware: [...onIssue({ quality_issue: ["close"] })] as const,
  request: { params: issueIdParam, body: jsonBody(reopenIssueBody) },
  responses: {
    200: jsonResponse("The NCR", issueSchema),
    400: errorResponse("Not an open column of the project"),
    403: errorResponse(
      `Missing quality_issue:close or locked_task:reopen, or ${APP_OFF}`,
    ),
    404: errorResponse("NCR not found"),
    409: errorResponse("The NCR is not closed"),
  },
});

const addLineRoute = createRoute({
  method: "post",
  operationId: "addQualityIssueLine",
  path: "/issue/{issueId}/lines",
  tags: TAGS,
  summary: "Add affected material",
  description:
    "A line starts pending (no disposition). Needs quality_issue:update.",
  middleware: [...onIssue({ quality_issue: ["update"] })] as const,
  request: { params: issueIdParam, body: jsonBody(createLineBody) },
  responses: {
    200: jsonResponse("The NCR", issueSchema),
    403: errorResponse(`Missing quality_issue:update, or ${APP_OFF}`),
    404: errorResponse("NCR not found"),
    409: errorResponse("The NCR is closed or its task is locked"),
  },
});

const updateLineRoute = createRoute({
  method: "patch",
  operationId: "updateQualityIssueLine",
  path: "/issue/{issueId}/lines/{lineId}",
  tags: TAGS,
  summary: "Edit affected material",
  description:
    "A decided line keeps what it covers until its disposition goes back to pending; its note can change. Needs quality_issue:update.",
  middleware: [...onIssue({ quality_issue: ["update"] })] as const,
  request: { params: lineParam, body: jsonBody(updateLineBody) },
  responses: {
    200: jsonResponse("The NCR", issueSchema),
    403: errorResponse(`Missing quality_issue:update, or ${APP_OFF}`),
    404: errorResponse("NCR or line not found"),
    409: errorResponse("Decided, closed or locked"),
  },
});

const deleteLineRoute = createRoute({
  method: "delete",
  operationId: "deleteQualityIssueLine",
  path: "/issue/{issueId}/lines/{lineId}",
  tags: TAGS,
  summary: "Remove affected material",
  description: "Only a pending line. Needs quality_issue:update.",
  middleware: [...onIssue({ quality_issue: ["update"] })] as const,
  request: { params: lineParam },
  responses: {
    200: jsonResponse("The NCR", issueSchema),
    403: errorResponse(`Missing quality_issue:update, or ${APP_OFF}`),
    404: errorResponse("NCR or line not found"),
    409: errorResponse("Decided, closed or locked"),
  },
});

const dispositionRoute = createRoute({
  method: "put",
  operationId: "setQualityDisposition",
  path: "/issue/{issueId}/lines/{lineId}/disposition",
  tags: TAGS,
  summary: "Set a disposition",
  description:
    "The MRB decision for one line, recorded with who and when; pending takes it back. A recorded decision: no stock moves. A new decision takes your electronic signature (meaning approved) when the workspace asks one for MRB dispositions. Needs quality_issue:close.",
  middleware: [...onIssue({ quality_issue: ["close"] })] as const,
  request: { params: lineParam, body: jsonBody(dispositionBody) },
  responses: {
    200: jsonResponse("The NCR", issueSchema),
    400: errorResponse(
      "The signature: SIGNATURE_REQUIRED, SIGNATURE_MEANING or SIGNATURE_NO_PASSWORD",
    ),
    403: errorResponse(
      `Missing quality_issue:close, the signature was refused (SIGNATURE_SESSION_REQUIRED, SIGNATURE_INVALID), or ${APP_OFF}`,
    ),
    404: errorResponse("NCR or line not found"),
    409: errorResponse("The NCR is closed or its task is locked"),
  },
});

const reworkDoneRoute = createRoute({
  method: "put",
  operationId: "setQualityReworkDone",
  path: "/issue/{issueId}/lines/{lineId}/rework-done",
  tags: TAGS,
  summary: "Mark rework done",
  description:
    "For a line decided rework or repair: done releases the hold on its lot (another hold still holds it); false takes that back and holds the lot again. A new disposition clears it. Needs quality_issue:close.",
  middleware: [...onIssue({ quality_issue: ["close"] })] as const,
  request: { params: lineParam, body: jsonBody(reworkDoneBody) },
  responses: {
    200: jsonResponse("The NCR", issueSchema),
    403: errorResponse(`Missing quality_issue:close, or ${APP_OFF}`),
    404: errorResponse("NCR or line not found"),
    409: errorResponse(
      "The line is not rework or repair, the NCR is closed or its task is locked",
    ),
  },
});

const holdLotsRoute = createRoute({
  method: "post",
  operationId: "holdQualityIssueLots",
  path: "/issue/{issueId}/hold-lots",
  tags: TAGS,
  summary: "Hold the suggested lots",
  description:
    "Holds the lots the NCR's lines name while nothing is decided about them, where whoever named them could not hold lots (holdSuggested on the line). Holding twice holds once. Needs quality_issue:read and lot:hold.",
  middleware: [...onIssue({ quality_issue: ["read"], lot: ["hold"] })] as const,
  request: { params: issueIdParam },
  responses: {
    200: jsonResponse("The NCR", issueSchema),
    403: errorResponse(`Missing lot:hold, or ${APP_OFF}`),
    404: errorResponse("NCR not found"),
    409: errorResponse("The NCR is closed or its task is locked"),
  },
});

const addLinkRoute = createRoute({
  method: "post",
  operationId: "addQualityIssueLink",
  path: "/issue/{issueId}/links",
  tags: TAGS,
  summary: "Link an NCR",
  description:
    "To a project, an asset, an inspection, an app record (work order, operation, purchase or sales order, stock document, customer, supplier, return, item or lot; needs that record's read permission and its app on), or a text reference. Needs quality_issue:update.",
  middleware: [...onIssue({ quality_issue: ["update"] })] as const,
  request: { params: issueIdParam, body: jsonBody(createLinkBody) },
  responses: {
    200: jsonResponse("The NCR", issueSchema),
    403: errorResponse(`Missing quality_issue:update, or ${APP_OFF}`),
    404: errorResponse("NCR or target not found"),
    409: errorResponse("Already linked, closed or locked"),
  },
});

const removeLinkRoute = createRoute({
  method: "delete",
  operationId: "removeQualityIssueLink",
  path: "/issue/{issueId}/links/{linkId}",
  tags: TAGS,
  summary: "Unlink an NCR",
  description: "Needs quality_issue:update.",
  middleware: [...onIssue({ quality_issue: ["update"] })] as const,
  request: { params: linkParam },
  responses: {
    200: jsonResponse("The NCR", issueSchema),
    403: errorResponse(`Missing quality_issue:update, or ${APP_OFF}`),
    404: errorResponse("NCR or link not found"),
    409: errorResponse("Closed or locked"),
  },
});

const addActionRoute = createRoute({
  method: "post",
  operationId: "addQualityAction",
  path: "/issue/{issueId}/actions",
  tags: TAGS,
  summary: "Add a CAPA action",
  description:
    "Types a sub-task of the NCR's task, or opens a new sub-task (needs task:create). Containment status follows the containment actions. Needs quality_issue:update.",
  middleware: [...onIssue({ quality_issue: ["update"] })] as const,
  request: { params: issueIdParam, body: jsonBody(createActionBody) },
  responses: {
    200: jsonResponse("The NCR", issueSchema),
    400: errorResponse("Not a sub-task of the NCR's task, or no title"),
    403: errorResponse(`Missing rights, or ${APP_OFF}`),
    404: errorResponse("NCR not found"),
    409: errorResponse("Already an action, closed or locked"),
  },
});

const updateActionRoute = createRoute({
  method: "patch",
  operationId: "updateQualityAction",
  path: "/issue/{issueId}/actions/{taskId}",
  tags: TAGS,
  summary: "Change an action's kind",
  description: "Needs quality_issue:update.",
  middleware: [...onIssue({ quality_issue: ["update"] })] as const,
  request: { params: actionParam, body: jsonBody(updateActionBody) },
  responses: {
    200: jsonResponse("The NCR", issueSchema),
    403: errorResponse(`Missing quality_issue:update, or ${APP_OFF}`),
    404: errorResponse("NCR or action not found"),
    409: errorResponse("Closed or locked"),
  },
});

const removeActionRoute = createRoute({
  method: "delete",
  operationId: "removeQualityAction",
  path: "/issue/{issueId}/actions/{taskId}",
  tags: TAGS,
  summary: "Remove an action's kind",
  description:
    "The sub-task and its work stay; it is no longer a typed action. Needs quality_issue:update.",
  middleware: [...onIssue({ quality_issue: ["update"] })] as const,
  request: { params: actionParam },
  responses: {
    200: jsonResponse("The NCR", issueSchema),
    403: errorResponse(`Missing quality_issue:update, or ${APP_OFF}`),
    404: errorResponse("NCR or action not found"),
    409: errorResponse("Closed or locked"),
  },
});

// --- Gauges --------------------------------------------------------------------

const listGaugesRoute = createRoute({
  method: "get",
  operationId: "listGauges",
  path: "/workspace/{workspaceId}/gauges",
  tags: TAGS,
  summary: "List gauges",
  description:
    "Gauges soonest due first, with their derived calibration status and a count per status. Needs gauge:read.",
  middleware: [...inWorkspace({ gauge: ["read"] })] as const,
  request: { params: workspaceIdParam, query: listGaugesQuery },
  responses: {
    200: jsonResponse("The gauges", gaugeListSchema),
    403: errorResponse(`Missing gauge:read, or ${APP_OFF}`),
  },
});

const getGaugeRoute = createRoute({
  method: "get",
  operationId: "getGauge",
  path: "/gauge/{registerItemId}",
  tags: TAGS,
  summary: "Get a gauge",
  description:
    "Gauge fields, derived status and calibration history. Needs gauge:read.",
  middleware: [...onGauge({ gauge: ["read"] })] as const,
  request: { params: gaugeParam },
  responses: {
    200: jsonResponse("The gauge", gaugeDetailSchema),
    403: errorResponse(`Missing gauge:read, or ${APP_OFF}`),
    404: errorResponse("Not a gauge, or not found"),
  },
});

const upsertGaugeRoute = createRoute({
  method: "put",
  operationId: "upsertGauge",
  path: "/gauge/{registerItemId}",
  tags: TAGS,
  summary: "Make an asset a gauge, or edit its gauge fields",
  description: "A new gauge takes the next gauge number. Needs gauge:update.",
  middleware: [...onGauge({ gauge: ["update"] })] as const,
  request: { params: gaugeParam, body: jsonBody(upsertGaugeBody) },
  responses: {
    200: jsonResponse("The gauge", gaugeDetailSchema),
    400: errorResponse("A location, or the owner is not a member"),
    403: errorResponse(`Missing gauge:update, or ${APP_OFF}`),
    404: errorResponse("Asset not found"),
  },
});

const removeGaugeRoute = createRoute({
  method: "delete",
  operationId: "removeGauge",
  path: "/gauge/{registerItemId}",
  tags: TAGS,
  summary: "Stop treating an asset as a gauge",
  description:
    "The calibration records stay on the asset; making it a gauge again restores them. Needs gauge:update.",
  middleware: [...onGauge({ gauge: ["update"] })] as const,
  request: { params: gaugeParam },
  responses: {
    200: jsonResponse("Removed", deletedSchema),
    403: errorResponse(`Missing gauge:update, or ${APP_OFF}`),
    404: errorResponse("Not a gauge"),
  },
});

const listCalibrationsRoute = createRoute({
  method: "get",
  operationId: "listCalibrations",
  path: "/gauge/{registerItemId}/calibrations",
  tags: TAGS,
  summary: "List calibration records",
  description: "Newest first. Needs gauge:read.",
  middleware: [...onGauge({ gauge: ["read"] })] as const,
  request: { params: gaugeParam },
  responses: {
    200: jsonResponse("The records", calibrationListSchema),
    403: errorResponse(`Missing gauge:read, or ${APP_OFF}`),
    404: errorResponse("Asset not found"),
  },
});

const recordCalibrationRoute = createRoute({
  method: "post",
  operationId: "recordCalibration",
  path: "/gauge/{registerItemId}/calibrations",
  tags: TAGS,
  summary: "Record a calibration",
  description:
    "Appends a record (never edited or deleted). The newest record sets the gauge's result and next due date; a fail makes it due at once. It answers the gauge's open calibration task, which a pass completes when you may update it. Takes your electronic signature (approved or reviewed) when the workspace asks one for calibration records. Needs gauge:update.",
  middleware: [...onGauge({ gauge: ["update"] })] as const,
  request: { params: gaugeParam, body: jsonBody(recordCalibrationBody) },
  responses: {
    200: jsonResponse("The gauge", gaugeDetailSchema),
    400: errorResponse(
      "Dated in the future, unknown performer, a task or certificate that does not belong, or the signature: SIGNATURE_REQUIRED, SIGNATURE_MEANING or SIGNATURE_NO_PASSWORD",
    ),
    403: errorResponse(
      `Missing gauge:update, the signature was refused (SIGNATURE_SESSION_REQUIRED, SIGNATURE_INVALID), or ${APP_OFF}`,
    ),
    404: errorResponse("Not a gauge"),
  },
});

const quality = apiRouter<Variables>()
  .openapi(getSettingsRoute, async (c) =>
    c.json(await qualitySettings(c.req.valid("param").workspaceId), 200),
  )
  .openapi(updateSettingsRoute, async (c) =>
    c.json(
      await updateQualitySettings(
        c.req.valid("param").workspaceId,
        c.get("userId"),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(listTypesRoute, async (c) =>
    c.json(
      await listIssueTypes(
        c.req.valid("param").workspaceId,
        c.req.valid("query").includeArchived === "true",
      ),
      200,
    ),
  )
  .openapi(createTypeRoute, async (c) =>
    c.json(
      await createIssueType(
        c.req.valid("param").workspaceId,
        c.get("userId"),
        c.req.valid("json").name,
      ),
      200,
    ),
  )
  .openapi(updateTypeRoute, async (c) =>
    c.json(
      await updateIssueType(
        c.req.valid("param").typeId,
        c.get("userId"),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(listTemplatesRoute, async (c) =>
    c.json(await listIssueTemplates(c.req.valid("param").workspaceId), 200),
  )
  .openapi(createTemplateRoute, async (c) =>
    c.json(
      await createIssueTemplate(
        c.req.valid("param").workspaceId,
        c.get("userId"),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(updateTemplateRoute, async (c) => {
    const { workspaceId, templateId } = c.req.valid("param");
    return c.json(
      await updateIssueTemplate(
        workspaceId,
        templateId,
        c.get("userId"),
        c.req.valid("json"),
      ),
      200,
    );
  })
  .openapi(deleteTemplateRoute, async (c) => {
    const { workspaceId, templateId } = c.req.valid("param");
    return c.json(
      await deleteIssueTemplate(workspaceId, templateId, c.get("userId")),
      200,
    );
  })
  .openapi(listIssuesRoute, async (c) => {
    const { mine, ...query } = c.req.valid("query");
    return c.json(
      await listIssues(
        c.req.valid("param").workspaceId,
        mine === "true" ? { ...query, assigneeId: c.get("userId") } : query,
        await requestHiddenProjectIds(c),
      ),
      200,
    );
  })
  .openapi(createIssueRoute, async (c) => {
    const body = await withTemplate(
      c.req.valid("param").workspaceId,
      c.req.valid("json"),
    );
    const caller = await callerOf(c);
    if (body.taskId) await assertTaskWritable(c, body.taskId);
    await assertItemsReadable(c, body.lines ?? []);
    const workspaceId = c.req.valid("param").workspaceId;
    const issue = await createIssue({
      workspaceId,
      caller,
      probe: taskCreateProbe(c),
      body,
    });
    if (body.templateId) {
      await askTemplateReviewers(
        workspaceId,
        body.templateId,
        {
          taskId: issue.task.id,
          projectId: issue.projectId,
          number: issue.number,
        },
        caller.userId,
      );
    }
    return c.json(issue, 200);
  })
  .openapi(createFromInspectionRoute, async (c) => {
    const body = c.req.valid("json");
    return c.json(
      await createIssueFromInspection({
        workspaceId: c.req.valid("param").workspaceId,
        caller: await callerOf(c),
        probe: taskCreateProbe(c),
        runId: body.runId,
        projectId: body.projectId,
        issueTypeId: body.issueTypeId,
        failedItems: (run) => failedItemsOf(run.id),
      }),
      200,
    );
  })
  .openapi(listActionsRoute, async (c) =>
    c.json(
      await listWorkspaceActions(
        c.req.valid("param").workspaceId,
        await requestHiddenProjectIds(c),
        c.req.valid("query"),
        c.get("userId"),
      ),
      200,
    ),
  )
  .openapi(dashboardRoute, async (c) =>
    c.json(
      await qualityDashboard({
        workspaceId: c.req.valid("param").workspaceId,
        hidden: await requestHiddenProjectIds(c),
        includeGauges: await hasWorkspacePermission(c, { gauge: ["read"] }),
        includeSuppliers: await hasWorkspacePermission(c, {
          supplier: ["read"],
        }),
        ...c.req.valid("query"),
      }),
      200,
    ),
  )
  .openapi(taskIssueRoute, async (c) => {
    const issueId = await issueIdForTask(c.req.valid("param").taskId);
    return c.json(
      {
        issue: issueId
          ? await issueDetail(issueId, await requestHiddenProjectIds(c))
          : null,
      },
      200,
    );
  })
  .openapi(getIssueRoute, async (c) =>
    c.json(
      await issueDetail(
        c.get("qualityIssue").id,
        await requestHiddenProjectIds(c),
      ),
      200,
    ),
  )
  .openapi(updateIssueRoute, async (c) =>
    c.json(
      await updateIssue(
        c.get("qualityIssue"),
        await callerOf(c),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(deleteIssueRoute, async (c) =>
    c.json(await deleteIssue(c.get("qualityIssue"), await callerOf(c)), 200),
  )
  .openapi(closeIssueRoute, async (c) => {
    const issue = c.get("qualityIssue");
    const body = c.req.valid("json");
    return c.json(
      await closeIssue(
        issue,
        await callerOf(c),
        body.acknowledgedWarnings,
        signingStep(c, {
          workspaceId: issue.workspaceId,
          kind: "quality_issue_close",
          recordType: RECORD_TYPE.issue,
          recordId: issue.id,
          signature: body.signature,
          meanings: ["approved"],
        }),
      ),
      200,
    );
  })
  .openapi(reopenIssueRoute, async (c) => {
    const issue = c.get("qualityIssue");
    if (
      (await lockedTaskIds([issue.taskId])).size > 0 &&
      !(await hasWorkspacePermission(c, { locked_task: ["reopen"] }))
    ) {
      throw new HTTPException(403, {
        message: "Reopening a locked NCR also needs locked_task:reopen",
      });
    }
    return c.json(
      await reopenIssue(issue, await callerOf(c), c.req.valid("json")),
      200,
    );
  })
  .openapi(addLineRoute, async (c) => {
    const body = c.req.valid("json");
    await assertItemsReadable(c, [body]);
    return c.json(
      await addLine(c.get("qualityIssue"), await callerOf(c), body),
      200,
    );
  })
  .openapi(updateLineRoute, async (c) => {
    const body = c.req.valid("json");
    await assertItemsReadable(c, [body]);
    return c.json(
      await updateLine(
        c.get("qualityIssue"),
        await callerOf(c),
        c.req.valid("param").lineId,
        body,
      ),
      200,
    );
  })
  .openapi(deleteLineRoute, async (c) =>
    c.json(
      await deleteLine(
        c.get("qualityIssue"),
        await callerOf(c),
        c.req.valid("param").lineId,
      ),
      200,
    ),
  )
  .openapi(dispositionRoute, async (c) => {
    const issue = c.get("qualityIssue");
    const { signature, ...body } = c.req.valid("json");
    return c.json(
      await setDisposition(
        issue,
        await callerOf(c),
        c.req.valid("param").lineId,
        body,
        signingStep(c, {
          workspaceId: issue.workspaceId,
          kind: "quality_disposition",
          recordType: RECORD_TYPE.issue,
          recordId: issue.id,
          signature,
          meanings: ["approved"],
        }),
      ),
      200,
    );
  })
  .openapi(reworkDoneRoute, async (c) =>
    c.json(
      await setReworkDone(
        c.get("qualityIssue"),
        await callerOf(c),
        c.req.valid("param").lineId,
        c.req.valid("json").done,
      ),
      200,
    ),
  )
  .openapi(holdLotsRoute, async (c) =>
    c.json(await holdIssueLots(c.get("qualityIssue"), await callerOf(c)), 200),
  )
  .openapi(addLinkRoute, async (c) => {
    const body = c.req.valid("json");
    const issue = c.get("qualityIssue");
    if (body.targetType === "record") {
      // The record's own app, permission and project rules: 403 or 404.
      await assertRecordAccess(c, {
        workspaceId: issue.workspaceId,
        recordType: body.recordType,
        recordId: body.recordId,
        need: "read",
      });
    }
    return c.json(await addLink(issue, await callerOf(c), body), 200);
  })
  .openapi(removeLinkRoute, async (c) =>
    c.json(
      await removeLink(
        c.get("qualityIssue"),
        await callerOf(c),
        c.req.valid("param").linkId,
      ),
      200,
    ),
  )
  .openapi(addActionRoute, async (c) =>
    c.json(
      await addAction(
        c.get("qualityIssue"),
        await callerOf(c),
        taskCreateProbe(c),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(updateActionRoute, async (c) =>
    c.json(
      await updateAction(
        c.get("qualityIssue"),
        await callerOf(c),
        c.req.valid("param").taskId,
        c.req.valid("json").kind,
      ),
      200,
    ),
  )
  .openapi(removeActionRoute, async (c) =>
    c.json(
      await removeAction(
        c.get("qualityIssue"),
        await callerOf(c),
        c.req.valid("param").taskId,
      ),
      200,
    ),
  )
  .openapi(listGaugesRoute, async (c) =>
    c.json(
      await listGauges(c.req.valid("param").workspaceId, c.req.valid("query")),
      200,
    ),
  )
  .openapi(getGaugeRoute, async (c) =>
    c.json(
      await gaugeDetail(
        c.get("registerItem"),
        await requestHiddenProjectIds(c),
      ),
      200,
    ),
  )
  .openapi(upsertGaugeRoute, async (c) =>
    c.json(
      await upsertGauge(
        c.get("registerItem"),
        c.get("userId"),
        c.req.valid("json"),
        await requestHiddenProjectIds(c),
      ),
      200,
    ),
  )
  .openapi(removeGaugeRoute, async (c) =>
    c.json(await removeGauge(c.get("registerItem"), c.get("userId")), 200),
  )
  .openapi(listCalibrationsRoute, async (c) =>
    c.json(await listCalibrations(c.get("registerItem").id), 200),
  )
  .openapi(recordCalibrationRoute, async (c) => {
    const item = c.get("registerItem");
    const { signature, ...body } = c.req.valid("json");
    return c.json(
      await recordCalibration(item, c.get("userId"), body, {
        sign: signingStep(c, {
          workspaceId: item.workspaceId,
          kind: "calibration_record",
          recordType: RECORD_TYPE.gauge,
          recordId: item.id,
          signature,
          meanings: ["approved", "reviewed"],
        }),
        hidden: await requestHiddenProjectIds(c),
        mayUpdateTask: async (projectId) =>
          (await probeProjectPermission(c, projectId, {
            task: ["update"],
          })) === "ok",
      }),
      200,
    );
  });

/**
 * Naming an item or a lot on affected material reads its app: it must be on,
 * and the caller no guest and holding item:read or lot:read.
 */
async function assertItemsReadable(
  c: Context,
  lines: readonly { itemId?: string | null; lotId?: string | null }[],
) {
  const workspaceId = c.get("workspaceId") as string;
  if (lines.some((line) => line.lotId)) {
    await assertWorkspaceAppEnabled(workspaceId, LOTS_APP_KEY);
    if (
      (await isWorkspaceGuest(c.get("userId"), workspaceId)) ||
      !(await hasWorkspacePermission(c, { lot: ["read"] }))
    ) {
      throw new HTTPException(403, { message: "Missing lot:read permission" });
    }
  }
  if (!lines.some((line) => line.itemId)) return;
  await assertItemsAppOn(workspaceId);
  if (
    (await isWorkspaceGuest(c.get("userId"), workspaceId)) ||
    !(await hasWorkspacePermission(c, { item: ["read"] }))
  ) {
    throw new HTTPException(403, { message: "Missing item:read permission" });
  }
}

/**
 * Attaching an NCR to an existing task edits that task's record: the
 * caller needs task:update in its project (a restricted project's role
 * ceiling applies). A task outside the workspace or in a project they
 * can't see reads as missing (404).
 */
async function assertTaskWritable(c: Context, taskId: string) {
  const { default: db } = await import("../database");
  const { taskTable } = await import("../database/schema");
  const { eq } = await import("drizzle-orm");
  const [task] = await db
    .select({ projectId: taskTable.projectId, deletedAt: taskTable.deletedAt })
    .from(taskTable)
    .where(eq(taskTable.id, taskId))
    .limit(1);
  if (!task || task.deletedAt) {
    throw new HTTPException(404, { message: "Task not found" });
  }
  await assertProjectPermission(
    c,
    task.projectId,
    { task: ["update"] },
    {
      notFound: "Task not found",
      forbidden: "Missing task:update permission in the task's project",
    },
  );
}

// Quality II: each part keeps its own router; mounting them here
// keeps every path under /api/quality and in the typed client.
export default quality
  .route("/", inspectionPlans)
  .route("/", inspectionLots)
  .route("/", controlledDocuments)
  .route("/", risks)
  .route("/", supplierQuality)
  .route("/", qualityAnalysis)
  .route("/", ncrRoutes)
  .route("/", calibrationRoutes)
  .route("/", gaugeStudyRoutes)
  .route("/", gaugeTypeRoutes);
