import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { hidingStock } from "../inventory/hidden-stock";
import { isInventoryAppOn } from "../inventory/platform";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { requestLocale } from "../project-template/create";
import { isSalesAppOn } from "../sales/platform";
import { requireServiceApp } from "../service/platform";
import { unitReader } from "../service-unit/queries";
import { preflightResponses } from "../utils/posting";
import {
  requireWorkspacePermission,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { closeReturn, decideLine, sendLineBack, undoDecision } from "./decide";
import { creditNoteForReturn, replacementForReturn } from "./documents";
import {
  authorizeReturn,
  cancelReturn,
  createReturn,
  deleteReturn,
  reopenReturn,
  reviseReturn,
  updateReturn,
} from "./edit";
import { hasReturns, listReturns, returnDetail } from "./queries";
import { receiveReturn } from "./receive";
import { loadRepairProject, type RepairProject } from "./repair";
import {
  deletedReturnSchema,
  returnDetailSchema,
  returnListSchema,
} from "./response";
import {
  authorizeReturnBody,
  cancelReturnBody,
  createReturnBody,
  decideReturnLineBody,
  listReturnsQuery,
  receiveReturnBody,
  returnLineParam,
  returnParam,
  sendBackBody,
  updateReturnBody,
  workspaceParam,
} from "./schema";
import { RETURN_NOT_FOUND } from "./types";
import "./pdf";
import "./records";

// Customer returns. Mounted at /service. Paths: /{workspaceId}/returns….
// Every route needs the Service app on (403 APP_DISABLED otherwise) and a
// service_return permission. Holds no prices.

const TAGS = ["Service"];
const APP_OFF = "the Service app is off in this workspace";

type Variables = BaseVariables & { workspaceId: string };

const access = (permission: Record<string, string[]>) =>
  [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(permission),
    requireServiceApp(),
  ] as const;
const READ = access({ service_return: ["read"] });
const UPDATE = access({ service_return: ["read", "update"] });

const body = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(`No workspace access, missing ${permission}, or ${APP_OFF}`);
const detail = jsonResponse("The return", returnDetailSchema);
const gone = errorResponse(RETURN_NOT_FOUND);
const stateConflict = errorResponse(
  "Not possible in the return's status (code STATUS_CONFLICT), or somebody else was first",
);

const listRoute = createRoute({
  method: "get",
  operationId: "listServiceReturns",
  path: "/{workspaceId}/returns",
  tags: TAGS,
  summary: "List customer returns",
  description:
    "Returns, newest first. Filters: text, customer and status. Needs service_return:read.",
  middleware: [...READ] as const,
  request: { params: workspaceParam, query: listReturnsQuery },
  responses: {
    200: jsonResponse("A page of returns", returnListSchema),
    400: errorResponse("An invalid filter or cursor"),
    403: denied("service_return:read"),
  },
});

const createReturnRoute = createRoute({
  method: "post",
  operationId: "createServiceReturn",
  path: "/{workspaceId}/returns",
  tags: TAGS,
  summary: "Write a customer return",
  description:
    "A draft with its own number. Each line is one of the customer's units, an item, or text. A customer who is not in use is refused (422), one on hold warns (409). Needs service_return:create.",
  middleware: [...access({ service_return: ["create"] })] as const,
  request: { params: workspaceParam, body: body(createReturnBody) },
  responses: {
    201: detail,
    400: errorResponse("An invalid line, contact, order or site"),
    403: denied("service_return:create"),
    404: errorResponse("Customer not found"),
    ...preflightResponses,
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getServiceReturn",
  path: "/{workspaceId}/returns/{returnId}",
  tags: TAGS,
  summary: "Get a customer return",
  description:
    "One return with its lines, what is still on hold in stock, its repair jobs and stock documents, each only for callers who may read them. Needs service_return:read.",
  middleware: [...READ] as const,
  request: { params: returnParam },
  responses: { 200: detail, 403: denied("service_return:read"), 404: gone },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateServiceReturn",
  path: "/{workspaceId}/returns/{returnId}",
  tags: TAGS,
  summary: "Change a customer return",
  description:
    "Changes the fields sent; null clears one. The lines and the order change only while it is a draft. Needs service_return:update.",
  middleware: [...UPDATE] as const,
  request: { params: returnParam, body: body(updateReturnBody) },
  responses: {
    200: detail,
    400: errorResponse("An invalid line, contact, order or site"),
    403: denied("service_return:update"),
    404: gone,
    409: stateConflict,
  },
});

const step = (input: {
  operationId: string;
  summary: string;
  description: string;
}) => ({
  method: "post" as const,
  operationId: input.operationId,
  tags: TAGS,
  summary: input.summary,
  description: `${input.description} Needs service_return:update.`,
  middleware: [...UPDATE],
});

const authorizeRoute = createRoute({
  ...step({
    operationId: "authorizeServiceReturn",
    summary: "Authorize a return",
    description:
      "The customer may send the goods now; the lines are fixed. Refused (422) without lines, for a customer on hold or not in use, and for more than the sales order shipped.",
  }),
  path: "/{workspaceId}/returns/{returnId}/authorize",
  request: { params: returnParam, body: body(authorizeReturnBody) },
  responses: {
    200: detail,
    403: denied("service_return:update"),
    404: gone,
    ...preflightResponses,
  },
});

const reviseRoute = createRoute({
  ...step({
    operationId: "reviseServiceReturn",
    summary: "Change an authorized return back to a draft",
    description: "Only while nothing came in.",
  }),
  path: "/{workspaceId}/returns/{returnId}/revise",
  request: { params: returnParam },
  responses: {
    200: detail,
    403: denied("service_return:update"),
    404: gone,
    409: stateConflict,
  },
});

const receiveRoute = createRoute({
  ...step({
    operationId: "receiveServiceReturn",
    summary: "Receive returned goods",
    description:
      "Books what came in, all or a part, as an inventory receipt. With the Inventory app on the goods go on hold in stock, which needs stock:move; a line for repair stays out of stock and gets a service job, which needs service_job:create. More than was authorized is refused (422).",
  }),
  path: "/{workspaceId}/returns/{returnId}/receive",
  request: { params: returnParam, body: body(receiveReturnBody) },
  responses: {
    200: detail,
    400: errorResponse("An invalid quantity, site, location or lot"),
    403: denied("service_return:update, stock:move or service_job:create"),
    404: errorResponse("Return, line or project not found"),
    ...preflightResponses,
  },
});

const decideRoute = createRoute({
  ...step({
    operationId: "decideServiceReturnLine",
    summary: "Decide what happens with returned goods",
    description:
      "One decision per line that came in. Goods on hold in stock move with a stock document; voiding that opens the decision again. Back to stock needs stock:move, scrap stock:adjust, a repair service_job:create.",
  }),
  path: "/{workspaceId}/returns/{returnId}/lines/{lineId}/decide",
  request: { params: returnLineParam, body: body(decideReturnLineBody) },
  responses: {
    200: detail,
    400: errorResponse("Where the goods go is missing, or an invalid location"),
    403: denied(
      "service_return:update, stock:move, stock:adjust or service_job:create",
    ),
    404: errorResponse("Return, line or project not found"),
    ...preflightResponses,
  },
});

const sendBackRoute = createRoute({
  ...step({
    operationId: "sendServiceReturnLineBack",
    summary: "Send a repaired product back to the customer",
    description:
      "Puts its unit back in service. Goods on hold in stock leave with a shipment, which needs stock:move.",
  }),
  path: "/{workspaceId}/returns/{returnId}/lines/{lineId}/send-back",
  request: { params: returnLineParam, body: body(sendBackBody) },
  responses: {
    200: detail,
    403: denied("service_return:update or stock:move"),
    404: errorResponse("Return or line not found"),
    ...preflightResponses,
  },
});

const undoRoute = createRoute({
  ...step({
    operationId: "undoServiceReturnDecision",
    summary: "Take a decision back",
    description:
      "Refused (409) while its repair job is open, or while goods moved: their stock document is voided instead.",
  }),
  path: "/{workspaceId}/returns/{returnId}/lines/{lineId}/undo-decision",
  request: { params: returnLineParam },
  responses: {
    200: detail,
    403: denied("service_return:update"),
    404: errorResponse("Return or line not found"),
    409: stateConflict,
  },
});

const documentBody = z
  .object({ idempotencyKey: z.string().min(8).max(200).optional() })
  .openapi("ServiceReturnDocumentRequest");
const madeSchema = z
  .object({ id: z.string(), number: z.string() })
  .openapi("ServiceReturnDocument");

const creditNoteRoute = createRoute({
  ...step({
    operationId: "makeServiceReturnCreditNote",
    summary: "Make a credit note from a return",
    description:
      "A draft credit note in Sales for the lines decided Credit, at the order's price (else the customer's). Asked again while it stands, it answers the same one. Also needs sales_invoice:create and sales_price:read.",
  }),
  path: "/{workspaceId}/returns/{returnId}/credit-note",
  request: { params: returnParam, body: body(documentBody) },
  responses: {
    200: jsonResponse("The credit note", madeSchema),
    403: denied(
      "service_return:update, sales_invoice:create or sales_price:read",
    ),
    404: gone,
    409: stateConflict,
    422: errorResponse("No line is decided Credit"),
  },
});

const replacementRoute = createRoute({
  ...step({
    operationId: "makeServiceReturnReplacementOrder",
    summary: "Make a replacement order from a return",
    description:
      "A sales order at no charge for the lines decided Replace. Asked again while it stands, it answers the same one. Also needs sales_order:create.",
  }),
  path: "/{workspaceId}/returns/{returnId}/replacement-order",
  request: { params: returnParam, body: body(documentBody) },
  responses: {
    200: jsonResponse("The replacement order", madeSchema),
    403: denied("service_return:update or sales_order:create"),
    404: gone,
    409: stateConflict,
    422: errorResponse("No line is decided Replace"),
  },
});

const closeRoute = createRoute({
  ...step({
    operationId: "closeServiceReturn",
    summary: "Close a return",
    description:
      "Everything that came in must be decided, and nothing left on hold in stock.",
  }),
  path: "/{workspaceId}/returns/{returnId}/close",
  request: { params: returnParam },
  responses: {
    200: detail,
    403: denied("service_return:update"),
    404: gone,
    409: stateConflict,
    422: errorResponse("A line is not decided, or goods are still on hold"),
  },
});

const reopenRoute = createRoute({
  ...step({
    operationId: "reopenServiceReturn",
    summary: "Open a closed return again",
    description: "Decisions can be taken back then, and more can come in.",
  }),
  path: "/{workspaceId}/returns/{returnId}/reopen",
  request: { params: returnParam },
  responses: {
    200: detail,
    403: denied("service_return:update"),
    404: gone,
    409: stateConflict,
  },
});

const cancelRoute = createRoute({
  ...step({
    operationId: "cancelServiceReturn",
    summary: "Cancel a return",
    description: "With a reason, while nothing came in.",
  }),
  path: "/{workspaceId}/returns/{returnId}/cancel",
  request: { params: returnParam, body: body(cancelReturnBody) },
  responses: {
    200: detail,
    400: errorResponse("No reason"),
    403: denied("service_return:update"),
    404: gone,
    409: stateConflict,
  },
});

const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteServiceReturn",
  path: "/{workspaceId}/returns/{returnId}",
  tags: TAGS,
  summary: "Delete a draft return",
  description:
    "Only a draft nothing was ever received on, with its files and history. Needs service_return:delete.",
  middleware: [...access({ service_return: ["delete"] })] as const,
  request: { params: returnParam },
  responses: {
    200: jsonResponse("The return was deleted", deletedReturnSchema),
    403: denied("service_return:delete"),
    404: gone,
    409: stateConflict,
  },
});

const who = (c: Context) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
});
const read = async (c: Context, returnId: string) =>
  returnDetail(await unitReader(c), returnId);

async function need(
  c: Context,
  permission: Record<string, string[]>,
  message: string,
) {
  if (!(await workspacePermissionChecker(c))(permission)) {
    throw new HTTPException(403, { message });
  }
}

/** A credit note or an order is made in Sales, which must be on. */
async function needSales(c: Context) {
  if (!(await isSalesAppOn(who(c).workspaceId))) {
    throw new HTTPException(403, {
      message: "Turn on the Sales app to make credit notes and orders",
    });
  }
}

/** Goods that move in stock need the stock right, with Inventory on. */
async function needStock(c: Context, action: "move" | "adjust") {
  if (!(await isInventoryAppOn(who(c).workspaceId))) return;
  await need(
    c,
    { stock: [action] },
    `This moves stock, which needs stock:${action}`,
  );
}

/** Checks the right to make a repair job and where it goes. */
async function repairProject(
  c: Context,
  projectId: string | undefined,
): Promise<RepairProject> {
  await need(
    c,
    { service_job: ["create"] },
    "A repair makes a service job, which needs service_job:create",
  );
  const { hiddenProjectIds } = await unitReader(c);
  return loadRepairProject({ ...who(c), projectId, hiddenProjectIds });
}

/** An order is named only by someone who can open it. */
async function needOrder(c: Context, orderId: string | null | undefined) {
  if (!orderId) return;
  await need(
    c,
    { sales_order: ["read"] },
    "Naming the order needs sales_order:read",
  );
}

const returns = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const { workspaceId } = who(c);
    const page = await listReturns(workspaceId, c.req.valid("query"));
    return c.json(
      {
        ...page,
        hasAny: page.returns.length > 0 || (await hasReturns(workspaceId)),
      },
      200,
    );
  })
  .openapi(createReturnRoute, async (c) => {
    const input = c.req.valid("json");
    await needOrder(c, input.orderId);
    const returnId = await createReturn({ ...input, ...who(c) });
    return c.json(await read(c, returnId), 201);
  })
  .openapi(getRoute, async (c) =>
    c.json(await read(c, c.req.valid("param").returnId), 200),
  )
  .openapi(updateRoute, async (c) => {
    const { returnId } = c.req.valid("param");
    const patch = c.req.valid("json");
    await needOrder(c, patch.orderId);
    await updateReturn({ ...who(c), returnId }, patch);
    return c.json(await read(c, returnId), 200);
  })
  .openapi(authorizeRoute, async (c) => {
    const { returnId } = c.req.valid("param");
    await authorizeReturn({
      ...who(c),
      returnId,
      ...c.req.valid("json"),
      mayOverride: (await workspacePermissionChecker(c))({
        service_return: ["delete"],
      }),
    });
    return c.json(await read(c, returnId), 200);
  })
  .openapi(reviseRoute, async (c) => {
    const { returnId } = c.req.valid("param");
    await reviseReturn({ ...who(c), returnId });
    return c.json(await read(c, returnId), 200);
  })
  .openapi(receiveRoute, async (c) => {
    const { returnId } = c.req.valid("param");
    const { jobProjectId, ...input } = c.req.valid("json");
    if (input.lines.some((line) => line.to === "hold")) {
      await needStock(c, "move");
    }
    const repair = input.lines.some((line) => line.to === "repair")
      ? await repairProject(c, jobProjectId)
      : null;
    await receiveReturn({ ...input, ...who(c), returnId, repair });
    return c.json(await read(c, returnId), 200);
  })
  .openapi(decideRoute, async (c) => {
    const { returnId, lineId } = c.req.valid("param");
    const { jobProjectId, ...input } = c.req.valid("json");
    const { disposition, goods } = input;
    if (disposition === "scrap" || goods === "scrap") {
      await needStock(c, "adjust");
    } else if (disposition !== "repair") {
      await needStock(c, "move");
    }
    const repair =
      disposition === "repair" ? await repairProject(c, jobProjectId) : null;
    await hidingStock(c, () =>
      decideLine({ ...input, ...who(c), returnId, lineId, repair }),
    );
    return c.json(await read(c, returnId), 200);
  })
  .openapi(sendBackRoute, async (c) => {
    const { returnId, lineId } = c.req.valid("param");
    await needStock(c, "move");
    await hidingStock(c, () =>
      sendLineBack({ ...c.req.valid("json"), ...who(c), returnId, lineId }),
    );
    return c.json(await read(c, returnId), 200);
  })
  .openapi(undoRoute, async (c) => {
    const { returnId, lineId } = c.req.valid("param");
    await undoDecision({ ...who(c), returnId, lineId });
    return c.json(await read(c, returnId), 200);
  })
  .openapi(closeRoute, async (c) => {
    const { returnId } = c.req.valid("param");
    await closeReturn({ ...who(c), returnId });
    return c.json(await read(c, returnId), 200);
  })
  .openapi(reopenRoute, async (c) => {
    const { returnId } = c.req.valid("param");
    await reopenReturn({ ...who(c), returnId });
    return c.json(await read(c, returnId), 200);
  })
  .openapi(cancelRoute, async (c) => {
    const { returnId } = c.req.valid("param");
    await cancelReturn({ ...who(c), returnId }, c.req.valid("json").reason);
    return c.json(await read(c, returnId), 200);
  })
  .openapi(deleteRoute, async (c) => {
    const { returnId } = c.req.valid("param");
    await deleteReturn({ ...who(c), returnId });
    return c.json({ id: returnId }, 200);
  })
  .openapi(creditNoteRoute, async (c) => {
    const { returnId } = c.req.valid("param");
    await needSales(c);
    await need(
      c,
      { sales_invoice: ["create"], sales_price: ["read"] },
      "Your role can't make invoices or see prices",
    );
    const made = await creditNoteForReturn({
      ...who(c),
      returnId,
      ...c.req.valid("json"),
      locale: await requestLocale(c, undefined),
    });
    return c.json(made, 200);
  })
  .openapi(replacementRoute, async (c) => {
    const { returnId } = c.req.valid("param");
    await needSales(c);
    await need(
      c,
      { sales_order: ["create"] },
      "Your role can't make sales orders",
    );
    const made = await replacementForReturn({
      ...who(c),
      returnId,
      ...c.req.valid("json"),
    });
    return c.json(made, 200);
  });

export default returns;
