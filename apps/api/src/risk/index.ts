import type { Context } from "hono";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { requireQualityApp } from "../quality/platform";
import { assertProjectPermission } from "../utils/project-permission-probe";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { fmeaAccess, riskAccess } from "./access";
import {
  fmeaListSchema,
  fmeaSchema,
  okSchema,
  riskListSchema,
  riskSchema,
} from "./response";
import {
  createFmeaBody,
  createFmeaRowBody,
  createRiskBody,
  fmeaIdParam,
  fmeaRowParam,
  listFmeasQuery,
  listRisksQuery,
  riskIdParam,
  updateFmeaBody,
  updateFmeaRowBody,
  updateRiskBody,
  workspaceIdParam,
} from "./schema";
import {
  addFmeaRow,
  createFmea,
  createRisk,
  deleteFmea,
  deleteFmeaRow,
  deleteRisk,
  type FmeaRow,
  findFmea,
  findRisk,
  fmeaDetail,
  listFmeas,
  listRisks,
  type RiskRow,
  riskDetail,
  updateFmea,
  updateFmeaRow,
  updateRisk,
} from "./service";
import "./records";
import "./subscribers";

// Quality II: the risk register and FMEA. Mounted on the
// Quality router (quality/index.ts), so every path sits under /api/quality.
// FMEAs use the risk rights. Actions on either are linked tasks, through
// the record-link routes with recordType "risk" or "fmea".

const TAGS = ["Quality"];
const APP_OFF = "the Quality app is off (code APP_DISABLED)";

type Variables = BaseVariables & {
  workspaceId: string;
  projectId?: string;
  risk: RiskRow;
  fmea: FmeaRow;
};

function jsonBody<T>(schema: T) {
  return { required: true, content: { "application/json": { schema } } };
}

type Needs = Parameters<typeof requireWorkspacePermission>[0];
const inWorkspace = (needs: Needs) =>
  [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(needs),
    requireQualityApp(),
  ] as const;
const onRisk = (needs: Needs) =>
  [
    riskAccess(),
    requireWorkspacePermission(needs),
    requireQualityApp(),
  ] as const;
const onFmea = (needs: Needs) =>
  [
    fmeaAccess(),
    requireWorkspacePermission(needs),
    requireQualityApp(),
  ] as const;

const READ = { risk: ["read"] };
const CREATE = { risk: ["create"] };
const UPDATE = { risk: ["update"] };
const DELETE = { risk: ["delete"] };

const forbidden = (action: string) =>
  errorResponse(`Missing risk:${action}, or ${APP_OFF}`);
const TARGET_400 =
  "A field that does not fit, a linked record outside the workspace, or an owner who is not a member";

const listRisksRoute = createRoute({
  method: "get",
  operationId: "listRisks",
  path: "/workspace/{workspaceId}/risks",
  tags: TAGS,
  summary: "List risks",
  description:
    "Up to 500 risks, highest score first, with band, overdue flag and what each is about. Risks about a project the caller can't see are left out. Needs risk:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: workspaceIdParam, query: listRisksQuery },
  responses: {
    200: jsonResponse("The risks", riskListSchema),
    403: forbidden("read"),
  },
});

const createRiskRoute = createRoute({
  method: "post",
  operationId: "createRisk",
  path: "/workspace/{workspaceId}/risks",
  tags: TAGS,
  summary: "Create a risk",
  description:
    "Takes the next number. Likelihood and severity run 1-5 (3 when left out); the owner is the caller when left out. Needs risk:create.",
  middleware: [...inWorkspace(CREATE)] as const,
  request: { params: workspaceIdParam, body: jsonBody(createRiskBody) },
  responses: {
    200: jsonResponse("The risk", riskSchema),
    400: errorResponse(TARGET_400),
    403: forbidden("create"),
    404: errorResponse("Linked record not found"),
  },
});

const getRiskRoute = createRoute({
  method: "get",
  operationId: "getRisk",
  path: "/risk/{riskId}",
  tags: TAGS,
  summary: "Get a risk",
  description: "Needs risk:read.",
  middleware: [...onRisk(READ)] as const,
  request: { params: riskIdParam },
  responses: {
    200: jsonResponse("The risk", riskSchema),
    403: forbidden("read"),
    404: errorResponse("Risk not found"),
  },
});

const updateRiskRoute = createRoute({
  method: "patch",
  operationId: "updateRisk",
  path: "/risk/{riskId}",
  tags: TAGS,
  summary: "Edit a risk",
  description:
    "Scores, status, owner, review day and what it is about. A new review day may notify the owner again when it falls due. Needs risk:update.",
  middleware: [...onRisk(UPDATE)] as const,
  request: { params: riskIdParam, body: jsonBody(updateRiskBody) },
  responses: {
    200: jsonResponse("The risk", riskSchema),
    400: errorResponse(TARGET_400),
    403: forbidden("update"),
    404: errorResponse("Risk or linked record not found"),
  },
});

const deleteRiskRoute = createRoute({
  method: "delete",
  operationId: "deleteRisk",
  path: "/risk/{riskId}",
  tags: TAGS,
  summary: "Delete a risk",
  description:
    "Also removes its history, files and task links (the tasks stay). Needs risk:delete.",
  middleware: [...onRisk(DELETE)] as const,
  request: { params: riskIdParam },
  responses: {
    200: jsonResponse("Deleted", okSchema),
    403: forbidden("delete"),
    404: errorResponse("Risk not found"),
  },
});

const listFmeasRoute = createRoute({
  method: "get",
  operationId: "listFmeas",
  path: "/workspace/{workspaceId}/fmeas",
  tags: TAGS,
  summary: "List FMEAs",
  description:
    "Up to 500, last changed first, with row count and highest RPN. Needs risk:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: workspaceIdParam, query: listFmeasQuery },
  responses: {
    200: jsonResponse("The FMEAs", fmeaListSchema),
    403: forbidden("read"),
  },
});

const createFmeaRoute = createRoute({
  method: "post",
  operationId: "createFmea",
  path: "/workspace/{workspaceId}/fmeas",
  tags: TAGS,
  summary: "Create an FMEA",
  description:
    "A design or process FMEA, for an item and optionally one operation of its make method. Needs risk:create.",
  middleware: [...inWorkspace(CREATE)] as const,
  request: { params: workspaceIdParam, body: jsonBody(createFmeaBody) },
  responses: {
    200: jsonResponse("The FMEA", fmeaSchema),
    400: errorResponse(TARGET_400),
    403: forbidden("create"),
    404: errorResponse("Item or operation not found"),
  },
});

const getFmeaRoute = createRoute({
  method: "get",
  operationId: "getFmea",
  path: "/fmea/{fmeaId}",
  tags: TAGS,
  summary: "Get an FMEA",
  description: "With its rows in order and each row's RPN. Needs risk:read.",
  middleware: [...onFmea(READ)] as const,
  request: { params: fmeaIdParam },
  responses: {
    200: jsonResponse("The FMEA", fmeaSchema),
    403: forbidden("read"),
    404: errorResponse("FMEA not found"),
  },
});

const updateFmeaRoute = createRoute({
  method: "patch",
  operationId: "updateFmea",
  path: "/fmea/{fmeaId}",
  tags: TAGS,
  summary: "Edit an FMEA",
  description:
    "Title, kind, item, operation and owner. Changing the item clears an operation that is not on its method. Needs risk:update.",
  middleware: [...onFmea(UPDATE)] as const,
  request: { params: fmeaIdParam, body: jsonBody(updateFmeaBody) },
  responses: {
    200: jsonResponse("The FMEA", fmeaSchema),
    400: errorResponse(TARGET_400),
    403: forbidden("update"),
    404: errorResponse("FMEA, item or operation not found"),
  },
});

const deleteFmeaRoute = createRoute({
  method: "delete",
  operationId: "deleteFmea",
  path: "/fmea/{fmeaId}",
  tags: TAGS,
  summary: "Delete an FMEA",
  description: "With its rows. Needs risk:delete.",
  middleware: [...onFmea(DELETE)] as const,
  request: { params: fmeaIdParam },
  responses: {
    200: jsonResponse("Deleted", okSchema),
    403: forbidden("delete"),
    404: errorResponse("FMEA not found"),
  },
});

const addRowRoute = createRoute({
  method: "post",
  operationId: "addFmeaRow",
  path: "/fmea/{fmeaId}/rows",
  tags: TAGS,
  summary: "Add an FMEA row",
  description:
    "Severity, occurrence and detection run 1-10 (5 when left out); RPN is their product. At most 300 rows. Needs risk:update.",
  middleware: [...onFmea(UPDATE)] as const,
  request: { params: fmeaIdParam, body: jsonBody(createFmeaRowBody) },
  responses: {
    200: jsonResponse("The FMEA", fmeaSchema),
    400: errorResponse("A field that does not fit, or the FMEA is full"),
    403: forbidden("update"),
    404: errorResponse("FMEA not found"),
  },
});

const updateRowRoute = createRoute({
  method: "patch",
  operationId: "updateFmeaRow",
  path: "/fmea/{fmeaId}/rows/{rowId}",
  tags: TAGS,
  summary: "Edit an FMEA row",
  description:
    "Any field, including the revised scores after actions (null clears them). Needs risk:update.",
  middleware: [...onFmea(UPDATE)] as const,
  request: { params: fmeaRowParam, body: jsonBody(updateFmeaRowBody) },
  responses: {
    200: jsonResponse("The FMEA", fmeaSchema),
    403: forbidden("update"),
    404: errorResponse("FMEA or row not found"),
  },
});

const deleteRowRoute = createRoute({
  method: "delete",
  operationId: "deleteFmeaRow",
  path: "/fmea/{fmeaId}/rows/{rowId}",
  tags: TAGS,
  summary: "Delete an FMEA row",
  description: "Needs risk:update.",
  middleware: [...onFmea(UPDATE)] as const,
  request: { params: fmeaRowParam },
  responses: {
    200: jsonResponse("The FMEA", fmeaSchema),
    403: forbidden("update"),
    404: errorResponse("FMEA or row not found"),
  },
});

async function riskOf(id: string) {
  const row = await findRisk(id);
  if (!row) throw new Error("risk vanished");
  return riskDetail(row);
}

async function fmeaOf(id: string) {
  const row = await findFmea(id);
  if (!row) throw new Error("fmea vanished");
  return fmeaDetail(row);
}

/**
 * A risk put on a project follows that project's rights: the caller needs
 * the same right there, not only to see it. `current` is where it is now,
 * which the route's middleware has checked.
 */
async function assertTargetProject(
  c: Context,
  body: { targetType?: string; projectId?: string | null },
  current: string | null,
  needs: Needs,
) {
  if (body.targetType !== "project" || !body.projectId) return;
  if (body.projectId === current) return;
  await assertProjectPermission(c, body.projectId, needs, {
    notFound: "Project not found",
    forbidden: "You can't put risks on this project",
  });
}

const hidden = (c: Context) => requestHiddenProjectIds(c);

const risks = apiRouter<Variables>()
  .openapi(listRisksRoute, async (c) =>
    c.json(
      {
        risks: await listRisks(
          c.req.valid("param").workspaceId,
          c.req.valid("query"),
          await hidden(c),
        ),
      },
      200,
    ),
  )
  .openapi(createRiskRoute, async (c) => {
    const body = c.req.valid("json");
    await assertTargetProject(c, body, null, CREATE);
    const row = await createRisk(
      c.req.valid("param").workspaceId,
      c.get("userId"),
      body,
    );
    return c.json(await riskOf(row.id), 200);
  })
  .openapi(getRiskRoute, async (c) =>
    c.json(await riskDetail(c.get("risk")), 200),
  )
  .openapi(updateRiskRoute, async (c) => {
    const risk = c.get("risk");
    const body = c.req.valid("json");
    await assertTargetProject(c, body, risk.projectId, UPDATE);
    await updateRisk(risk, c.get("userId"), body);
    return c.json(await riskOf(risk.id), 200);
  })
  .openapi(deleteRiskRoute, async (c) => {
    await deleteRisk(c.get("risk"), c.get("userId"));
    return c.json({ ok: true as const }, 200);
  })
  .openapi(listFmeasRoute, async (c) =>
    c.json(
      {
        fmeas: await listFmeas(
          c.req.valid("param").workspaceId,
          c.req.valid("query"),
        ),
      },
      200,
    ),
  )
  .openapi(createFmeaRoute, async (c) => {
    const row = await createFmea(
      c.req.valid("param").workspaceId,
      c.get("userId"),
      c.req.valid("json"),
    );
    return c.json(await fmeaOf(row.id), 200);
  })
  .openapi(getFmeaRoute, async (c) =>
    c.json(await fmeaDetail(c.get("fmea")), 200),
  )
  .openapi(updateFmeaRoute, async (c) => {
    const fmea = c.get("fmea");
    await updateFmea(fmea, c.get("userId"), c.req.valid("json"));
    return c.json(await fmeaOf(fmea.id), 200);
  })
  .openapi(deleteFmeaRoute, async (c) => {
    await deleteFmea(c.get("fmea"), c.get("userId"));
    return c.json({ ok: true as const }, 200);
  })
  .openapi(addRowRoute, async (c) => {
    const fmea = c.get("fmea");
    await addFmeaRow(fmea, c.get("userId"), c.req.valid("json"));
    return c.json(await fmeaOf(fmea.id), 200);
  })
  .openapi(updateRowRoute, async (c) => {
    const fmea = c.get("fmea");
    await updateFmeaRow(
      fmea,
      c.req.valid("param").rowId,
      c.get("userId"),
      c.req.valid("json"),
    );
    return c.json(await fmeaOf(fmea.id), 200);
  })
  .openapi(deleteRowRoute, async (c) => {
    const fmea = c.get("fmea");
    await deleteFmeaRow(fmea, c.req.valid("param").rowId, c.get("userId"));
    return c.json(await fmeaOf(fmea.id), 200);
  });

export default risks;
