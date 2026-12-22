import type { AppKey } from "@margaya/apps";
import type { MiddlewareHandler } from "hono";
import { requireAiEnabled, requireAiUse } from "../ai/access";
import { aiErrorResponse } from "../ai/sse";
import { MAX_CAPTURE_BODY_BYTES } from "../ai-capture/schema";
import type { fmeaTable, inspectionPlanTable } from "../database/schema";
import { planAccess } from "../inspection-plan/access";
import { recordAccess } from "../maintenance/access";
import { loadOrderAccess, ORDER_NOT_FOUND } from "../maintenance/orders";
import { loadPlan, PLAN_NOT_FOUND, type PlanRow } from "../maintenance/plans";
import { MAINTENANCE_APP_KEY } from "../maintenance/types";
import {
  loadWorkCenter,
  WORK_CENTER_NOT_FOUND,
  type WorkCenterRow,
} from "../maintenance/work-centers";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { PRODUCTION_APP_KEY } from "../production/types";
import { type IssueRow, issueAccess } from "../quality/access";
import { QUALITY_APP } from "../quality/platform";
import { fmeaAccess } from "../risk/access";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { requireWorkspaceApp } from "../workspace-app/gate";
import { plantReader } from "./ask";
import { handoverShifts, shiftHandover } from "./handover";
import { draftInstruction } from "./instruction-draft";
import {
  draftChecklist,
  likelyCauses,
  machineLife,
  orderWork,
} from "./maintenance";
import { draftReport, investigateIssue, similarCases } from "./ncr";
import { explainOee } from "./oee-words";
import { rewritePlainly } from "./plain-language";
import { proposeCharacteristics, proposeFmeaRows } from "./quality-proposals";
import {
  causesSchema,
  characteristicProposalSchema,
  checklistDraftSchema,
  fmeaProposalSchema,
  handoverSchema,
  handoverShiftsSchema,
  instructionDraftSchema,
  instructionTranslationSchema,
  investigationSchema,
  periodExplanationSchema,
  plainStepsSchema,
  reportDraftSchema,
  similarCasesSchema,
  spcExplanationSchema,
} from "./response";
import {
  answerBody,
  characteristicsBody,
  draftInstructionBody,
  fmeaParam,
  handoverBody,
  inspectionPlanParam,
  issueParam,
  oeeBody,
  recordParam,
  spcBody,
  translateInstructionBody,
  versionParam,
  workspaceParam,
} from "./schema";
import { explainSpc } from "./spc-words";
import { translateInstruction } from "./translation";

// AI help in Production, Quality and Maintenance. Every route proposes or
// explains and saves nothing (a translation is kept to show again): what a
// person accepts goes through the record's own route, with its own checks.
// A route first resolves the record, then asks for the same read or write
// right as the page it helps on, then for the app, ai:use and AI on for the
// app. Only then is anything read for a prompt.

type Variables = BaseVariables & {
  workspaceId: string;
  projectId?: string;
  qualityIssue: IssueRow;
  fmea: typeof fmeaTable.$inferSelect;
  inspectionPlan: typeof inspectionPlanTable.$inferSelect;
  order: NonNullable<Awaited<ReturnType<typeof loadOrderAccess>>>;
  plan: PlanRow;
  workCenter: WorkCenterRow;
};

const TAGS = ["AI"];

const chain = (
  access: MiddlewareHandler,
  permission: Record<string, string[]>,
  app: AppKey,
): MiddlewareHandler[] => [
  access,
  requireWorkspacePermission(permission),
  requireWorkspaceApp(app),
  requireAiUse,
  requireAiEnabled(app),
];

const json = <T>(schema: T) =>
  ({
    required: true,
    content: { "application/json": { schema } },
  }) as const;

const aiErrors = {
  400: errorResponse("Invalid body"),
  403: aiErrorResponse(
    "AI is off (AI_DISABLED: server, workspace, app or project) or the data may not leave (AI_ROUTE_BLOCKED); or a plain-text error: a missing permission, or the app is off in this workspace",
  ),
  404: errorResponse("Not found, or in a project the caller can't see"),
  409: aiErrorResponse(
    "No AI provider is set up (AI_NOT_CONFIGURED); or a plain-text error: there is nothing to work from",
  ),
  422: aiErrorResponse("The AI model declined the request (AI_REFUSED)"),
  429: aiErrorResponse("AI_BUDGET_EXCEEDED or AI_RATE_LIMITED"),
  502: aiErrorResponse("The AI provider failed (AI_PROVIDER_ERROR)"),
};

const inWorkspace = (permission: Record<string, string[]>, app: AppKey) =>
  chain(workspaceAccess.fromParam(), permission, app);
const onIssue = () =>
  chain(issueAccess(), { quality_issue: ["read"] }, QUALITY_APP);

// --- Production ---------------------------------------------------------------

const draftInstructionRoute = createRoute({
  method: "post",
  operationId: "aiDraftWorkInstruction",
  path: "/{workspaceId}/instruction-draft",
  tags: TAGS,
  summary: "Draft a work instruction",
  description:
    "Proposes the steps of a work instruction from an item's routing, a text or up to 6 photos (PNG, JPEG or WebP, 3.75 MB each, 9 MB together; their metadata is removed first). Each step says where it comes from, how sure it is and which of its numbers no text source holds; a limit nobody gave is left empty. Nothing is saved: create the instruction and its draft steps through the work-instruction routes. Needs ai:use and work_instruction:manage; item:read and item_method:read for the item and its routing.",
  middleware: [
    boundedRequestBody(MAX_CAPTURE_BODY_BYTES, 30_000),
    ...inWorkspace(
      { work_instruction: ["read", "manage"] },
      PRODUCTION_APP_KEY,
    ),
  ],
  request: { params: workspaceParam, body: json(draftInstructionBody) },
  responses: {
    200: jsonResponse("The proposed steps", instructionDraftSchema),
    ...aiErrors,
    413: errorResponse("Too many photos, or photos or body too large"),
  },
});

const plainLanguageRoute = createRoute({
  method: "post",
  operationId: "aiRewriteWorkInstruction",
  path: "/{workspaceId}/instructions/{instructionId}/versions/{versionId}/plain-language",
  tags: TAGS,
  summary: "Suggest plainer words for a draft instruction",
  description:
    "Suggests a plainer title and text for the steps of a draft version, in the language they are written in. A suggestion that no longer holds the same numbers says so; one that loses a link is left out. Nothing is saved: accept a step through its own route. Needs ai:use and work_instruction:manage.",
  middleware: inWorkspace(
    { work_instruction: ["read", "manage"] },
    PRODUCTION_APP_KEY,
  ),
  request: { params: versionParam },
  responses: {
    200: jsonResponse("The suggested steps", plainStepsSchema),
    ...aiErrors,
  },
});

const translateRoute = createRoute({
  method: "post",
  operationId: "aiTranslateWorkInstruction",
  path: "/{workspaceId}/instructions/{instructionId}/versions/{versionId}/translation",
  tags: TAGS,
  summary: "Translate a work instruction for the reader",
  description:
    "The steps of a version in the reader's language. The original stays the instruction that counts: show that the text is translated and offer the original. Kept per version and language and made again when a step changes. A step whose numbers differ from the original says so. A draft answers 404 without work_instruction:manage. Needs ai:use and work_instruction:read.",
  middleware: inWorkspace({ work_instruction: ["read"] }, PRODUCTION_APP_KEY),
  request: { params: versionParam, body: json(translateInstructionBody) },
  responses: {
    200: jsonResponse("The translated steps", instructionTranslationSchema),
    ...aiErrors,
  },
});

const shiftsRoute = createRoute({
  method: "get",
  operationId: "listAiHandoverShifts",
  path: "/{workspaceId}/shift-handover/shifts",
  tags: TAGS,
  summary: "List the shifts a handover can be written for",
  description:
    "Names and hours of the shifts in use; none while the People app is off. Nobody's assignment is in it. Needs ai:use and work_order:read.",
  middleware: inWorkspace({ work_order: ["read"] }, PRODUCTION_APP_KEY),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The shifts", handoverShiftsSchema),
    403: aiErrors[403],
  },
});

const handoverRoute = createRoute({
  method: "post",
  operationId: "aiShiftHandover",
  path: "/{workspaceId}/shift-handover",
  tags: TAGS,
  summary: "Summarize a shift for the next one",
  description:
    "What the floor recorded in the last hours or a shift (pieces, scrap, stops, finished operations, open material requests; machines down and orders raised with maintenance:read; new NCRs with quality_issue:read), worked out by the server, and a short text about it. It never says who recorded anything: members' names are taken out of notes and no figure is per person. Projects the caller or AI can't read are left out. No call is made when nothing was recorded. Needs ai:use and work_order:read.",
  middleware: inWorkspace({ work_order: ["read"] }, PRODUCTION_APP_KEY),
  request: { params: workspaceParam, body: json(handoverBody) },
  responses: {
    200: jsonResponse("The handover and its facts", handoverSchema),
    ...aiErrors,
  },
});

// --- Quality ------------------------------------------------------------------

const similarRoute = createRoute({
  method: "post",
  operationId: "aiSimilarNcrs",
  path: "/issue/{issueId}/similar",
  tags: TAGS,
  summary: "Find past NCRs like this one",
  description:
    "NCRs that share an item or supplier, or whose words are close (in meaning too, when semantic search is on), each with why it is alike and its actions. Only NCRs the caller can read, in projects AI may read. No model writes anything here. Needs ai:use and quality_issue:read.",
  middleware: onIssue(),
  request: { params: issueParam },
  responses: {
    200: jsonResponse("The past cases", similarCasesSchema),
    ...aiErrors,
  },
});

const investigateRoute = createRoute({
  method: "post",
  operationId: "aiInvestigateNcr",
  path: "/issue/{issueId}/investigate",
  tags: TAGS,
  summary: "Suggest cause questions and actions for an NCR",
  description:
    "Questions that would confirm or rule out a cause, and actions that are not in the NCR yet, from the NCR, its discussion and cases like it. Nothing is saved: add an action through the NCR's own route. Needs ai:use and quality_issue:read.",
  middleware: onIssue(),
  request: { params: issueParam, body: json(answerBody) },
  responses: {
    200: jsonResponse("The suggestions", investigationSchema),
    ...aiErrors,
  },
});

const reportRoute = createRoute({
  method: "post",
  operationId: "aiDraft8dReport",
  path: "/issue/{issueId}/report",
  tags: TAGS,
  summary: "Draft an 8D report from an NCR",
  description:
    "The parts of an 8D report, filled only with what the NCR's record says; a part it says nothing about stays empty, as do the team and the closing. Nothing is saved. Needs ai:use and quality_issue:read.",
  middleware: onIssue(),
  request: { params: issueParam, body: json(answerBody) },
  responses: {
    200: jsonResponse("The draft", reportDraftSchema),
    ...aiErrors,
  },
});

const fmeaRoute = createRoute({
  method: "post",
  operationId: "aiProposeFmeaRows",
  path: "/fmea/{fmeaId}/rows",
  tags: TAGS,
  summary: "Propose rows for an FMEA",
  description:
    "Failure modes that are not in the FMEA yet, from its item, the routing, past NCRs, other FMEAs, inspection characteristics and the callouts kept on the drawing, as far as the caller can read each. No scores: the team rates them. Nothing is saved: add a row through the FMEA's own route. Needs ai:use and risk:update.",
  middleware: chain(fmeaAccess(), { risk: ["read", "update"] }, QUALITY_APP),
  request: { params: fmeaParam, body: json(answerBody) },
  responses: {
    200: jsonResponse("The proposed rows", fmeaProposalSchema),
    ...aiErrors,
  },
});

const characteristicsRoute = createRoute({
  method: "post",
  operationId: "aiProposeCharacteristics",
  path: "/inspection-plan/{planId}/characteristics",
  tags: TAGS,
  summary: "Propose characteristics for an inspection plan",
  description:
    "What to check that a draft plan does not have yet, from its item, the routing, past NCRs, FMEA rows and the callouts kept on the drawing. A nominal or limit no source holds is left empty and marked. Nothing is saved: save the plan with the ones you keep. Needs ai:use and inspection_plan:update.",
  middleware: chain(
    planAccess(),
    { inspection_plan: ["read", "update"] },
    QUALITY_APP,
  ),
  request: { params: inspectionPlanParam, body: json(characteristicsBody) },
  responses: {
    200: jsonResponse(
      "The proposed characteristics",
      characteristicProposalSchema,
    ),
    ...aiErrors,
  },
});

const spcRoute = createRoute({
  method: "post",
  operationId: "aiExplainSpc",
  path: "/{workspaceId}/spc",
  tags: TAGS,
  summary: "Explain a control chart in words",
  description:
    "Which rule was broken and since when, by the chart's own maths, with what history says changed around that time (plan revisions, gauge calibrations, maintenance of the machine, make-method versions; each only with its read right), and a short text about it. Near in time is not a cause. Needs ai:use and inspection_plan:read.",
  middleware: inWorkspace({ inspection_plan: ["read"] }, QUALITY_APP),
  request: { params: workspaceParam, body: json(spcBody) },
  responses: {
    200: jsonResponse("The text and its facts", spcExplanationSchema),
    ...aiErrors,
  },
});

// --- Maintenance --------------------------------------------------------------

const oeeRoute = createRoute({
  method: "post",
  operationId: "aiExplainOee",
  path: "/{workspaceId}/oee",
  tags: TAGS,
  summary: "Explain OEE in words",
  description:
    "The figures of the OEE page, the period before, the machines that lost most, their stop reasons (with work_order:read) and the orders that held them down, with a short text about them. Every figure is worked out by the server. Needs ai:use, maintenance:read and work_center:read.",
  middleware: inWorkspace(
    { maintenance: ["read"], work_center: ["read"] },
    MAINTENANCE_APP_KEY,
  ),
  request: { params: workspaceParam, body: json(oeeBody) },
  responses: {
    200: jsonResponse("The text and its facts", periodExplanationSchema),
    ...aiErrors,
  },
});

const order = () =>
  recordAccess("order", loadOrderAccess, ORDER_NOT_FOUND) as MiddlewareHandler;
const plan = () =>
  recordAccess("plan", loadPlan, PLAN_NOT_FOUND) as MiddlewareHandler;

const causesRoute = createRoute({
  method: "post",
  operationId: "aiLikelyCauses",
  path: "/maintenance-order/{id}/causes",
  tags: TAGS,
  summary: "Suggest likely causes for a maintenance order",
  description:
    "Likely causes from past orders of the same machine or asset, each with the orders it rests on and a first thing to check, and how often each failure was found before. Only orders the caller can read, in projects AI may read. No call is made without past orders. Needs ai:use and maintenance:read.",
  middleware: chain(order(), { maintenance: ["read"] }, MAINTENANCE_APP_KEY),
  request: { params: recordParam, body: json(answerBody) },
  responses: {
    200: jsonResponse("The likely causes", causesSchema),
    ...aiErrors,
  },
});

const orderChecklistRoute = createRoute({
  method: "post",
  operationId: "aiDraftOrderChecklist",
  path: "/maintenance-order/{id}/checklist",
  tags: TAGS,
  summary: "Draft a checklist for a maintenance order",
  description:
    "Checklist items for the order's work, from its text and the machine's past orders. A limit no source holds is left empty and marked. Nothing is saved: create the checklist through the inspection routes. Needs ai:use and maintenance:read.",
  middleware: chain(order(), { maintenance: ["read"] }, MAINTENANCE_APP_KEY),
  request: { params: recordParam, body: json(answerBody) },
  responses: {
    200: jsonResponse("The draft checklist", checklistDraftSchema),
    ...aiErrors,
  },
});

const planChecklistRoute = createRoute({
  method: "post",
  operationId: "aiDraftPlanChecklist",
  path: "/maintenance-plan/{id}/checklist",
  tags: TAGS,
  summary: "Draft a checklist for a maintenance plan",
  description:
    "Checklist items for the plan's work, from its procedure and parts and the machine's past orders. Nothing is saved: create the checklist through the inspection routes and choose it on the plan. Needs ai:use and maintenance:read.",
  middleware: chain(plan(), { maintenance: ["read"] }, MAINTENANCE_APP_KEY),
  request: { params: recordParam, body: json(answerBody) },
  responses: {
    200: jsonResponse("The draft checklist", checklistDraftSchema),
    ...aiErrors,
  },
});

const lifeRoute = createRoute({
  method: "post",
  operationId: "aiMachineLife",
  path: "/work-center/{id}/life",
  tags: TAGS,
  summary: "Sum up a machine's life",
  description:
    "The last year against the year before (failures, time down, mean time to repair and between failures), what keeps failing, past orders and what is planned, with a short text about them. Every figure is worked out by the server. Needs ai:use, maintenance:read and work_center:read.",
  middleware: chain(
    recordAccess(
      "workCenter",
      loadWorkCenter,
      WORK_CENTER_NOT_FOUND,
    ) as MiddlewareHandler,
    { maintenance: ["read"], work_center: ["read"] },
    MAINTENANCE_APP_KEY,
  ),
  request: { params: recordParam, body: json(answerBody) },
  responses: {
    200: jsonResponse("The text and its facts", periodExplanationSchema),
    ...aiErrors,
  },
});

const aiPlant = apiRouter<Variables>()
  .openapi(draftInstructionRoute, async (c) =>
    c.json(
      await draftInstruction(await plantReader(c), c.req.valid("json")),
      200,
    ),
  )
  .openapi(plainLanguageRoute, async (c) =>
    c.json(
      await rewritePlainly(await plantReader(c), c.req.valid("param")),
      200,
    ),
  )
  .openapi(translateRoute, async (c) =>
    c.json(
      await translateInstruction(await plantReader(c), {
        ...c.req.valid("param"),
        ...c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(shiftsRoute, async (c) =>
    c.json({ shifts: await handoverShifts(c.get("workspaceId")) }, 200),
  )
  .openapi(handoverRoute, async (c) =>
    c.json(await shiftHandover(await plantReader(c), c.req.valid("json")), 200),
  )
  .openapi(similarRoute, async (c) => {
    const cases = await similarCases(
      await plantReader(c),
      c.get("qualityIssue"),
    );
    return c.json(
      { cases: cases.map(({ projectId: _project, ...entry }) => entry) },
      200,
    );
  })
  .openapi(investigateRoute, async (c) =>
    c.json(
      await investigateIssue(
        await plantReader(c),
        c.get("qualityIssue"),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(reportRoute, async (c) =>
    c.json(
      await draftReport(
        await plantReader(c),
        c.get("qualityIssue"),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(fmeaRoute, async (c) =>
    c.json(
      await proposeFmeaRows(
        await plantReader(c),
        c.get("fmea"),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(characteristicsRoute, async (c) =>
    c.json(
      await proposeCharacteristics(
        await plantReader(c),
        c.get("inspectionPlan"),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(spcRoute, async (c) =>
    c.json(await explainSpc(await plantReader(c), c.req.valid("json")), 200),
  )
  .openapi(oeeRoute, async (c) =>
    c.json(await explainOee(await plantReader(c), c.req.valid("json")), 200),
  )
  .openapi(causesRoute, async (c) =>
    c.json(
      await likelyCauses(
        await plantReader(c),
        c.get("order"),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(orderChecklistRoute, async (c) => {
    const row = c.get("order");
    const reader = await plantReader(c);
    return c.json(
      await draftChecklist(
        reader,
        await orderWork(reader, row),
        c.req.valid("json"),
      ),
      200,
    );
  })
  .openapi(planChecklistRoute, async (c) => {
    const row = c.get("plan");
    return c.json(
      await draftChecklist(
        await plantReader(c),
        {
          title: row.name,
          description: row.description,
          parts: row.parts,
          projectId: row.projectId,
          machine: {
            workCenterId: row.workCenterId,
            assetId: row.registerItemId,
          },
        },
        c.req.valid("json"),
      ),
      200,
    );
  })
  .openapi(lifeRoute, async (c) =>
    c.json(
      await machineLife(
        await plantReader(c),
        c.get("workCenter"),
        c.req.valid("json"),
      ),
      200,
    ),
  );

export default aiPlant;
