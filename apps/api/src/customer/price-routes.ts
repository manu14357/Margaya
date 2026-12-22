import { createRoute, errorResponse, jsonResponse } from "../openapi";
import { recordImportBody, recordImportReportSchema } from "../record-import";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { assertMayChangeList } from "./price-access";
import { importPrices } from "./price-import";
import {
  createPriceList,
  customerPrice,
  deletePriceList,
  itemPrices,
  listPriceLists,
  listPrices,
  PRICE_LIST_NOT_FOUND,
  priceListDetail,
  setItemPrices,
  setSalePrice,
  updatePriceList,
} from "./price-lists";
import {
  customerPriceSchema,
  deletedSchema,
  itemPricesSchema,
  priceListItemsSchema,
  priceListSchema,
  priceListsSchema,
  setPricesResultSchema,
  sharedFileListSchema,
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
  createPriceListBody,
  customerParam,
  customerPriceQuery,
  itemParam,
  listPricesQuery,
  priceListItemParam,
  priceListParam,
  setPricesBody,
  setSalePriceBody,
  sharedFileParam,
  sharedFilesQuery,
  shareFileBody,
  updatePriceListBody,
  workspaceParam,
} from "./schema";
import { CUSTOMER_NOT_FOUND } from "./service";
import { shareFile, unshareFile, visibleSharedFiles } from "./shared-files";
import { MAX_IMPORT_BYTES } from "./types";

// Price lists, the items' sale prices, and files shared with a customer.

const SEE = { customer: ["read"], sales_price: ["read"] };
// Price lists are sales data: sales_price:update writes them, and a list a
// customer has as its own also needs customer:update (price-access.ts).
const CHANGE = { sales_price: ["read", "update"] };
const mayNotSee = denied("customer:read or sales_price:read");
const mayNotChange = denied(
  "sales_price:update (and customer:update for a customer's own list)",
);
const gone = errorResponse(PRICE_LIST_NOT_FOUND);

const listRoute = createRoute({
  method: "get",
  operationId: "listPriceLists",
  path: "/{workspaceId}/price-lists",
  tags: TAGS,
  summary: "List price lists",
  description:
    "A customer pays the price of its own list, else of its type's, else the default list of the currency: the items' own sale prices. Needs customer:read and sales_price:read.",
  middleware: access(SEE),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The price lists", priceListsSchema),
    403: mayNotSee,
  },
});

const createListRoute = createRoute({
  method: "post",
  operationId: "createPriceList",
  path: "/{workspaceId}/price-lists",
  tags: TAGS,
  summary: "Create a price list",
  description:
    "Empty, or with the prices of copyFromId in the same currency. Needs sales_price:update.",
  middleware: access(CHANGE),
  request: { params: workspaceParam, body: json(createPriceListBody) },
  responses: {
    200: jsonResponse("The price list", priceListSchema),
    400: invalid,
    403: mayNotChange,
    404: gone,
    409: errorResponse("The name, or the currency's default list, is taken"),
  },
});

const getListRoute = createRoute({
  method: "get",
  operationId: "getPriceList",
  path: "/{workspaceId}/price-lists/{priceListId}",
  tags: TAGS,
  summary: "Get a price list",
  description:
    "The list and the customers that have it as their own. Needs customer:read and sales_price:read.",
  middleware: access(SEE),
  request: { params: priceListParam },
  responses: {
    200: jsonResponse("The price list", priceListSchema),
    403: mayNotSee,
    404: gone,
  },
});

const updateListRoute = createRoute({
  method: "patch",
  operationId: "updatePriceList",
  path: "/{workspaceId}/price-lists/{priceListId}",
  tags: TAGS,
  summary: "Update a price list",
  description:
    "Changes the name, the customer type, the dates or whether it is in use; never the currency. A default list keeps no dates or type and stays in use. Needs sales_price:update, and customer:update when a customer has the list as its own.",
  middleware: access(CHANGE),
  request: { params: priceListParam, body: json(updatePriceListBody) },
  responses: {
    200: jsonResponse("The price list", priceListSchema),
    400: invalid,
    403: mayNotChange,
    404: gone,
    409: errorResponse("Another price list already has this name"),
  },
});

const deleteListRoute = createRoute({
  method: "delete",
  operationId: "deletePriceList",
  path: "/{workspaceId}/price-lists/{priceListId}",
  tags: TAGS,
  summary: "Delete a price list",
  description:
    "Deletes the list with its prices. Its customers fall back to the list of their type, else the default one; documents keep their prices. Needs sales_price:update, and customer:update when a customer has the list as its own.",
  middleware: access(CHANGE),
  request: { params: priceListParam },
  responses: {
    200: jsonResponse("The price list was deleted", deletedSchema),
    403: mayNotChange,
    404: gone,
  },
});

const listPricesRoute = createRoute({
  method: "get",
  operationId: "listPriceListItems",
  path: "/{workspaceId}/price-lists/{priceListId}/items",
  tags: TAGS,
  summary: "List the prices of a price list",
  description:
    "Items by number, each with its quantity breaks. Needs customer:read and sales_price:read.",
  middleware: access(SEE),
  request: { params: priceListParam, query: listPricesQuery },
  responses: {
    200: jsonResponse("A page of prices", priceListItemsSchema),
    403: mayNotSee,
    404: gone,
  },
});

const setPricesRoute = createRoute({
  method: "put",
  operationId: "setPriceListItem",
  path: "/{workspaceId}/price-lists/{priceListId}/items/{itemId}",
  tags: TAGS,
  summary: "Set an item's prices on a list",
  description:
    "Replaces every quantity break of the item; an empty list takes the item off. Needs sales_price:update, and customer:update when a customer has the list as its own.",
  middleware: access(CHANGE),
  request: { params: priceListItemParam, body: json(setPricesBody) },
  responses: {
    200: jsonResponse("The item's prices", setPricesResultSchema),
    400: invalid,
    403: mayNotChange,
    404: errorResponse("Price list or item not found"),
  },
});

const importPricesRoute = createRoute({
  method: "post",
  operationId: "importPriceListPrices",
  path: "/{workspaceId}/price-lists/{priceListId}/import",
  tags: TAGS,
  summary: "Import prices into a list from CSV",
  description:
    "Columns: item (the item number), revision (when several revisions share the number), min_quantity (the quantity break, default 1) and price (in the list's currency). Each item in the file gets exactly the breaks the file gives it; items left out keep their prices. The whole file is checked first and nothing is written while any row has a problem; dryRun only reports. Needs sales_price:update, and customer:update when a customer has the list as its own.",
  middleware: [
    boundedRequestBody(MAX_IMPORT_BYTES * 2 + 4096),
    ...access(CHANGE),
  ] as const,
  request: { params: priceListParam, body: json(recordImportBody) },
  responses: {
    200: jsonResponse(
      "What was, or would be, written",
      recordImportReportSchema,
    ),
    403: mayNotChange,
    404: gone,
    413: errorResponse("The file is too large"),
  },
});

const itemPricesRoute = createRoute({
  method: "get",
  operationId: "getItemSalePrices",
  path: "/{workspaceId}/item-prices/{itemId}",
  tags: TAGS,
  summary: "Get an item's sale prices",
  description:
    "Every price list that prices the item, the default ones (its own sale price) first. Needs customer:read and sales_price:read.",
  middleware: access(SEE),
  request: { params: itemParam },
  responses: {
    200: jsonResponse("The prices", itemPricesSchema),
    403: mayNotSee,
    404: errorResponse("Item not found"),
  },
});

const setSalePriceRoute = createRoute({
  method: "put",
  operationId: "setItemSalePrice",
  path: "/{workspaceId}/item-prices/{itemId}",
  tags: TAGS,
  summary: "Set an item's own sale price",
  description:
    "Writes to the default list of the currency (the company's when left out) and makes that list the first time. No breaks clears the price. Needs sales_price:update.",
  middleware: access(CHANGE),
  request: { params: itemParam, body: json(setSalePriceBody) },
  responses: {
    200: jsonResponse("The prices", itemPricesSchema),
    400: invalid,
    403: mayNotChange,
    404: errorResponse("Item not found"),
  },
});

const customerPriceRoute = createRoute({
  method: "get",
  operationId: "getCustomerPrice",
  path: "/{workspaceId}/customers/{customerId}/price",
  tags: TAGS,
  summary: "Get a customer's price for an item",
  description:
    "What the customer pays today for this quantity, and its own part number. Prices are never converted between currencies. Needs customer:read and sales_price:read.",
  middleware: access(SEE),
  request: { params: customerParam, query: customerPriceQuery },
  responses: {
    200: jsonResponse(
      "The price, or null when nobody set one",
      customerPriceSchema,
    ),
    400: invalid,
    403: mayNotSee,
    404: errorResponse(CUSTOMER_NOT_FOUND),
  },
});

const sharedFilesRoute = createRoute({
  method: "get",
  operationId: "listCustomerSharedFiles",
  path: "/{workspaceId}/shared-files",
  tags: TAGS,
  summary: "List files shared with a customer",
  description:
    "Files marked to appear on the customer's portal and status pages. Files of records the caller can't open are left out. Needs customer:read.",
  middleware: access({ customer: ["read"] }),
  request: { params: workspaceParam, query: sharedFilesQuery },
  responses: {
    200: jsonResponse("The files", sharedFileListSchema),
    403: denied("customer:read"),
  },
});

const shareFileRoute = createRoute({
  method: "post",
  operationId: "shareCustomerFile",
  path: "/{workspaceId}/shared-files",
  tags: TAGS,
  summary: "Share a file with a customer",
  description:
    "Marks an image or PDF of one of the customer's own records, for its portal and status pages. Sharing it twice changes nothing. Needs customer:share and the right to open the file.",
  middleware: access({ customer: ["share"] }),
  request: { params: workspaceParam, body: json(shareFileBody) },
  responses: {
    200: jsonResponse("The files shared for this record", sharedFileListSchema),
    400: errorResponse("Not an image or a PDF"),
    403: denied("customer:share"),
    404: errorResponse("Customer, record or file not found"),
  },
});

const unshareFileRoute = createRoute({
  method: "delete",
  operationId: "unshareCustomerFile",
  path: "/{workspaceId}/shared-files/{sharedFileId}",
  tags: TAGS,
  summary: "Stop sharing a file",
  description:
    "The file stays on its record and leaves the customer's pages at once. Needs customer:share.",
  middleware: access({ customer: ["share"] }),
  request: { params: sharedFileParam },
  responses: {
    200: jsonResponse("The file is no longer shared", deletedSchema),
    403: denied("customer:share"),
    404: errorResponse("File not found"),
  },
});

export const priceRoutes = customerRouter()
  .openapi(listRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(await listPriceLists(workspaceId), 200);
  })
  .openapi(createListRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { copyFromId, ...fields } = c.req.valid("json");
    const id = await createPriceList({
      workspaceId,
      userId: c.get("userId"),
      fields,
      copyFromId,
    });
    return c.json(await priceListDetail(workspaceId, id), 200);
  })
  .openapi(getListRoute, async (c) => {
    const { workspaceId, priceListId } = c.req.valid("param");
    return c.json(await priceListDetail(workspaceId, priceListId), 200);
  })
  .openapi(updateListRoute, async (c) => {
    const { workspaceId, priceListId } = c.req.valid("param");
    await assertMayChangeList(c, workspaceId, priceListId);
    await updatePriceList({
      workspaceId,
      priceListId,
      userId: c.get("userId"),
      fields: c.req.valid("json"),
    });
    return c.json(await priceListDetail(workspaceId, priceListId), 200);
  })
  .openapi(deleteListRoute, async (c) => {
    const { workspaceId, priceListId } = c.req.valid("param");
    await assertMayChangeList(c, workspaceId, priceListId);
    return c.json(
      await deletePriceList({
        workspaceId,
        priceListId,
        userId: c.get("userId"),
      }),
      200,
    );
  })
  .openapi(listPricesRoute, async (c) => {
    const { workspaceId, priceListId } = c.req.valid("param");
    return c.json(
      await listPrices(workspaceId, priceListId, c.req.valid("query")),
      200,
    );
  })
  .openapi(setPricesRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    await assertMayChangeList(c, ref.workspaceId, ref.priceListId);
    return c.json(await setItemPrices({ ...ref, ...c.req.valid("json") }), 200);
  })
  .openapi(importPricesRoute, async (c) => {
    const { workspaceId, priceListId } = c.req.valid("param");
    await assertMayChangeList(c, workspaceId, priceListId);
    return c.json(
      await importPrices({
        workspaceId,
        priceListId,
        userId: c.get("userId"),
        ...c.req.valid("json"),
      }),
      200,
    );
  })
  .openapi(itemPricesRoute, async (c) => {
    const { workspaceId, itemId } = c.req.valid("param");
    return c.json(await itemPrices(workspaceId, itemId), 200);
  })
  .openapi(setSalePriceRoute, async (c) => {
    const { workspaceId, itemId } = c.req.valid("param");
    await setSalePrice({
      workspaceId,
      itemId,
      userId: c.get("userId"),
      ...c.req.valid("json"),
    });
    return c.json(await itemPrices(workspaceId, itemId), 200);
  })
  .openapi(customerPriceRoute, async (c) => {
    const { workspaceId, customerId } = c.req.valid("param");
    return c.json(
      await customerPrice(workspaceId, customerId, c.req.valid("query")),
      200,
    );
  })
  .openapi(sharedFilesRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      {
        files: await visibleSharedFiles(c, {
          workspaceId,
          ...c.req.valid("query"),
        }),
      },
      200,
    );
  })
  .openapi(shareFileRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const body = c.req.valid("json");
    await shareFile(c, { workspaceId, ...body });
    return c.json(
      {
        files: await visibleSharedFiles(c, {
          workspaceId,
          customerId: body.customerId,
          recordType: body.recordType,
          recordId: body.recordId,
        }),
      },
      200,
    );
  })
  .openapi(unshareFileRoute, async (c) => {
    const { workspaceId, sharedFileId } = c.req.valid("param");
    return c.json(
      await unshareFile({
        workspaceId,
        sharedFileId,
        userId: c.get("userId"),
      }),
      200,
    );
  });
