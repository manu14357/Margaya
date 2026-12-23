import db from "../database";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import {
  acknowledgedWarningsField,
  preflightResponses,
} from "../utils/posting/preflight";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { requireWorkspaceApp } from "../workspace-app/gate";
import { methodAccess } from "./access";
import { addRework, deleteRework, listReworks, updateRework } from "./rework";
import { ITEMS_APP_KEY } from "./types";

// Rework routings on a method (tag "Items: methods"), mounted under
// /items. Reads need item_method:read; writes item_method:update and go
// through the one method lock, so only a draft method changes.

const TAGS = ["Items: methods"];
const id = z.string().min(1).max(64);
const minutes = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,4})?$/, "A decimal number such as 2 or 0.25");

const params = z.object({
  methodId: id.openapi({ param: { name: "methodId", in: "path" } }),
});
const oneParams = params.extend({
  reworkId: id.openapi({ param: { name: "reworkId", in: "path" } }),
});

const operationBody = z.object({
  name: z.string().trim().min(1).max(200),
  processId: id.nullable().optional(),
  workCenterId: id.nullable().optional(),
  setupMinutes: minutes.optional(),
  runMinutes: minutes.optional(),
  instruction: z.string().trim().max(5000).nullable().optional(),
});
const reworkBody = z
  .object({
    name: z.string().trim().min(1).max(200),
    operationId: id.nullable().optional().openapi({
      description: "The routing operation it corrects; null: any operation.",
    }),
    operations: z.array(operationBody).min(1).max(20),
    acknowledgedWarnings: acknowledgedWarningsField,
  })
  .openapi("ReworkRoutingInput");
const reworkPatch = reworkBody.partial().openapi("ReworkRoutingPatch");

export const reworkRoutingSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    operationId: z.string().nullable(),
    operations: z.array(
      z.object({
        name: z.string(),
        processId: z.string().nullable(),
        workCenterId: z.string().nullable(),
        setupMinutes: z.string(),
        runMinutes: z.string(),
        instruction: z.string().nullable(),
      }),
    ),
  })
  .openapi("ReworkRouting");
const listSchema = z
  .object({ reworks: z.array(reworkRoutingSchema) })
  .openapi("ReworkRoutingList");

const app = requireWorkspaceApp(ITEMS_APP_KEY);
const READ = [
  methodAccess,
  requireWorkspacePermission({ item: ["read"], item_method: ["read"] }),
  app,
];
const WRITE = [
  methodAccess,
  requireWorkspacePermission({
    item: ["read"],
    item_method: ["read", "update"],
  }),
  app,
];
const json = <T>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});
const errors = {
  400: errorResponse("An invalid field"),
  403: errorResponse("Missing item_method:update, or the Items app is off"),
  404: errorResponse("Unknown method or rework routing"),
  409: preflightResponses[409],
  422: preflightResponses[422],
};
const NOTE =
  "Only a draft method changes (409 METHOD_LOCKED otherwise). Answers with the method's rework routings.";

const listRoute = createRoute({
  method: "get",
  operationId: "listReworkRoutings",
  path: "/method/{methodId}/reworks",
  tags: TAGS,
  summary: "List a method's rework routings",
  description:
    "The corrections an order of this method can run when an operation fails. Needs item_method:read.",
  middleware: READ,
  request: { params },
  responses: {
    200: jsonResponse("The rework routings", listSchema),
    403: errorResponse("Missing item_method:read, or the Items app is off"),
    404: errorResponse("Unknown method"),
  },
});

const addRoute = createRoute({
  method: "post",
  operationId: "addReworkRouting",
  path: "/method/{methodId}/reworks",
  tags: TAGS,
  summary: "Add a rework routing",
  description: `Operations that redo the work, for one routing operation or any. Needs item_method:update. ${NOTE}`,
  middleware: WRITE,
  request: { params, body: json(reworkBody) },
  responses: {
    200: jsonResponse("The rework routings", listSchema),
    ...errors,
  },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateReworkRouting",
  path: "/method/{methodId}/reworks/{reworkId}",
  tags: TAGS,
  summary: "Change a rework routing",
  description: `Needs item_method:update. ${NOTE}`,
  middleware: WRITE,
  request: { params: oneParams, body: json(reworkPatch) },
  responses: {
    200: jsonResponse("The rework routings", listSchema),
    ...errors,
  },
});

const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteReworkRouting",
  path: "/method/{methodId}/reworks/{reworkId}",
  tags: TAGS,
  summary: "Remove a rework routing",
  description: `Orders that copied this method keep it. Needs item_method:update. ${NOTE}`,
  middleware: WRITE,
  request: { params: oneParams },
  responses: {
    200: jsonResponse("The rework routings", listSchema),
    ...errors,
  },
});

const reworkRoutes = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(listRoute, async (c) => {
    const { methodId } = c.req.valid("param");
    return c.json({ reworks: await listReworks(db, methodId) }, 200);
  })
  .openapi(addRoute, async (c) => {
    const { methodId } = c.req.valid("param");
    const { acknowledgedWarnings, ...rework } = c.req.valid("json");
    await addRework({
      methodId,
      actorId: c.get("userId"),
      rework,
      acknowledgedWarnings,
    });
    return c.json({ reworks: await listReworks(db, methodId) }, 200);
  })
  .openapi(updateRoute, async (c) => {
    const { methodId, reworkId } = c.req.valid("param");
    const { acknowledgedWarnings, ...patch } = c.req.valid("json");
    await updateRework({
      methodId,
      reworkId,
      actorId: c.get("userId"),
      patch,
      acknowledgedWarnings,
    });
    return c.json({ reworks: await listReworks(db, methodId) }, 200);
  })
  .openapi(deleteRoute, async (c) => {
    const { methodId, reworkId } = c.req.valid("param");
    await deleteRework({ methodId, reworkId, actorId: c.get("userId") });
    return c.json({ reworks: await listReworks(db, methodId) }, 200);
  });

export default reworkRoutes;
