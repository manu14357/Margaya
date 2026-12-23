import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { taskCreateProbe } from "../inspection";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { requestLocale } from "../project-template/create";
import { memberRole } from "../record-file/service";
import { checkSignature, saveSignature } from "../signature/service";
import {
  preflightResponses,
  preflightResult,
  preflightResultSchema,
} from "../utils/posting/preflight";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  CHANGE_REQUEST_NOT_FOUND,
  type ChangeRequestRow,
  categoryAccess,
  changeItemAccess,
  changeRequestAccess,
} from "./access";
import {
  addChangeItem,
  removeChangeItem,
  updateChangeItem,
} from "./affected-items";
import {
  createCategory,
  deleteCategory,
  listCategories,
  renameCategory,
} from "./categories";
import { changeRequestDiff } from "./diff";
import { changeRequestImpact } from "./impact";
import { openWorkReach } from "./open-work";
import { requireItemsApp } from "./platform";
import {
  changeRequestDetail,
  changeRequestIdOfTask,
  listChangeRequests,
  type Rights,
} from "./queries";
import { releaseChangeRequest, releaseProblems } from "./release";
import {
  categoryListSchema,
  changeRequestListSchema,
  changeRequestSchema,
  deletedSchema,
  diffSchema,
  impactSchema,
  taskChangeRequestSchema,
} from "./response";
import {
  addChangeItemBody,
  categoryBody,
  categoryIdParam,
  changeItemIdParam,
  changeRequestIdParam,
  changeStageBody,
  createChangeRequestBody,
  deleteChangeRequestQuery,
  listChangeRequestsQuery,
  releaseBody,
  taskIdParam,
  updateChangeItemBody,
  updateChangeRequestBody,
  workspaceIdParam,
} from "./schema";
import {
  createChangeRequest,
  deleteChangeRequest,
  updateChangeRequest,
} from "./service";
import { changeStage } from "./stage-service";
import "./records";
import "./subscribers";

// Engineering change requests (tag "Change requests"), part of the Items
// app. A change request is a task in the Engineering changes project plus
// its number, stage, category, reason and affected items, each with a real
// draft (a draft method, a new revision or a new part). Engineering content
// changes only in draft; in review and approved it is frozen; approval is
// the task's approval request; release applies every draft at once. Every
// route runs the Items app gate after its permission check (403
// APP_DISABLED while the app is off). Someone who can't see the task's
// project gets 404.

const TAGS = ["Change requests"];
const APP_OFF = "the Items app is off (code APP_DISABLED)";

type Variables = BaseVariables & {
  workspaceId: string;
  projectId?: string;
  projectIds?: string[];
  changeRequest: ChangeRequestRow;
};

type Permissions = Parameters<typeof requireWorkspacePermission>[0];

function jsonBody<T>(schema: T) {
  return { required: true, content: { "application/json": { schema } } };
}

const inWorkspace = (permissions: Permissions) =>
  [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(permissions),
    requireItemsApp(),
  ] as const;

const onChange = (permissions: Permissions) =>
  [
    changeRequestAccess(),
    requireWorkspacePermission(permissions),
    requireItemsApp(),
  ] as const;

const onChangeItem = (permissions: Permissions) =>
  [
    changeItemAccess(),
    requireWorkspacePermission(permissions),
    requireItemsApp(),
  ] as const;

const onCategory = (permissions: Permissions) =>
  [
    categoryAccess(),
    requireWorkspacePermission(permissions),
    requireItemsApp(),
  ] as const;

const READ = { change_request: ["read"] };
const UPDATE = { change_request: ["update"] };
const RELEASE = { change_request: ["release"], item_method: ["release"] };
const MANAGE = { item_settings: ["manage"] };

async function rightsOf(c: Context): Promise<Rights> {
  const [update, release] = await Promise.all([
    hasWorkspacePermission(c, UPDATE),
    hasWorkspacePermission(c, RELEASE),
  ]);
  return { update, release };
}

async function detail(c: Context, id: string) {
  const found = await changeRequestDetail(id, await rightsOf(c));
  if (!found)
    throw new HTTPException(404, { message: CHANGE_REQUEST_NOT_FOUND });
  return found;
}

const notFound = errorResponse("Change request not found");
const frozen = errorResponse(
  "The change request is not in draft (code CHANGE_FROZEN), or it moved on since it was read (code STATUS_CONFLICT)",
);

// --- List and create ---------------------------------------------------------

const listRoute = createRoute({
  method: "get",
  operationId: "listChangeRequests",
  path: "/workspace/{workspaceId}",
  tags: TAGS,
  summary: "List change requests",
  description:
    "Open change requests by default (draft, in review, approved), newest first, with their first affected items. Filter by stage, category, an item they change, or text in the number or title. Needs change_request:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: workspaceIdParam, query: listChangeRequestsQuery },
  responses: {
    200: jsonResponse("The change requests", changeRequestListSchema),
    403: errorResponse(`Missing change_request:read, or ${APP_OFF}`),
  },
});

const createRouteDef = createRoute({
  method: "post",
  operationId: "createChangeRequest",
  path: "/workspace/{workspaceId}",
  tags: TAGS,
  summary: "Raise a change request",
  description:
    "Creates the task in the workspace's Engineering changes project (made from its template the first time) and the change request in draft, with the next CR- number. Items given are added at once, each with its draft. Needs change_request:create and task:create in that project.",
  middleware: [...inWorkspace({ change_request: ["create"] })] as const,
  request: {
    params: workspaceIdParam,
    body: jsonBody(createChangeRequestBody),
  },
  responses: {
    201: jsonResponse("The change request", changeRequestSchema),
    400: errorResponse("Unknown category, or an invalid item"),
    403: errorResponse(
      `Missing change_request:create, task:create in the Engineering changes project, or ${APP_OFF}`,
    ),
    404: errorResponse("An item was not found"),
    409: errorResponse("An item is a draft of a change request"),
  },
});

// --- One change request -------------------------------------------------------

const byTaskRoute = createRoute({
  method: "get",
  operationId: "getTaskChangeRequest",
  path: "/by-task/{taskId}",
  tags: TAGS,
  summary: "Get a task's change request",
  description:
    "The change request the task carries, or null for a plain task. Needs change_request:read.",
  middleware: [
    workspaceAccess.fromTaskId("taskId"),
    requireWorkspacePermission(READ),
    requireItemsApp(),
  ] as const,
  request: { params: taskIdParam },
  responses: {
    200: jsonResponse("The change request or null", taskChangeRequestSchema),
    403: errorResponse(`Missing change_request:read, or ${APP_OFF}`),
    404: errorResponse("Task not found"),
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getChangeRequest",
  path: "/{changeRequestId}",
  tags: TAGS,
  summary: "Get a change request",
  description:
    "The change request with its affected items and drafts, the approval state, the moves the caller may make now (allowedActions) and the release progress. Needs change_request:read.",
  middleware: [...onChange(READ)] as const,
  request: { params: changeRequestIdParam },
  responses: {
    200: jsonResponse("The change request", changeRequestSchema),
    403: errorResponse(`Missing change_request:read, or ${APP_OFF}`),
    404: notFound,
  },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateChangeRequest",
  path: "/{changeRequestId}",
  tags: TAGS,
  summary: "Update a change request",
  description:
    "Sets the category (until released) or the reason (in draft only). The title, description and people are the task's own fields. Needs change_request:update.",
  middleware: [...onChange(UPDATE)] as const,
  request: {
    params: changeRequestIdParam,
    body: jsonBody(updateChangeRequestBody),
  },
  responses: {
    200: jsonResponse("The change request", changeRequestSchema),
    400: errorResponse("Unknown category"),
    403: errorResponse(`Missing change_request:update, or ${APP_OFF}`),
    404: notFound,
    409: errorResponse("Released, or the reason is frozen in review"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteChangeRequest",
  path: "/{changeRequestId}",
  tags: TAGS,
  summary: "Delete a change request",
  description:
    "Only in draft or cancelled. Discards its draft methods and the revisions and new parts it made, then moves its task to the trash (keepTask=true keeps it as a plain task). Needs change_request:update.",
  middleware: [...onChange(UPDATE)] as const,
  request: { params: changeRequestIdParam, query: deleteChangeRequestQuery },
  responses: {
    200: jsonResponse("Deleted", deletedSchema),
    403: errorResponse(`Missing change_request:update, or ${APP_OFF}`),
    404: notFound,
    409: errorResponse(
      "In review, approved or released, or a new item it made is in use",
    ),
  },
});

const stageRoute = createRoute({
  method: "post",
  operationId: "changeChangeRequestStage",
  path: "/{changeRequestId}/stage",
  tags: TAGS,
  summary: "Move a change request to another stage",
  description:
    "submit (draft to in review: asks the named approvers, or, when the workspace has an approval policy for change requests, the policy's approvers; naming approvers then answers 422), back_to_draft, cancel or reopen. expectedStage is the stage the caller saw; another one answers 409 and changes nothing. Approved is reached only when the approval request the submit opened is approved; released only through the release route. Needs change_request:update.",
  middleware: [...onChange(UPDATE)] as const,
  request: { params: changeRequestIdParam, body: jsonBody(changeStageBody) },
  responses: {
    200: jsonResponse("The change request", changeRequestSchema),
    400: errorResponse("Invalid approvers"),
    403: errorResponse(`Missing change_request:update, or ${APP_OFF}`),
    404: notFound,
    409: errorResponse(
      "The stage moved on (code STATUS_CONFLICT), the move is not allowed now, or the task already has a pending approval",
    ),
    422: errorResponse(
      "No affected items (code NO_ITEMS), no approvers and no approval policy (code APPROVERS_REQUIRED), or approvers named while a policy applies (code APPROVAL_POLICY_APPLIES)",
    ),
  },
});

// --- Affected items -----------------------------------------------------------

const addItemRoute = createRoute({
  method: "post",
  operationId: "addChangeRequestItem",
  path: "/{changeRequestId}/items",
  tags: TAGS,
  summary: "Add an affected item",
  description:
    "version: a draft method of the item, copied from its active method. revision: the item's next revision, inactive until released, with a draft copy of its method. new_part: a new inactive item (optionally replacing itemId), with a draft method when it is made in-house. Draft only. Needs change_request:update.",
  middleware: [...onChange(UPDATE)] as const,
  request: { params: changeRequestIdParam, body: jsonBody(addChangeItemBody) },
  responses: {
    200: jsonResponse("The change request", changeRequestSchema),
    400: errorResponse("Missing item or new part fields"),
    403: errorResponse(`Missing change_request:update, or ${APP_OFF}`),
    404: errorResponse("Change request or item not found"),
    409: frozen,
  },
});

const updateItemRoute = createRoute({
  method: "patch",
  operationId: "updateChangeRequestItem",
  path: "/items/{changeItemId}",
  tags: TAGS,
  summary: "Update an affected item",
  description:
    "Switches between version and revision (the draft is made again), sets the cutover of a new part that replaces an item, or the note. Draft only. Needs change_request:update.",
  middleware: [...onChangeItem(UPDATE)] as const,
  request: { params: changeItemIdParam, body: jsonBody(updateChangeItemBody) },
  responses: {
    200: jsonResponse("The change request", changeRequestSchema),
    400: errorResponse("A field that does not apply to this item"),
    403: errorResponse(`Missing change_request:update, or ${APP_OFF}`),
    404: errorResponse("Affected item not found"),
    409: frozen,
  },
});

const removeItemRoute = createRoute({
  method: "delete",
  operationId: "removeChangeRequestItem",
  path: "/items/{changeItemId}",
  tags: TAGS,
  summary: "Remove an affected item",
  description:
    "Discards its draft method and the revision or new part it made. Draft only. Needs change_request:update.",
  middleware: [...onChangeItem(UPDATE)] as const,
  request: { params: changeItemIdParam },
  responses: {
    200: jsonResponse("The change request", changeRequestSchema),
    403: errorResponse(`Missing change_request:update, or ${APP_OFF}`),
    404: errorResponse("Affected item not found"),
    409: frozen,
  },
});

// --- Review --------------------------------------------------------------------

const diffRoute = createRoute({
  method: "get",
  operationId: "getChangeRequestDiff",
  path: "/{changeRequestId}/diff",
  tags: TAGS,
  summary: "Compare a change request's drafts",
  description:
    "Per affected item: BOM lines and operations of the draft against the method it replaces, the new item's attributes and properties against the item it follows, and record files. Never costs. Needs change_request:read and item_method:read.",
  middleware: [
    ...onChange({ change_request: ["read"], item_method: ["read"] }),
  ] as const,
  request: { params: changeRequestIdParam },
  responses: {
    200: jsonResponse("The differences", diffSchema),
    403: errorResponse(
      `Missing change_request:read or item_method:read, or ${APP_OFF}`,
    ),
    404: notFound,
  },
});

const impactRoute = createRoute({
  method: "get",
  operationId: "getChangeRequestImpact",
  path: "/{changeRequestId}/impact",
  tags: TAGS,
  summary: "Where a change request's items are used",
  description:
    "Per affected item: parent bills of materials, operations that use it as a tool, linked tasks, inspection checklists and other open change requests, plus the open work it lands on: open work orders that make or use it (work_order:read), purchase order lines still to come (purchase_order:read), sales order lines still to ship (sales_order:read) and stock on hand (stock:read), each only while its app is on. Quantities only, never prices. Uses in projects the caller can't see are left out. Needs change_request:read and item:read.",
  middleware: [
    ...onChange({ change_request: ["read"], item: ["read"] }),
  ] as const,
  request: { params: changeRequestIdParam },
  responses: {
    200: jsonResponse("The uses", impactSchema),
    403: errorResponse(
      `Missing change_request:read or item:read, or ${APP_OFF}`,
    ),
    404: notFound,
  },
});

// --- Release -------------------------------------------------------------------

const releaseCheckRoute = createRoute({
  method: "get",
  operationId: "checkChangeRequestRelease",
  path: "/{changeRequestId}/release/check",
  tags: TAGS,
  summary: "Check a change request's release",
  description:
    "The problems a release would meet, without writing: blocks (no items, a draft that is gone, an invalid cutover) and warnings to acknowledge (an unchanged draft, a method activated since the draft was made, a made part without a method, no cutover for a replaced item, the item in another open change request). Needs change_request:read.",
  middleware: [...onChange(READ)] as const,
  request: { params: changeRequestIdParam },
  responses: {
    200: jsonResponse("The problems", preflightResultSchema),
    403: errorResponse(`Missing change_request:read, or ${APP_OFF}`),
    404: notFound,
  },
});

const releaseRoute = createRoute({
  method: "post",
  operationId: "releaseChangeRequest",
  path: "/{changeRequestId}/release",
  tags: TAGS,
  summary: "Release a change request",
  description:
    "Applies every affected item in one transaction: new parts and revisions are released, each draft method is activated (the old active version is archived and parent lines follow), a new part that replaces an item records the cutover, and the stage becomes released. Only from approved (expectedStage). Warnings must be acknowledged by code. A repeat with the same idempotencyKey changes nothing. A summary PDF is kept with the change request when file storage is set up. Needs change_request:release and item_method:release.",
  middleware: [...onChange(RELEASE)] as const,
  request: { params: changeRequestIdParam, body: jsonBody(releaseBody) },
  responses: {
    200: jsonResponse(
      "Released",
      z
        .object({
          changeRequest: changeRequestSchema,
          replayed: z.boolean(),
          pdfStored: z.boolean().nullable().openapi({
            description:
              "Whether the summary PDF was kept; null on a replay. False when file storage is off.",
          }),
        })
        .openapi("ChangeRequestReleased"),
    ),
    400: errorResponse(
      "An electronic signature is needed (code SIGNATURE_REQUIRED) or its meaning is not released (SIGNATURE_MEANING)",
    ),
    403: errorResponse(
      `Missing change_request:release or item_method:release, or ${APP_OFF}, or the signature's password is wrong (SIGNATURE_INVALID) or the caller signs with an API key (SIGNATURE_SESSION_REQUIRED)`,
    ),
    404: notFound,
    ...preflightResponses,
    429: errorResponse("Too many signature attempts; wait a minute"),
  },
});

// --- Categories ----------------------------------------------------------------

const listCategoriesRoute = createRoute({
  method: "get",
  operationId: "listChangeRequestCategories",
  path: "/workspace/{workspaceId}/categories",
  tags: TAGS,
  summary: "List change request categories",
  description:
    "With how many change requests use each. Needs change_request:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: workspaceIdParam },
  responses: {
    200: jsonResponse("The categories", categoryListSchema),
    403: errorResponse(`Missing change_request:read, or ${APP_OFF}`),
  },
});

const createCategoryRoute = createRoute({
  method: "post",
  operationId: "createChangeRequestCategory",
  path: "/workspace/{workspaceId}/categories",
  tags: TAGS,
  summary: "Add a change request category",
  description: "Needs item_settings:manage.",
  middleware: [...inWorkspace(MANAGE)] as const,
  request: { params: workspaceIdParam, body: jsonBody(categoryBody) },
  responses: {
    200: jsonResponse("The categories", categoryListSchema),
    403: errorResponse(`Missing item_settings:manage, or ${APP_OFF}`),
    409: errorResponse("The name is taken, or the limit is reached"),
  },
});

const renameCategoryRoute = createRoute({
  method: "patch",
  operationId: "renameChangeRequestCategory",
  path: "/categories/{categoryId}",
  tags: TAGS,
  summary: "Rename a change request category",
  description: "Needs item_settings:manage.",
  middleware: [...onCategory(MANAGE)] as const,
  request: { params: categoryIdParam, body: jsonBody(categoryBody) },
  responses: {
    200: jsonResponse("The categories", categoryListSchema),
    403: errorResponse(`Missing item_settings:manage, or ${APP_OFF}`),
    404: errorResponse("Category not found"),
    409: errorResponse("The name is taken"),
  },
});

const deleteCategoryRoute = createRoute({
  method: "delete",
  operationId: "deleteChangeRequestCategory",
  path: "/categories/{categoryId}",
  tags: TAGS,
  summary: "Delete a change request category",
  description:
    "Change requests that used it keep no category. Needs item_settings:manage.",
  middleware: [...onCategory(MANAGE)] as const,
  request: { params: categoryIdParam },
  responses: {
    200: jsonResponse("The categories", categoryListSchema),
    403: errorResponse(`Missing item_settings:manage, or ${APP_OFF}`),
    404: errorResponse("Category not found"),
  },
});

const changeRequest = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const query = c.req.valid("query");
    return c.json(
      await listChangeRequests(
        c.get("workspaceId"),
        query,
        await requestHiddenProjectIds(c),
      ),
      200,
    );
  })
  .openapi(createRouteDef, async (c) => {
    const created = await createChangeRequest({
      workspaceId: c.get("workspaceId"),
      userId: c.get("userId"),
      locale: await requestLocale(c, undefined),
      canCreateLabels: await hasWorkspacePermission(c, { label: ["create"] }),
      probe: taskCreateProbe(c),
      body: c.req.valid("json"),
    });
    return c.json(await detail(c, created.id), 201);
  })
  .openapi(byTaskRoute, async (c) => {
    const id = await changeRequestIdOfTask(c.req.valid("param").taskId);
    return c.json({ changeRequest: id ? await detail(c, id) : null }, 200);
  })
  .openapi(getRoute, async (c) =>
    c.json(await detail(c, c.get("changeRequest").id), 200),
  )
  .openapi(updateRoute, async (c) => {
    const id = c.get("changeRequest").id;
    await updateChangeRequest({
      changeRequestId: id,
      userId: c.get("userId"),
      body: c.req.valid("json"),
    });
    return c.json(await detail(c, id), 200);
  })
  .openapi(deleteRoute, async (c) => {
    const result = await deleteChangeRequest({
      changeRequestId: c.get("changeRequest").id,
      userId: c.get("userId"),
      keepTask: c.req.valid("query").keepTask,
    });
    return c.json({ id: result.id, deleted: true as const }, 200);
  })
  .openapi(stageRoute, async (c) => {
    const id = c.get("changeRequest").id;
    const body = c.req.valid("json");
    await changeStage({
      changeRequestId: id,
      userId: c.get("userId"),
      action: body.action,
      expectedStage: body.expectedStage,
      approval: body.approval,
    });
    return c.json(await detail(c, id), 200);
  })
  .openapi(addItemRoute, async (c) => {
    const id = c.get("changeRequest").id;
    await addChangeItem({
      changeRequestId: id,
      userId: c.get("userId"),
      body: c.req.valid("json"),
    });
    return c.json(await detail(c, id), 200);
  })
  .openapi(updateItemRoute, async (c) => {
    const id = c.get("changeRequest").id;
    await updateChangeItem({
      changeRequestId: id,
      changeItemId: c.req.valid("param").changeItemId,
      userId: c.get("userId"),
      body: c.req.valid("json"),
    });
    return c.json(await detail(c, id), 200);
  })
  .openapi(removeItemRoute, async (c) => {
    const id = c.get("changeRequest").id;
    await removeChangeItem({
      changeRequestId: id,
      changeItemId: c.req.valid("param").changeItemId,
      userId: c.get("userId"),
    });
    return c.json(await detail(c, id), 200);
  })
  .openapi(diffRoute, async (c) =>
    c.json(
      await changeRequestDiff(c.get("changeRequest").id, {
        role: await memberRole(c.get("userId"), c.get("workspaceId")),
        hiddenProjectIds: new Set(await requestHiddenProjectIds(c)),
      }),
      200,
    ),
  )
  .openapi(impactRoute, async (c) =>
    c.json(
      await changeRequestImpact(
        c.get("changeRequest").id,
        c.get("workspaceId"),
        await requestHiddenProjectIds(c),
        await openWorkReach(c),
      ),
      200,
    ),
  )
  .openapi(releaseCheckRoute, async (c) => {
    const cr = c.get("changeRequest");
    return c.json(
      preflightResult(
        await releaseProblems(cr, await requestHiddenProjectIds(c)),
      ),
      200,
    );
  })
  .openapi(releaseRoute, async (c) => {
    const changeRequest = c.get("changeRequest");
    const id = changeRequest.id;
    const body = c.req.valid("json");
    // Verified before the release and stored in its transaction, so a
    // refused signature changes nothing and a released one is always signed.
    const approved = changeRequest.stage === "approved";
    const signature = approved
      ? await checkSignature(c, {
          workspaceId: changeRequest.workspaceId,
          kind: "change_request",
          recordType: "change_request",
          recordId: id,
          content: { changeRequestId: id },
          signature: body.signature,
          meanings: ["released"],
        })
      : null;
    const outcome = await releaseChangeRequest({
      changeRequestId: id,
      userId: c.get("userId"),
      expectedStage: body.expectedStage,
      acknowledgedWarnings: body.acknowledgedWarnings,
      idempotencyKey: body.idempotencyKey,
      hiddenProjectIds: await requestHiddenProjectIds(c),
      sign: async (tx, content) => {
        // Approved only a moment ago: the signature was not asked yet.
        if (!approved) {
          throw new HTTPException(409, {
            message: "This change request moved on. Reload and try again.",
          });
        }
        if (signature) await saveSignature(signature, tx, content);
      },
    });
    return c.json(
      {
        changeRequest: await detail(c, id),
        replayed: outcome.replayed,
        pdfStored: outcome.pdfStored,
      },
      200,
    );
  })
  .openapi(listCategoriesRoute, async (c) =>
    c.json(await listCategories(c.get("workspaceId")), 200),
  )
  .openapi(createCategoryRoute, async (c) => {
    const workspaceId = c.get("workspaceId");
    await createCategory({
      workspaceId,
      userId: c.get("userId"),
      name: c.req.valid("json").name,
    });
    return c.json(await listCategories(workspaceId), 200);
  })
  .openapi(renameCategoryRoute, async (c) => {
    const workspaceId = await renameCategory({
      categoryId: c.req.valid("param").categoryId,
      userId: c.get("userId"),
      name: c.req.valid("json").name,
    });
    return c.json(await listCategories(workspaceId), 200);
  })
  .openapi(deleteCategoryRoute, async (c) => {
    const workspaceId = await deleteCategory({
      categoryId: c.req.valid("param").categoryId,
      userId: c.get("userId"),
    });
    return c.json(await listCategories(workspaceId), 200);
  });

export default changeRequest;
