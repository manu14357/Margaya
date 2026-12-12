import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { createRoute, errorResponse, jsonResponse } from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { maySeeSalesPrices } from "../sales/platform";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { preflightResponses } from "../utils/posting";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { enabledWorkspaceApps } from "../workspace-app/gate";
import { importCustomers } from "./csv";
import {
  CUSTOMER_IN_USE,
  createCustomer,
  customerDetail,
  customerTypes,
  deleteCustomer,
  listCustomers,
  setCustomerStatus,
  updateCustomer,
} from "./customers";
import {
  CUSTOMER_DOCUMENT_KINDS,
  type CustomerDocumentKind,
  customerDocuments,
} from "./documents";
import {
  addAddress,
  addContact,
  insertAddress,
  insertContact,
  listPartNumbers,
  removeAddress,
  removeContact,
  removePartNumber,
  setPartNumber,
  updateAddress,
  updateContact,
} from "./parts";
import { requireCustomers } from "./platform";
import { assertMayChooseCustomerList } from "./price-access";
import { priceRoutes } from "./price-routes";
import {
  customerAddressSchema,
  customerContactSchema,
  customerDetailSchema,
  customerDocumentsSchema,
  customerImportReportSchema,
  customerListSchema,
  customerPartNumberListSchema,
  customerPartNumberSchema,
  customerTypesSchema,
  deletedSchema,
} from "./response";
import {
  access,
  customerRouter,
  denied,
  invalid,
  json,
  TAGS,
} from "./route-parts";
import {
  addressParam,
  contactParam,
  createAddressBody,
  createContactBody,
  createCustomerBody,
  customerItemParam,
  customerParam,
  customerStatusBody,
  importCustomersBody,
  itemPartNumbersQuery,
  listCustomersQuery,
  listPartNumbersQuery,
  setPartNumberBody,
  updateAddressBody,
  updateContactBody,
  updateCustomerBody,
  workspaceParam,
} from "./schema";
import { CUSTOMER_NOT_FOUND, loadCustomer } from "./service";
import { MAX_IMPORT_BYTES } from "./types";
import "./records";

// Customers, their contacts, addresses and own part numbers, price lists and
// the files shared with them. Mounted at /customers; open while the Sales or
// the Service app is on.

const gone = errorResponse(CUSTOMER_NOT_FOUND);

const listRoute = createRoute({
  method: "get",
  operationId: "listCustomers",
  path: "/{workspaceId}/customers",
  tags: TAGS,
  summary: "List customers",
  description:
    "Customers by name, 50 a page by default, with the primary contact. Filters: text (name, number, email, contact, external reference), status, type and owner. Holds no prices. Needs customer:read.",
  middleware: access({ customer: ["read"] }),
  request: { params: workspaceParam, query: listCustomersQuery },
  responses: {
    200: jsonResponse("A page of customers", customerListSchema),
    400: errorResponse("An invalid filter or cursor"),
    403: denied("customer:read"),
  },
});

const typesRoute = createRoute({
  method: "get",
  operationId: "listCustomerTypes",
  path: "/{workspaceId}/customers/types",
  tags: TAGS,
  summary: "List the customer types in use",
  description:
    "Every label customers carry, with how many have it. Needs customer:read.",
  middleware: access({ customer: ["read"] }),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The types", customerTypesSchema),
    403: denied("customer:read"),
  },
});

const createCustomerRoute = createRoute({
  method: "post",
  operationId: "createCustomer",
  path: "/{workspaceId}/customers",
  tags: TAGS,
  summary: "Create a customer",
  description:
    "Adds a customer with the next number, and its first contact and address when given. A name already used is refused (422); one that looks like a customer already there (name, tax ID, web address or email) warns first (409). Needs customer:create.",
  middleware: access({ customer: ["create"] }),
  request: { params: workspaceParam, body: json(createCustomerBody) },
  responses: {
    200: jsonResponse("The new customer", customerDetailSchema),
    400: invalid,
    403: denied("customer:create"),
    ...preflightResponses,
  },
});

const importRoute = createRoute({
  method: "post",
  operationId: "importCustomers",
  path: "/{workspaceId}/customers/import",
  tags: TAGS,
  summary: "Import customers from CSV",
  description:
    "Columns as the list export. A row matches a customer by number, else by name. Customers already there are left alone unless existing is update; the report lists every difference either way. The whole file is checked first and nothing is written while any row has a problem; dryRun only reports. The status, contacts and addresses of a customer already there are never changed. Needs customer:create and customer:update.",
  middleware: [
    workspaceAccess.fromParam(),
    boundedRequestBody(MAX_IMPORT_BYTES * 2 + 4096),
    requireWorkspacePermission({ customer: ["create", "update"] }),
    requireCustomers(),
  ] as const,
  request: { params: workspaceParam, body: json(importCustomersBody) },
  responses: {
    200: jsonResponse(
      "What was, or would be, written",
      customerImportReportSchema,
    ),
    403: denied("customer:create or customer:update"),
    413: errorResponse("The file is too large"),
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getCustomer",
  path: "/{workspaceId}/customers/{customerId}",
  tags: TAGS,
  summary: "Get a customer",
  description:
    "A customer with its contacts and addresses. Holds no prices; its price list is named only with sales_price:read. Needs customer:read.",
  middleware: access({ customer: ["read"] }),
  request: { params: customerParam },
  responses: {
    200: jsonResponse("The customer", customerDetailSchema),
    403: denied("customer:read"),
    404: gone,
  },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateCustomer",
  path: "/{workspaceId}/customers/{customerId}",
  tags: TAGS,
  summary: "Update a customer",
  description:
    "Changes the fields sent. Documents already made keep what they have. Needs customer:update, and sales_price:update to give the customer another price list.",
  middleware: access({ customer: ["update"] }),
  request: { params: customerParam, body: json(updateCustomerBody) },
  responses: {
    200: jsonResponse("The customer", customerDetailSchema),
    400: invalid,
    403: denied("customer:update"),
    404: gone,
    ...preflightResponses,
  },
});

const statusRoute = createRoute({
  method: "post",
  operationId: "setCustomerStatus",
  path: "/{workspaceId}/customers/{customerId}/status",
  tags: TAGS,
  summary: "Change a customer's status",
  description:
    "inactive stops new documents. on_hold warns on drafts and stops confirming and shipping. The note is kept in the history. Needs customer:update.",
  middleware: access({ customer: ["update"] }),
  request: { params: customerParam, body: json(customerStatusBody) },
  responses: {
    200: jsonResponse("The customer", customerDetailSchema),
    403: denied("customer:update"),
    404: gone,
  },
});

const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteCustomer",
  path: "/{workspaceId}/customers/{customerId}",
  tags: TAGS,
  summary: "Delete a customer",
  description:
    "Deletes a customer no document, unit or opportunity names, with its contacts, addresses, part numbers and files. Others are made inactive instead. Needs customer:delete.",
  middleware: access({ customer: ["delete"] }),
  request: { params: customerParam },
  responses: {
    200: jsonResponse("The customer was deleted", deletedSchema),
    403: denied("customer:delete"),
    404: gone,
    409: errorResponse(CUSTOMER_IN_USE),
  },
});

const documentsRoute = createRoute({
  method: "get",
  operationId: "listCustomerDocuments",
  path: "/{workspaceId}/customers/{customerId}/documents",
  tags: TAGS,
  summary: "List what names a customer",
  description:
    "Opportunities, quotes, orders, invoices, service jobs, units and returns of the customer, without prices. Only the kinds the caller may read, of apps that are on; work in a project the caller can't see is left out. Needs customer:read.",
  middleware: access({ customer: ["read"] }),
  request: { params: customerParam },
  responses: {
    200: jsonResponse("The documents by kind", customerDocumentsSchema),
    403: denied("customer:read"),
    404: gone,
  },
});

// --- contacts and addresses -------------------------------------------------

const addContactRoute = createRoute({
  method: "post",
  operationId: "addCustomerContact",
  path: "/{workspaceId}/customers/{customerId}/contacts",
  tags: TAGS,
  summary: "Add a customer contact",
  description:
    "The first contact is the primary one; isPrimary makes this one the primary. Needs customer:update.",
  middleware: access({ customer: ["update"] }),
  request: { params: customerParam, body: json(createContactBody) },
  responses: {
    200: jsonResponse("The contact", customerContactSchema),
    400: invalid,
    403: denied("customer:update"),
    404: gone,
  },
});

const updateContactRoute = createRoute({
  method: "patch",
  operationId: "updateCustomerContact",
  path: "/{workspaceId}/customers/{customerId}/contacts/{contactId}",
  tags: TAGS,
  summary: "Update a customer contact",
  description: "Changes the fields sent. Needs customer:update.",
  middleware: access({ customer: ["update"] }),
  request: { params: contactParam, body: json(updateContactBody) },
  responses: {
    200: jsonResponse("The contact", customerContactSchema),
    400: invalid,
    403: denied("customer:update"),
    404: errorResponse("Customer or contact not found"),
  },
});

const deleteContactRoute = createRoute({
  method: "delete",
  operationId: "deleteCustomerContact",
  path: "/{workspaceId}/customers/{customerId}/contacts/{contactId}",
  tags: TAGS,
  summary: "Delete a customer contact",
  description:
    "Documents already sent keep what was printed on them. Needs customer:update.",
  middleware: access({ customer: ["update"] }),
  request: { params: contactParam },
  responses: {
    200: jsonResponse("The contact was deleted", deletedSchema),
    403: denied("customer:update"),
    404: errorResponse("Customer or contact not found"),
  },
});

const addAddressRoute = createRoute({
  method: "post",
  operationId: "addCustomerAddress",
  path: "/{workspaceId}/customers/{customerId}/addresses",
  tags: TAGS,
  summary: "Add a customer address",
  description:
    "The first address is both ship-to and bill-to; isShipTo and isBillTo move those marks here. Needs customer:update.",
  middleware: access({ customer: ["update"] }),
  request: { params: customerParam, body: json(createAddressBody) },
  responses: {
    200: jsonResponse("The address", customerAddressSchema),
    400: invalid,
    403: denied("customer:update"),
    404: gone,
  },
});

const updateAddressRoute = createRoute({
  method: "patch",
  operationId: "updateCustomerAddress",
  path: "/{workspaceId}/customers/{customerId}/addresses/{addressId}",
  tags: TAGS,
  summary: "Update a customer address",
  description:
    "Changes the fields sent. Confirmed orders and sent invoices keep the address they were made with. Needs customer:update.",
  middleware: access({ customer: ["update"] }),
  request: { params: addressParam, body: json(updateAddressBody) },
  responses: {
    200: jsonResponse("The address", customerAddressSchema),
    400: invalid,
    403: denied("customer:update"),
    404: errorResponse("Customer or address not found"),
  },
});

const deleteAddressRoute = createRoute({
  method: "delete",
  operationId: "deleteCustomerAddress",
  path: "/{workspaceId}/customers/{customerId}/addresses/{addressId}",
  tags: TAGS,
  summary: "Delete a customer address",
  description:
    "The oldest address left takes over as ship-to or bill-to. Needs customer:update.",
  middleware: access({ customer: ["update"] }),
  request: { params: addressParam },
  responses: {
    200: jsonResponse("The address was deleted", deletedSchema),
    403: denied("customer:update"),
    404: errorResponse("Customer or address not found"),
  },
});

// --- the customer's own part numbers ----------------------------------------

const listPartNumbersRoute = createRoute({
  method: "get",
  operationId: "listCustomerPartNumbers",
  path: "/{workspaceId}/customers/{customerId}/part-numbers",
  tags: TAGS,
  summary: "List a customer's part numbers",
  description:
    "The customer's own numbers and names for items, printed on its documents. Needs customer:read.",
  middleware: access({ customer: ["read"] }),
  request: { params: customerParam, query: listPartNumbersQuery },
  responses: {
    200: jsonResponse("The part numbers", customerPartNumberListSchema),
    403: denied("customer:read"),
    404: gone,
  },
});

const setPartNumberRoute = createRoute({
  method: "put",
  operationId: "setCustomerPartNumber",
  path: "/{workspaceId}/customers/{customerId}/part-numbers/{itemId}",
  tags: TAGS,
  summary: "Set a customer's part number",
  description:
    "One number per customer and item; set again, it replaces the old one. Documents already sent keep theirs. Needs customer:update.",
  middleware: access({ customer: ["update"] }),
  request: { params: customerItemParam, body: json(setPartNumberBody) },
  responses: {
    200: jsonResponse("The part number", customerPartNumberSchema),
    400: invalid,
    403: denied("customer:update"),
    404: errorResponse("Customer or item not found"),
  },
});

const deletePartNumberRoute = createRoute({
  method: "delete",
  operationId: "deleteCustomerPartNumber",
  path: "/{workspaceId}/customers/{customerId}/part-numbers/{itemId}",
  tags: TAGS,
  summary: "Delete a customer's part number",
  description: "Needs customer:update.",
  middleware: access({ customer: ["update"] }),
  request: { params: customerItemParam },
  responses: {
    200: jsonResponse("The part number was deleted", deletedSchema),
    403: denied("customer:update"),
    404: errorResponse("Customer or part number not found"),
  },
});

const itemPartNumbersRoute = createRoute({
  method: "get",
  operationId: "listItemCustomerPartNumbers",
  path: "/{workspaceId}/customer-part-numbers",
  tags: TAGS,
  summary: "List an item's customer part numbers",
  description:
    "What each customer calls this item, by customer name. Needs customer:read.",
  middleware: access({ customer: ["read"] }),
  request: { params: workspaceParam, query: itemPartNumbersQuery },
  responses: {
    200: jsonResponse("The part numbers", customerPartNumberListSchema),
    403: denied("customer:read"),
  },
});

async function detailFor(c: Context, workspaceId: string, customerId: string) {
  return customerDetail(workspaceId, customerId, {
    canDelete: await hasWorkspacePermission(c, { customer: ["delete"] }),
    seesPrices: await maySeeSalesPrices(c),
  });
}

/** Naming a price list tells something about prices; changing it sets them. */
async function assertMayChoosePriceList(
  c: Context,
  priceListId: string | null | undefined,
  current: string | null,
) {
  if (priceListId !== undefined && !(await maySeeSalesPrices(c))) {
    throw new HTTPException(403, {
      message: "You can't see sales prices, so you can't choose a price list",
    });
  }
  await assertMayChooseCustomerList(c, priceListId, current);
}

const KIND_APPS: Record<CustomerDocumentKind, "sales" | "service"> = {
  sales_opportunity: "sales",
  sales_quote: "sales",
  sales_order: "sales",
  sales_invoice: "sales",
  service_job: "service",
  service_unit: "service",
  service_return: "service",
};

const customer = customerRouter()
  .openapi(listRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(await listCustomers(workspaceId, c.req.valid("query")), 200);
  })
  .openapi(typesRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json({ types: await customerTypes(workspaceId) }, 200);
  })
  .openapi(createCustomerRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { acknowledgedWarnings, contact, address, status, ...fields } =
      c.req.valid("json");
    await assertMayChoosePriceList(c, fields.priceListId, null);
    const row = await createCustomer({
      workspaceId,
      userId: c.get("userId"),
      fields,
      status,
      acknowledgedWarnings,
      withParts: async (tx, created) => {
        if (contact) await insertContact(tx, created, contact);
        if (address) await insertAddress(tx, created, address);
      },
    });
    return c.json(await detailFor(c, workspaceId, row.id), 200);
  })
  .openapi(importRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await importCustomers({
        workspaceId,
        userId: c.get("userId"),
        ...c.req.valid("json"),
      }),
      200,
    );
  })
  .openapi(getRoute, async (c) => {
    const { workspaceId, customerId } = c.req.valid("param");
    return c.json(await detailFor(c, workspaceId, customerId), 200);
  })
  .openapi(updateRoute, async (c) => {
    const { workspaceId, customerId } = c.req.valid("param");
    const { acknowledgedWarnings, ...fields } = c.req.valid("json");
    if (fields.priceListId !== undefined) {
      const current = await loadCustomer(db, workspaceId, customerId);
      await assertMayChoosePriceList(
        c,
        fields.priceListId,
        current.priceListId,
      );
    }
    await updateCustomer({
      workspaceId,
      customerId,
      userId: c.get("userId"),
      fields,
      acknowledgedWarnings,
    });
    return c.json(await detailFor(c, workspaceId, customerId), 200);
  })
  .openapi(statusRoute, async (c) => {
    const { workspaceId, customerId } = c.req.valid("param");
    await setCustomerStatus({
      workspaceId,
      customerId,
      userId: c.get("userId"),
      ...c.req.valid("json"),
    });
    return c.json(await detailFor(c, workspaceId, customerId), 200);
  })
  .openapi(deleteRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    return c.json(await deleteCustomer(ref), 200);
  })
  .openapi(documentsRoute, async (c) => {
    const { workspaceId, customerId } = c.req.valid("param");
    const [apps, can, hiddenProjectIds] = await Promise.all([
      enabledWorkspaceApps(workspaceId),
      workspacePermissionChecker(c),
      requestHiddenProjectIds(c),
    ]);
    const kinds = CUSTOMER_DOCUMENT_KINDS.filter(
      (kind) =>
        apps.includes(KIND_APPS[kind]) &&
        // Opportunities are read like the quotes they lead to.
        can({
          [kind === "sales_opportunity" ? "sales_quote" : kind]: ["read"],
        }),
    );
    return c.json(
      await customerDocuments({
        workspaceId,
        customerId,
        kinds,
        hiddenProjectIds,
      }),
      200,
    );
  })
  .openapi(addContactRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    return c.json(await addContact(ref, c.req.valid("json")), 200);
  })
  .openapi(updateContactRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    return c.json(await updateContact(ref, c.req.valid("json")), 200);
  })
  .openapi(deleteContactRoute, async (c) => {
    const { contactId, ...params } = c.req.valid("param");
    return c.json(
      await removeContact({ ...params, userId: c.get("userId") }, contactId),
      200,
    );
  })
  .openapi(addAddressRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    return c.json(await addAddress(ref, c.req.valid("json")), 200);
  })
  .openapi(updateAddressRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    return c.json(await updateAddress(ref, c.req.valid("json")), 200);
  })
  .openapi(deleteAddressRoute, async (c) => {
    const { addressId, ...params } = c.req.valid("param");
    return c.json(
      await removeAddress({ ...params, userId: c.get("userId") }, addressId),
      200,
    );
  })
  .openapi(listPartNumbersRoute, async (c) => {
    const { workspaceId, customerId } = c.req.valid("param");
    await loadCustomer(db, workspaceId, customerId);
    return c.json(
      await listPartNumbers(workspaceId, {
        ...c.req.valid("query"),
        customerId,
      }),
      200,
    );
  })
  .openapi(setPartNumberRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    return c.json(await setPartNumber(ref, c.req.valid("json")), 200);
  })
  .openapi(deletePartNumberRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    return c.json(await removePartNumber(ref), 200);
  })
  .openapi(itemPartNumbersRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await listPartNumbers(workspaceId, c.req.valid("query")),
      200,
    );
  });

export default customer.route("/", priceRoutes);
