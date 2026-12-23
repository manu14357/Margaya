import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { userLocale } from "../pdf/service";
import { requestHiddenProjectIds } from "../project/visibility";
import { maySeeSalesPrices, requireSalesApp } from "../sales/platform";
import { requireServiceApp } from "../service/platform";
import { assertProjectPermission } from "../utils/project-permission-probe";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { invoiceContractNow } from "./billing";
import {
  cancelContract,
  createContract,
  deleteContract,
  feeNeedsInvoiceRight,
  renewContract,
  restartContract,
  updateContract,
} from "./contracts";
import { contractDetail, listContracts } from "./queries";
import "./records";
import {
  contractDetailSchema,
  contractInvoiceSchema,
  contractListSchema,
} from "./response";
import {
  cancelContractBody,
  contractInvoiceBody,
  contractParam,
  createContractBody,
  listContractsQuery,
  renewContractBody,
  updateContractBody,
  workspaceParam,
} from "./schema";
import { CONTRACT_NOT_FOUND } from "./service";

// Service and project contracts. Mounted at /service through the Service
// router. Paths: /{workspaceId}/contracts…. Every route needs the Service
// app on and a service_contract permission; the rate also needs
// sales_price:read.

const TAGS = ["Service"];
const APP_OFF = "the Service app is off in this workspace";

type Variables = BaseVariables & { workspaceId: string };

const access = (permission: Record<string, string[]>) =>
  [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(permission),
    requireServiceApp(),
  ] as const;
const READ = access({ service_contract: ["read"] });
const CREATE = access({ service_contract: ["create"] });
const UPDATE = access({ service_contract: ["read", "update"] });
const DELETE = access({ service_contract: ["delete"] });

const body = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(`No workspace access, missing ${permission}, or ${APP_OFF}`);
const detail = jsonResponse("The contract", contractDetailSchema);
const gone = errorResponse(CONTRACT_NOT_FOUND);

const listRoute = createRoute({
  method: "get",
  operationId: "listServiceContracts",
  path: "/{workspaceId}/contracts",
  tags: TAGS,
  summary: "List service contracts",
  description:
    "Contracts with customers, those ending first at the top, with the visits and hours used so far. The fee, the contract's value and what was invoiced so far are null without sales_price:read. Needs service_contract:read.",
  middleware: [...READ] as const,
  request: { params: workspaceParam, query: listContractsQuery },
  responses: {
    200: jsonResponse("A page of contracts", contractListSchema),
    403: denied("service_contract:read"),
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getServiceContract",
  path: "/{workspaceId}/contracts/{contractId}",
  tags: TAGS,
  summary: "Get a service contract",
  description:
    "The contract with what it covers, what is used and the jobs it covered, and its fee: the periods still to invoice and the invoices made. The rate and the fee are null without sales_price:read.",
  middleware: [...READ] as const,
  request: { params: contractParam },
  responses: {
    200: detail,
    403: denied("service_contract:read"),
    404: gone,
  },
});

const createContractRoute = createRoute({
  method: "post",
  operationId: "createServiceContract",
  path: "/{workspaceId}/contracts",
  tags: TAGS,
  summary: "Create a service contract",
  description:
    "A contract with one customer: its dates, what it covers, how soon you respond and what is included. Needs service_contract:create; a rate or a fee also needs sales_price:read, and a fee sales_invoice:create.",
  middleware: [...CREATE] as const,
  request: { params: workspaceParam, body: body(createContractBody) },
  responses: {
    201: detail,
    400: errorResponse("An invalid field, unit or address"),
    403: denied("service_contract:create"),
    404: errorResponse("Unknown customer or project"),
  },
});

const updateContractRoute = createRoute({
  method: "patch",
  operationId: "updateServiceContract",
  path: "/{workspaceId}/contracts/{contractId}",
  tags: TAGS,
  summary: "Change a service contract",
  description:
    "Only the fields sent change. Units and addresses sent replace the ones listed. Needs service_contract:update; a rate or a fee also needs sales_price:read, and changing the fee sales_invoice:create.",
  middleware: [...UPDATE] as const,
  request: { params: contractParam, body: body(updateContractBody) },
  responses: {
    200: detail,
    400: errorResponse("An invalid field, unit or address"),
    403: denied("service_contract:update"),
    404: gone,
    409: errorResponse("The contract is cancelled"),
  },
});

const renewRoute = createRoute({
  method: "post",
  operationId: "renewServiceContract",
  path: "/{workspaceId}/contracts/{contractId}/renew",
  tags: TAGS,
  summary: "Renew a service contract",
  description:
    "A new term from the day after the current end to the date given. Visits and hours count again from the new start. Needs service_contract:update.",
  middleware: [...UPDATE] as const,
  request: { params: contractParam, body: body(renewContractBody) },
  responses: {
    200: detail,
    400: errorResponse("The new end is not after the current one"),
    403: denied("service_contract:update"),
    404: gone,
    409: errorResponse("Cancelled, or without an end date"),
  },
});

const cancelRoute = createRoute({
  method: "post",
  operationId: "cancelServiceContract",
  path: "/{workspaceId}/contracts/{contractId}/cancel",
  tags: TAGS,
  summary: "Cancel a service contract",
  description:
    "It covers no new work from now on; jobs it covered keep it. Needs service_contract:update.",
  middleware: [...UPDATE] as const,
  request: { params: contractParam, body: body(cancelContractBody) },
  responses: {
    200: detail,
    400: errorResponse("No reason"),
    403: denied("service_contract:update"),
    404: gone,
    409: errorResponse("Cancelled already"),
  },
});

const restartRoute = createRoute({
  method: "post",
  operationId: "restartServiceContract",
  path: "/{workspaceId}/contracts/{contractId}/restart",
  tags: TAGS,
  summary: "Start a cancelled contract again",
  description: "Needs service_contract:update.",
  middleware: [...UPDATE] as const,
  request: { params: contractParam },
  responses: {
    200: detail,
    403: denied("service_contract:update"),
    404: gone,
    409: errorResponse("Not cancelled"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteServiceContract",
  path: "/{workspaceId}/contracts/{contractId}",
  tags: TAGS,
  summary: "Delete a service contract",
  description:
    "Only a contract no job ever named; others are cancelled. Needs service_contract:delete.",
  middleware: [...DELETE] as const,
  request: { params: contractParam },
  responses: {
    204: { description: "Deleted" },
    403: denied("service_contract:delete"),
    404: gone,
    409: errorResponse("Jobs were covered by it"),
  },
});

const invoiceRoute = createRoute({
  method: "post",
  operationId: "invoiceServiceContract",
  path: "/{workspaceId}/contracts/{contractId}/invoice",
  tags: TAGS,
  summary: "Invoice a contract's next period now",
  description:
    "Drafts the invoice of the fee's next period at once, whatever its day, and moves the next billing day on by one period. The hourly watch does the same for periods whose day has come. The draft is a proposal a person checks and sends. Needs service_contract:update, sales_invoice:create and sales_price:read, with the Sales app on.",
  middleware: [
    ...UPDATE,
    requireWorkspacePermission({
      sales_invoice: ["create"],
      sales_price: ["read"],
    }),
    requireSalesApp(),
  ] as const,
  request: { params: contractParam, body: body(contractInvoiceBody) },
  responses: {
    200: jsonResponse("The draft invoice", contractInvoiceSchema),
    403: errorResponse(
      "No workspace access, missing service_contract:update, sales_invoice:create or sales_price:read, or the Service or Sales app is off",
    ),
    404: gone,
    409: errorResponse("The contract is cancelled"),
    422: errorResponse(
      "No fee, every period invoiced, or a customer that can't be billed",
    ),
  },
});

async function reader(c: Context) {
  const [hiddenProjectIds, can] = await Promise.all([
    requestHiddenProjectIds(c),
    workspacePermissionChecker(c),
  ]);
  return { workspaceId: c.get("workspaceId") as string, hiddenProjectIds, can };
}

/** Naming a rate needs the right to see one. */
async function assertMayPrice(c: Context, names: boolean) {
  if (names && !(await maySeeSalesPrices(c))) {
    throw new HTTPException(403, {
      message: "Your role can't see or set prices",
    });
  }
}

const mayInvoice = (c: Context) =>
  hasWorkspacePermission(c, { sales_invoice: ["create"] });

/** A project the caller can't see is not named on a contract: 404. */
async function assertSeesProject(
  c: Context,
  projectId: string | null | undefined,
) {
  if (!projectId) return;
  await assertProjectPermission(
    c,
    projectId,
    { service_contract: ["read"] },
    {
      notFound: "Project not found",
      forbidden: "Your role can't use this project",
    },
  );
}

const callOf = (c: Context, contractId: string) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
  contractId,
});

const serviceContract = apiRouter<Variables>()
  .openapi(listRoute, async (c) =>
    c.json(await listContracts(await reader(c), c.req.valid("query")), 200),
  )
  .openapi(getRoute, async (c) =>
    c.json(
      await contractDetail(await reader(c), c.req.valid("param").contractId),
      200,
    ),
  )
  .openapi(createContractRoute, async (c) => {
    const { idempotencyKey, customerId, startsOn, name, ...fields } =
      c.req.valid("json");
    await assertMayPrice(c, fields.contractRate != null || fields.fee != null);
    if (fields.fee != null && !(await mayInvoice(c))) {
      throw feeNeedsInvoiceRight();
    }
    await assertSeesProject(c, fields.projectId);
    const { id } = await createContract({
      workspaceId: c.get("workspaceId"),
      userId: c.get("userId"),
      customerId,
      name,
      startsOn,
      fields,
      idempotencyKey,
    });
    return c.json(await contractDetail(await reader(c), id), 201);
  })
  .openapi(updateContractRoute, async (c) => {
    const { contractId } = c.req.valid("param");
    const fields = c.req.valid("json");
    await assertMayPrice(
      c,
      fields.contractRate !== undefined || fields.fee !== undefined,
    );
    await assertSeesProject(c, fields.projectId);
    await updateContract({
      ...callOf(c, contractId),
      fields,
      mayInvoice: await mayInvoice(c),
    });
    return c.json(await contractDetail(await reader(c), contractId), 200);
  })
  .openapi(renewRoute, async (c) => {
    const { contractId } = c.req.valid("param");
    await renewContract({ ...callOf(c, contractId), ...c.req.valid("json") });
    return c.json(await contractDetail(await reader(c), contractId), 200);
  })
  .openapi(cancelRoute, async (c) => {
    const { contractId } = c.req.valid("param");
    await cancelContract({ ...callOf(c, contractId), ...c.req.valid("json") });
    return c.json(await contractDetail(await reader(c), contractId), 200);
  })
  .openapi(restartRoute, async (c) => {
    const { contractId } = c.req.valid("param");
    await restartContract(callOf(c, contractId));
    return c.json(await contractDetail(await reader(c), contractId), 200);
  })
  .openapi(invoiceRoute, async (c) => {
    const { contractId } = c.req.valid("param");
    const userId = c.get("userId");
    return c.json(
      await invoiceContractNow({
        ...callOf(c, contractId),
        locale: await userLocale(userId),
        idempotencyKey: c.req.valid("json").idempotencyKey ?? null,
      }),
      200,
    );
  })
  .openapi(deleteRoute, async (c) => {
    await deleteContract(callOf(c, c.req.valid("param").contractId));
    return c.body(null, 204);
  });

export default serviceContract;
