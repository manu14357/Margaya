import type { Context } from "hono";
import db from "../database";
import handlingUnitRoutes from "../handling-unit/routes";
import { requireInventoryApp } from "../inventory/platform";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { CSV_BOM, csvLine } from "../task-export/encoders/csv";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { preflightResponses } from "../utils/posting";
import {
  assertProjectPermission,
  probeProjectPermission,
} from "../utils/project-permission-probe";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { loadProductionSettings } from "../work-order/settings";
import { updateItemSettings } from "./item-settings";
import {
  createKanban,
  deleteKanban,
  getKanban,
  type KanbanOrderRights,
  listKanban,
  updateKanban,
} from "./kanban";
import { KANBAN_NOT_FOUND, scanKanban } from "./kanban-refill";
import { itemStock, listStock, STOCK_ITEM_NOT_FOUND } from "./levels";
import {
  adoptableLocations,
  adoptLocations,
  BIN_NOT_FOUND,
  binContents,
  binDetail,
  createBin,
  deleteBin,
  listBins,
  loadBinRow,
  updateBin,
} from "./locations";
import {
  exportMovements,
  listMovements,
  MOVEMENT_CSV_HEADERS,
} from "./movements";
import { importOpeningStock } from "./opening-stock";
import { binOptions, itemOptions } from "./options";
import {
  adoptableSchema,
  adoptedSchema,
  binContentsSchema,
  binDetailSchema,
  binListSchema,
  binOptionsSchema,
  deletedSchema,
  itemOptionsSchema,
  itemStockSchema,
  kanbanCardSchema,
  kanbanListSchema,
  kanbanScanSchema,
  movementListSchema,
  openingImportSchema,
  stockListSchema,
} from "./response";
import {
  adoptableQuery,
  adoptBody,
  binContentsQuery,
  binOptionsQuery,
  binParam,
  createBinBody,
  createKanbanBody,
  deleteBinQuery,
  exportMovementsQuery,
  itemOptionsQuery,
  itemSettingsBody,
  kanbanParam,
  listBinsQuery,
  listKanbanQuery,
  listMovementsQuery,
  listStockQuery,
  openingImportBody,
  scanKanbanBody,
  stockItemParam,
  stockItemSiteParam,
  updateBinBody,
  updateKanbanBody,
  workspaceParam,
} from "./schema";
import storageTypeRoutes from "./storage-type-routes";
import supplyRoutes from "./supply-routes";
import { MAX_EXPORT_ROWS, MAX_OPENING_BYTES } from "./types";
import "./records";
import "./subscribers";

// Bins, stock lists, movements, planning and kanban, mounted under
// /api/inventory (tag "Inventory"). Every route needs the Inventory app on
// (403 APP_DISABLED otherwise). Reads need stock:read. Bins are set-up, so
// they need workspace:manage_settings; planning numbers, the opening stock
// import and kanban cards need stock:adjust; scanning a card needs
// stock:move. No response carries a cost or a price.

const TAGS = ["Inventory"];
const app = requireInventoryApp();
const APP_OFF = "the Inventory app is off in this workspace";

type Variables = BaseVariables & { workspaceId: string };

const guarded = (permission: Record<string, string[]>) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  app,
];
const READ = { stock: ["read"] };
const PLAN = { stock: ["read", "adjust"] };
const SET_UP = { workspace: ["manage_settings"] };
const noRead = errorResponse(
  `No workspace access, missing stock:read, or ${APP_OFF}`,
);
const noPlan = errorResponse(
  `Missing stock:read or stock:adjust, or ${APP_OFF}`,
);
const noSetUp = errorResponse(
  `Missing workspace:manage_settings, or ${APP_OFF}`,
);

const jsonBody = <T>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

// --- pickers ----------------------------------------------------------------

const itemOptionsRoute = createRoute({
  method: "get",
  operationId: "listStockItemOptions",
  path: "/{workspaceId}/stock/item-options",
  tags: TAGS,
  summary: "List items to choose from",
  description:
    "Up to 50 items that can be in stock, matched by number, name or external reference, with what is on hand and available. `ids` answers chosen items in any state instead. Needs stock:read.",
  middleware: guarded(READ),
  request: { params: workspaceParam, query: itemOptionsQuery },
  responses: {
    200: jsonResponse("The items", itemOptionsSchema),
    400: errorResponse("Too many ids"),
    403: noRead,
  },
});

const binOptionsRoute = createRoute({
  method: "get",
  operationId: "listStockLocationOptions",
  path: "/{workspaceId}/stock/bin-options",
  tags: TAGS,
  summary: "List stock locations to choose from",
  description:
    "Up to 50 active locations, those holding `itemId` first. `ids` answers chosen locations in any state instead. Needs stock:read.",
  middleware: guarded(READ),
  request: { params: workspaceParam, query: binOptionsQuery },
  responses: {
    200: jsonResponse("The locations", binOptionsSchema),
    400: errorResponse("Too many ids"),
    403: noRead,
  },
});

// --- stock ------------------------------------------------------------------

const listStockRoute = createRoute({
  method: "get",
  operationId: "listStock",
  path: "/{workspaceId}/stock",
  tags: TAGS,
  summary: "List stock by item",
  description:
    "Items kept by quantity, ordered by number, 50 a page, with what is on hand and what of it is available (stock in locations kept out of available stock does not count). A site narrows the figures to it. Views: all, in_stock, below (under a minimum) and negative. Needs stock:read.",
  middleware: guarded(READ),
  request: { params: workspaceParam, query: listStockQuery },
  responses: {
    200: jsonResponse("A page of items with their stock", stockListSchema),
    400: errorResponse("An invalid filter or cursor"),
    403: noRead,
  },
});

const itemStockRoute = createRoute({
  method: "get",
  operationId: "getItemStock",
  path: "/{workspaceId}/stock/items/{itemId}",
  tags: TAGS,
  summary: "Get an item's stock",
  description:
    "What one item has on hand and available, per site and location, with its planning numbers at each site. Needs stock:read.",
  middleware: guarded(READ),
  request: { params: stockItemParam },
  responses: {
    200: jsonResponse("The item's stock", itemStockSchema),
    403: noRead,
    404: errorResponse(STOCK_ITEM_NOT_FOUND),
  },
});

const itemSettingsRoute = createRoute({
  method: "patch",
  operationId: "updateItemStockSettings",
  path: "/{workspaceId}/stock/items/{itemId}/sites/{siteId}",
  tags: TAGS,
  summary: "Update an item's planning at a site",
  description:
    "Sets the minimum, maximum, order quantity, lead time, usual location, reorder project and inspection on receipt of one item at one site. Fields left out stay; null clears one. While available stock is under the minimum and a project is chosen, one task at a time is open there; a closed one is followed by a new one only when the item is still short after its lead time (7 days without one). Needs stock:read and stock:adjust, and task:create in the project.",
  middleware: guarded(PLAN),
  request: { params: stockItemSiteParam, body: jsonBody(itemSettingsBody) },
  responses: {
    200: jsonResponse("The item's stock", itemStockSchema),
    400: errorResponse(
      "An invalid number, location, project or checklist, or an item not kept in stock",
    ),
    403: errorResponse(
      `Missing stock:adjust, or task:create in the project, or ${APP_OFF}`,
    ),
    404: errorResponse("Unknown item or site"),
  },
});

const movementsRoute = createRoute({
  method: "get",
  operationId: "listStockMovements",
  path: "/{workspaceId}/stock/movements",
  tags: TAGS,
  summary: "List stock movements",
  description:
    "Every change of stock, newest first, 50 a page. Movements are never edited: a correction is a new, opposite one, marked as a reversal. Filters: item, site, location (with the places inside it), kind and posting dates. Needs stock:read.",
  middleware: guarded(READ),
  request: { params: workspaceParam, query: listMovementsQuery },
  responses: {
    200: jsonResponse("A page of movements", movementListSchema),
    400: errorResponse("An invalid filter or cursor"),
    403: noRead,
  },
});

const exportMovementsRoute = createRoute({
  method: "get",
  operationId: "exportStockMovements",
  path: "/{workspaceId}/stock/movements.csv",
  tags: TAGS,
  summary: "Export stock movements as CSV",
  description: `The filtered movements as a CSV file, newest first, at most ${MAX_EXPORT_ROWS} rows; the header X-Margaya-Truncated is true when more matched. Needs stock:read.`,
  middleware: guarded(READ),
  request: { params: workspaceParam, query: exportMovementsQuery },
  responses: {
    200: {
      description: "The CSV file",
      content: { "text/csv": { schema: { type: "string" as const } } },
    },
    400: errorResponse("An invalid filter"),
    403: noRead,
  },
});

const openingImportRoute = createRoute({
  method: "post",
  operationId: "importOpeningStock",
  path: "/{workspaceId}/stock/opening-import",
  tags: TAGS,
  summary: "Import opening stock from CSV",
  description:
    "Columns: item, quantity, and optionally revision, kind, site, location, lot, expires_on, unit and note. Batch and serial items need a lot; a number that is not there yet becomes a new lot. The whole file is checked first; while any row has a problem nothing is written, and dryRun only reports. It posts one receipt per site and 500 rows, with the purpose opening_stock. The same rows are refused a second time until the earlier receipts are voided. Items that have stock already answer 409 until opening_stock_exists is acknowledged. Needs stock:read and stock:adjust.",
  middleware: [
    workspaceAccess.fromParam(),
    boundedRequestBody(MAX_OPENING_BYTES * 2 + 4096),
    requireWorkspacePermission(PLAN),
    app,
  ] as const,
  request: { params: workspaceParam, body: jsonBody(openingImportBody) },
  responses: {
    200: jsonResponse("What was, or would be, written", openingImportSchema),
    403: noPlan,
    413: errorResponse("The file is too large"),
    ...preflightResponses,
  },
});

// --- bins -------------------------------------------------------------------

const listBinsRoute = createRoute({
  method: "get",
  operationId: "listStockLocations",
  path: "/{workspaceId}/locations",
  tags: TAGS,
  summary: "List stock locations",
  description:
    "Register locations that hold stock, by code, 50 a page. Filters: text (code, name, storage type), site, the location around them, and active state. Needs stock:read.",
  middleware: guarded(READ),
  request: { params: workspaceParam, query: listBinsQuery },
  responses: {
    200: jsonResponse("A page of locations", binListSchema),
    400: errorResponse("An invalid filter or cursor"),
    403: noRead,
  },
});

const createBinRoute = createRoute({
  method: "post",
  operationId: "createStockLocation",
  path: "/{workspaceId}/locations",
  tags: TAGS,
  summary: "Create a stock location",
  description:
    "Adds a location to the asset register and lets it hold stock at a site. Places inside each other share one site, and a place inside one that is kept out of available stock is kept out too. Needs workspace:manage_settings.",
  middleware: guarded(SET_UP),
  request: { params: workspaceParam, body: jsonBody(createBinBody) },
  responses: {
    200: jsonResponse("The new location", binDetailSchema),
    400: errorResponse("An invalid field, site, parent or work center"),
    403: noSetUp,
    409: errorResponse("The code is taken"),
  },
});

const adoptableRoute = createRoute({
  method: "get",
  operationId: "listAdoptableLocations",
  path: "/{workspaceId}/locations/adoptable",
  tags: TAGS,
  summary: "List register locations that hold no stock yet",
  description:
    "Up to 200 locations of the asset register that can be turned into stock locations. Needs workspace:manage_settings.",
  middleware: guarded(SET_UP),
  request: { params: workspaceParam, query: adoptableQuery },
  responses: {
    200: jsonResponse("The locations", adoptableSchema),
    403: noSetUp,
  },
});

const adoptRoute = createRoute({
  method: "post",
  operationId: "adoptStockLocations",
  path: "/{workspaceId}/locations/adopt",
  tags: TAGS,
  summary: "Let register locations hold stock",
  description:
    "Makes up to 500 locations of the asset register stock locations of one site, all or none. Ones that already are keep their settings. Needs workspace:manage_settings.",
  middleware: guarded(SET_UP),
  request: { params: workspaceParam, body: jsonBody(adoptBody) },
  responses: {
    200: jsonResponse("How many were added", adoptedSchema),
    400: errorResponse("An unknown site or location"),
    403: noSetUp,
    409: errorResponse("A location would sit inside one of another site"),
  },
});

const getBinRoute = createRoute({
  method: "get",
  operationId: "getStockLocation",
  path: "/{workspaceId}/locations/{binId}",
  tags: TAGS,
  summary: "Get a stock location",
  description:
    "One location with the places around it and why it can or can't be deleted. Needs stock:read.",
  middleware: guarded(READ),
  request: { params: binParam },
  responses: {
    200: jsonResponse("The location", binDetailSchema),
    403: noRead,
    404: errorResponse(BIN_NOT_FOUND),
  },
});

const binContentsRoute = createRoute({
  method: "get",
  operationId: "listStockLocationContents",
  path: "/{workspaceId}/locations/{binId}/stock",
  tags: TAGS,
  summary: "List what a location holds",
  description:
    "Items in the location and in the places inside it, by item number, 50 a page. Needs stock:read.",
  middleware: guarded(READ),
  request: { params: binParam, query: binContentsQuery },
  responses: {
    200: jsonResponse("A page of stock", binContentsSchema),
    400: errorResponse("An invalid cursor"),
    403: noRead,
    404: errorResponse(BIN_NOT_FOUND),
  },
});

const updateBinRoute = createRoute({
  method: "patch",
  operationId: "updateStockLocation",
  path: "/{workspaceId}/locations/{binId}",
  tags: TAGS,
  summary: "Update a stock location",
  description:
    "Changes the fields sent. A location with stock or stock history stays at its site. Turned off, it takes no new stock and keeps what it holds. Needs workspace:manage_settings.",
  middleware: guarded(SET_UP),
  request: { params: binParam, body: jsonBody(updateBinBody) },
  responses: {
    200: jsonResponse("The location", binDetailSchema),
    400: errorResponse("An invalid field, site, parent or work center"),
    403: noSetUp,
    404: errorResponse(BIN_NOT_FOUND),
    409: errorResponse("The code is taken, or stock keeps it where it is"),
  },
});

const deleteBinRoute = createRoute({
  method: "delete",
  operationId: "deleteStockLocation",
  path: "/{workspaceId}/locations/{binId}",
  tags: TAGS,
  summary: "Delete a stock location",
  description:
    "Refused while the location holds stock, has stock history, is named by a kanban card or has places inside it; turn it off instead. `keepInRegister` only stops it holding stock. Needs workspace:manage_settings.",
  middleware: guarded(SET_UP),
  request: { params: binParam, query: deleteBinQuery },
  responses: {
    200: jsonResponse("The location was deleted", deletedSchema),
    403: noSetUp,
    404: errorResponse(BIN_NOT_FOUND),
    409: errorResponse("Something still uses the location"),
  },
});

// --- kanban -----------------------------------------------------------------

const listKanbanRoute = createRoute({
  method: "get",
  operationId: "listKanbanCards",
  path: "/{workspaceId}/kanban",
  tags: TAGS,
  summary: "List kanban cards",
  description:
    "Cards by number, 50 a page, each with the refill still under way. Filters: text, item, site and view (active, open, inactive, all). Needs stock:read.",
  middleware: guarded(READ),
  request: { params: workspaceParam, query: listKanbanQuery },
  responses: {
    200: jsonResponse("A page of cards", kanbanListSchema),
    400: errorResponse("An invalid filter or cursor"),
    403: noRead,
  },
});

const createKanbanRoute = createRoute({
  method: "post",
  operationId: "createKanbanCard",
  path: "/{workspaceId}/kanban",
  tags: TAGS,
  summary: "Create a kanban card",
  description:
    "A card asks for one refill of one item: a task in a project, or a transfer draft between two locations of its site. With a level it also asks by itself once its location holds less. Needs stock:read and stock:adjust, and task:create in the project.",
  middleware: guarded(PLAN),
  request: { params: workspaceParam, body: jsonBody(createKanbanBody) },
  responses: {
    200: jsonResponse("The new card", kanbanCardSchema),
    400: errorResponse("An invalid item, location, quantity or project"),
    403: noPlan,
  },
});

const getKanbanRoute = createRoute({
  method: "get",
  operationId: "getKanbanCard",
  path: "/{workspaceId}/kanban/{kanbanId}",
  tags: TAGS,
  summary: "Get a kanban card",
  description: "One card with its open refill. Needs stock:read.",
  middleware: guarded(READ),
  request: { params: kanbanParam },
  responses: {
    200: jsonResponse("The card", kanbanCardSchema),
    403: noRead,
    404: errorResponse(KANBAN_NOT_FOUND),
  },
});

const updateKanbanRoute = createRoute({
  method: "patch",
  operationId: "updateKanbanCard",
  path: "/{workspaceId}/kanban/{kanbanId}",
  tags: TAGS,
  summary: "Update a kanban card",
  description:
    "Changes the fields sent; a card keeps its item and site. Turned off, it asks for nothing. Needs stock:read and stock:adjust.",
  middleware: guarded(PLAN),
  request: { params: kanbanParam, body: jsonBody(updateKanbanBody) },
  responses: {
    200: jsonResponse("The card", kanbanCardSchema),
    400: errorResponse("An invalid location, quantity or project"),
    403: noPlan,
    404: errorResponse(KANBAN_NOT_FOUND),
  },
});

const deleteKanbanRoute = createRoute({
  method: "delete",
  operationId: "deleteKanbanCard",
  path: "/{workspaceId}/kanban/{kanbanId}",
  tags: TAGS,
  summary: "Delete a kanban card",
  description:
    "Deletes the card; a task or transfer it asked for stays. Needs stock:read and stock:adjust.",
  middleware: guarded(PLAN),
  request: { params: kanbanParam },
  responses: {
    200: jsonResponse("The card was deleted", deletedSchema),
    403: noPlan,
    404: errorResponse(KANBAN_NOT_FOUND),
  },
});

const scanKanbanRoute = createRoute({
  method: "post",
  operationId: "requestKanbanRefill",
  path: "/{workspaceId}/kanban/{kanbanId}/scan",
  tags: TAGS,
  summary: "Ask for a kanban card's refill",
  description:
    "Creates the card's task or transfer draft. While one is under way it answers with that one and creates nothing. Whoever set the card up chose its project, so scanning needs only stock:move; when the caller can't see that project, the task is created in the name of the person who made the card.",
  middleware: guarded({ stock: ["move"] }),
  request: {
    params: kanbanParam,
    body: {
      required: false,
      content: { "application/json": { schema: scanKanbanBody } },
    },
  },
  responses: {
    200: jsonResponse("The refill", kanbanScanSchema),
    403: errorResponse(`Missing stock:move, or ${APP_OFF}`),
    404: errorResponse(KANBAN_NOT_FOUND),
    409: errorResponse("The card is off, or its project or location is gone"),
  },
});

/**
 * Make and purchase cards start orders: the writer must be able to as well.
 * A work order also makes a task, so both rights count in its project: the
 * card's own, or the one the Production settings name.
 */
async function kanbanOrderRights(c: Context): Promise<KanbanOrderRights> {
  return {
    purchase: await hasWorkspacePermission(c, { purchase_order: ["create"] }),
    make: async (cardProjectId) => {
      const needed = { work_order: ["create"], task: ["create"] };
      const projectId =
        cardProjectId ??
        (await loadProductionSettings(db, c.get("workspaceId")))
          .defaultProjectId;
      return projectId
        ? (await probeProjectPermission(c, projectId, needed)) === "ok"
        : hasWorkspacePermission(c, needed);
    },
  };
}

/** Whoever makes stock create tasks in a project may create one there. */
async function assertMayCreateTasks(
  c: Context,
  projectId: string | null | undefined,
) {
  if (!projectId) return;
  await assertProjectPermission(
    c,
    projectId,
    { task: ["create"] },
    {
      notFound: "Project not found",
      forbidden: "Missing task:create in the chosen project",
    },
  );
}

const inventoryStock = apiRouter<Variables>()
  .openapi(itemOptionsRoute, async (c) =>
    c.json(
      await itemOptions({
        workspaceId: c.get("workspaceId"),
        ...c.req.valid("query"),
      }),
      200,
    ),
  )
  .openapi(binOptionsRoute, async (c) =>
    c.json(
      await binOptions({
        workspaceId: c.get("workspaceId"),
        ...c.req.valid("query"),
      }),
      200,
    ),
  )
  .openapi(listStockRoute, async (c) =>
    c.json(
      await listStock({
        workspaceId: c.get("workspaceId"),
        ...c.req.valid("query"),
      }),
      200,
    ),
  )
  .openapi(movementsRoute, async (c) =>
    c.json(
      await listMovements({
        workspaceId: c.get("workspaceId"),
        ...c.req.valid("query"),
      }),
      200,
    ),
  )
  .openapi(exportMovementsRoute, async (c) => {
    const { rows, truncated } = await exportMovements(
      { workspaceId: c.get("workspaceId"), ...c.req.valid("query") },
      MAX_EXPORT_ROWS,
    );
    let out = CSV_BOM + csvLine(MOVEMENT_CSV_HEADERS);
    for (const row of rows) out += csvLine(row);
    const date = new Date().toISOString().slice(0, 10);
    return new Response(out, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="stock-movements-${date}.csv"`,
        "Cache-Control": "no-store",
        "X-Margaya-Truncated": String(truncated),
      },
    });
  })
  .openapi(openingImportRoute, async (c) =>
    c.json(
      await importOpeningStock({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        ...c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(itemStockRoute, async (c) =>
    c.json(
      await itemStock({
        workspaceId: c.get("workspaceId"),
        itemId: c.req.valid("param").itemId,
        hiddenProjectIds: await requestHiddenProjectIds(c),
      }),
      200,
    ),
  )
  .openapi(itemSettingsRoute, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { itemId, siteId } = c.req.valid("param");
    const patch = c.req.valid("json");
    await assertMayCreateTasks(c, patch.reorderProjectId);
    const hiddenProjectIds = await requestHiddenProjectIds(c);
    await updateItemSettings({
      workspaceId,
      itemId,
      siteId,
      userId: c.get("userId"),
      hiddenProjectIds,
      patch,
    });
    return c.json(
      await itemStock({ workspaceId, itemId, hiddenProjectIds }),
      200,
    );
  })
  .openapi(listKanbanRoute, async (c) =>
    c.json(
      await listKanban({
        workspaceId: c.get("workspaceId"),
        hiddenProjectIds: await requestHiddenProjectIds(c),
        ...c.req.valid("query"),
      }),
      200,
    ),
  )
  .openapi(createKanbanRoute, async (c) => {
    const workspaceId = c.get("workspaceId");
    const card = c.req.valid("json");
    await assertMayCreateTasks(c, card.projectId);
    const hiddenProjectIds = await requestHiddenProjectIds(c);
    const id = await createKanban({
      workspaceId,
      userId: c.get("userId"),
      hiddenProjectIds,
      card,
      rights: await kanbanOrderRights(c),
    });
    return c.json(await getKanban(workspaceId, id, hiddenProjectIds), 200);
  })
  .openapi(getKanbanRoute, async (c) =>
    c.json(
      await getKanban(
        c.get("workspaceId"),
        c.req.valid("param").kanbanId,
        await requestHiddenProjectIds(c),
      ),
      200,
    ),
  )
  .openapi(updateKanbanRoute, async (c) => {
    const workspaceId = c.get("workspaceId");
    const id = c.req.valid("param").kanbanId;
    const patch = c.req.valid("json");
    const hiddenProjectIds = await requestHiddenProjectIds(c);
    const { project } = await getKanban(workspaceId, id, hiddenProjectIds);
    if (patch.projectId !== project?.id) {
      await assertMayCreateTasks(c, patch.projectId);
    }
    await updateKanban({
      workspaceId,
      id,
      userId: c.get("userId"),
      hiddenProjectIds,
      patch,
      rights: await kanbanOrderRights(c),
    });
    return c.json(await getKanban(workspaceId, id, hiddenProjectIds), 200);
  })
  .openapi(deleteKanbanRoute, async (c) =>
    c.json(
      await deleteKanban({
        workspaceId: c.get("workspaceId"),
        id: c.req.valid("param").kanbanId,
        userId: c.get("userId"),
      }),
      200,
    ),
  )
  .openapi(scanKanbanRoute, async (c) =>
    c.json(
      await scanKanban({
        workspaceId: c.get("workspaceId"),
        id: c.req.valid("param").kanbanId,
        userId: c.get("userId"),
        hiddenProjectIds: await requestHiddenProjectIds(c),
        idempotencyKey: c.req.valid("json")?.idempotencyKey,
      }),
      200,
    ),
  )
  .openapi(listBinsRoute, async (c) =>
    c.json(
      await listBins({
        workspaceId: c.get("workspaceId"),
        ...c.req.valid("query"),
      }),
      200,
    ),
  )
  .openapi(createBinRoute, async (c) => {
    const workspaceId = c.get("workspaceId");
    const id = await createBin(
      workspaceId,
      c.get("userId"),
      c.req.valid("json"),
    );
    return c.json(await binDetail(workspaceId, id), 200);
  })
  // Named paths come before /locations/{binId}.
  .openapi(adoptableRoute, async (c) =>
    c.json(
      await adoptableLocations({
        workspaceId: c.get("workspaceId"),
        ...c.req.valid("query"),
      }),
      200,
    ),
  )
  .openapi(adoptRoute, async (c) =>
    c.json(
      await adoptLocations(
        c.get("workspaceId"),
        c.get("userId"),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(getBinRoute, async (c) =>
    c.json(
      await binDetail(c.get("workspaceId"), c.req.valid("param").binId),
      200,
    ),
  )
  .openapi(binContentsRoute, async (c) => {
    const workspaceId = c.get("workspaceId");
    const bin = await loadBinRow(workspaceId, c.req.valid("param").binId);
    return c.json(
      await binContents({
        workspaceId,
        binId: bin.registerItemId,
        ...c.req.valid("query"),
      }),
      200,
    );
  })
  .openapi(updateBinRoute, async (c) => {
    const workspaceId = c.get("workspaceId");
    const bin = await loadBinRow(workspaceId, c.req.valid("param").binId);
    await updateBin(bin, c.get("userId"), c.req.valid("json"));
    return c.json(await binDetail(workspaceId, bin.registerItemId), 200);
  })
  .openapi(deleteBinRoute, async (c) => {
    const bin = await loadBinRow(
      c.get("workspaceId"),
      c.req.valid("param").binId,
    );
    return c.json(
      await deleteBin(
        bin,
        c.get("userId"),
        c.req.valid("query").keepInRegister,
      ),
      200,
    );
  });

export default inventoryStock
  .route("/", handlingUnitRoutes)
  // Supply and demand next to stock (supply-routes.ts).
  .route("/", supplyRoutes)
  // The list of storage types (storage-type-routes.ts).
  .route("/", storageTypeRoutes);
