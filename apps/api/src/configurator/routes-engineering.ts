import type { Context } from "hono";
import { apiRouter, createRoute, jsonResponse } from "../openapi";
import { preflightResponses } from "../utils/posting";
import {
  addEbomLine,
  buildMbom,
  deleteEbomLine,
  ebomFromMethod,
  ebomView,
  markMbomReviewed,
  reviewsNeeded,
  updateEbomLine,
} from "./ebom";
import { runImport } from "./import";
import {
  createMaterialItem,
  deleteProperty,
  getEngineeringSettings,
  itemMaterialOf,
  listProperties,
  saveProperty,
  setItemMaterial,
  updateEngineeringSettings,
} from "./materials";
import {
  builtMbomSchema,
  createdItemSchema,
  ebomReviewListSchema,
  ebomSchema,
  engineeringSettingsSchema,
  importResultSchema,
  itemMaterialSchema,
  materialPropertyListSchema,
} from "./response";
import {
  conflict,
  denied,
  invalid,
  itemGone,
  json,
  onItem,
  onWorkspace,
  unprocessable,
  type Variables,
} from "./route-kit";
import {
  buildMbomBody,
  ebomLineBody,
  ebomLineParam,
  ebomLinePatch,
  engineeringSettingsBody,
  importBody,
  itemMaterialBody,
  itemParam,
  materialItemBody,
  propertyBody,
  propertyParam,
  workspaceParam,
} from "./schema";

// Engineering (tag "Engineering"): material properties and the material
// number pattern, an item's material, the engineering BOM with its compare
// and "Build manufacturing BOM", and the import of items, BOMs and files.
// Reads need item:read (the EBOM item_method:read); properties and the
// pattern item_settings:manage; an item's material item:update; the EBOM
// item_method:update. Items app on.

const TAGS = ["Engineering"];
const userOf = (c: Context) => c.get("userId") as string;
const ITEM_READ = { item: ["read"] };
const SETTINGS = { item: ["read"], item_settings: ["manage"] };
const METHOD_READ = { item: ["read"], item_method: ["read"] };
const METHOD_WRITE = { item: ["read"], item_method: ["read", "update"] };

const propertiesRoute = createRoute({
  method: "get",
  operationId: "listMaterialProperties",
  path: "/{workspaceId}/materials",
  tags: TAGS,
  summary: "List material properties",
  description:
    "Substances, forms, grades, finishes and dimensions, archived ones too. Needs item:read.",
  middleware: onWorkspace(ITEM_READ),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The properties", materialPropertyListSchema),
    403: denied("item:read"),
  },
});

const savePropertyRoute = createRoute({
  method: "put",
  operationId: "saveMaterialProperty",
  path: "/{workspaceId}/materials",
  tags: TAGS,
  summary: "Add or change a material property",
  description:
    "A grade or finish belongs to a substance, a dimension to a form. The code (up to 10 characters) goes into material numbers. Needs item_settings:manage.",
  middleware: onWorkspace(SETTINGS),
  request: { params: workspaceParam, body: json(propertyBody) },
  responses: {
    200: jsonResponse("The properties", materialPropertyListSchema),
    400: invalid,
    403: denied("item_settings:manage"),
    404: itemGone,
    409: conflict,
    422: unprocessable,
  },
});

const deletePropertyRoute = createRoute({
  method: "delete",
  operationId: "deleteMaterialProperty",
  path: "/{workspaceId}/materials/{propertyId}",
  tags: TAGS,
  summary: "Delete a material property",
  description:
    "Refused while items use it; archive it instead. Needs item_settings:manage.",
  middleware: onWorkspace(SETTINGS),
  request: { params: propertyParam },
  responses: {
    200: jsonResponse("The properties", materialPropertyListSchema),
    403: denied("item_settings:manage"),
    404: itemGone,
    409: conflict,
  },
});

const settingsRoute = createRoute({
  method: "get",
  operationId: "getEngineeringSettings",
  path: "/{workspaceId}/settings",
  tags: TAGS,
  summary: "Get the engineering settings",
  description: "The material number pattern. Needs item:read.",
  middleware: onWorkspace(ITEM_READ),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The settings", engineeringSettingsSchema),
    403: denied("item:read"),
  },
});

const updateSettingsRoute = createRoute({
  method: "patch",
  operationId: "updateEngineeringSettings",
  path: "/{workspaceId}/settings",
  tags: TAGS,
  summary: "Change the engineering settings",
  description: "Needs item_settings:manage.",
  middleware: onWorkspace(SETTINGS),
  request: { params: workspaceParam, body: json(engineeringSettingsBody) },
  responses: {
    200: jsonResponse("The settings", engineeringSettingsSchema),
    400: invalid,
    403: denied("item_settings:manage"),
  },
});

const itemMaterialRoute = createRoute({
  method: "get",
  operationId: "getItemMaterial",
  path: "/item/{itemId}/material",
  tags: TAGS,
  summary: "Get an item's material properties",
  description: "Null when none are set. Needs item:read.",
  middleware: onItem(ITEM_READ),
  request: { params: itemParam },
  responses: {
    200: jsonResponse("The material", itemMaterialSchema),
    403: denied("item:read"),
    404: itemGone,
  },
});

const setItemMaterialRoute = createRoute({
  method: "put",
  operationId: "setItemMaterial",
  path: "/item/{itemId}/material",
  tags: TAGS,
  summary: "Set an item's material properties",
  description: "All empty removes them. Needs item:update.",
  middleware: onItem({ item: ["read", "update"] }),
  request: { params: itemParam, body: json(itemMaterialBody) },
  responses: {
    200: jsonResponse("The material", itemMaterialSchema),
    400: invalid,
    403: denied("item:update"),
    404: itemGone,
  },
});

const createMaterialRoute = createRoute({
  method: "post",
  operationId: "createMaterialItem",
  path: "/{workspaceId}/material-items",
  tags: TAGS,
  summary: "Create a material item from its properties",
  description:
    "A bought material item named after its properties, numbered by the material number pattern (else the item sequence). Needs item:create.",
  middleware: onWorkspace({ item: ["read", "create"] }),
  request: { params: workspaceParam, body: json(materialItemBody) },
  responses: {
    200: jsonResponse("The new item", createdItemSchema),
    400: invalid,
    403: denied("item:create"),
    409: conflict,
  },
});

const ebomRoute = createRoute({
  method: "get",
  operationId: "getEngineeringBom",
  path: "/item/{itemId}/ebom",
  tags: TAGS,
  summary: "Get an item's engineering BOM",
  description:
    "Its lines, the side-by-side compare with the manufacturing BOM (the active method, else the newest draft) and whether that needs a review. Needs item_method:read.",
  middleware: onItem(METHOD_READ),
  request: { params: itemParam },
  responses: {
    200: jsonResponse("The engineering BOM", ebomSchema),
    403: denied("item_method:read"),
    404: itemGone,
  },
});

const ebomWriteErrors = {
  400: invalid,
  403: denied("item_method:update"),
  404: itemGone,
  409: conflict,
  422: unprocessable,
};

const addEbomLineRoute = createRoute({
  method: "post",
  operationId: "addEngineeringBomLine",
  path: "/item/{itemId}/ebom/lines",
  tags: TAGS,
  summary: "Add an engineering BOM line",
  description:
    "A change after a manufacturing BOM was built flags it for review. Needs item_method:update.",
  middleware: onItem(METHOD_WRITE),
  request: { params: itemParam, body: json(ebomLineBody) },
  responses: {
    200: jsonResponse("The engineering BOM", ebomSchema),
    ...ebomWriteErrors,
  },
});

const updateEbomLineRoute = createRoute({
  method: "patch",
  operationId: "updateEngineeringBomLine",
  path: "/item/{itemId}/ebom/lines/{lineId}",
  tags: TAGS,
  summary: "Change an engineering BOM line",
  description: "Needs item_method:update.",
  middleware: onItem(METHOD_WRITE),
  request: { params: ebomLineParam, body: json(ebomLinePatch) },
  responses: {
    200: jsonResponse("The engineering BOM", ebomSchema),
    ...ebomWriteErrors,
  },
});

const deleteEbomLineRoute = createRoute({
  method: "delete",
  operationId: "deleteEngineeringBomLine",
  path: "/item/{itemId}/ebom/lines/{lineId}",
  tags: TAGS,
  summary: "Delete an engineering BOM line",
  description: "Needs item_method:update.",
  middleware: onItem(METHOD_WRITE),
  request: { params: ebomLineParam },
  responses: {
    200: jsonResponse("The engineering BOM", ebomSchema),
    ...ebomWriteErrors,
  },
});

const startFromMethodRoute = createRoute({
  method: "post",
  operationId: "startEngineeringBomFromMethod",
  path: "/item/{itemId}/ebom/from-method",
  tags: TAGS,
  summary: "Start the engineering BOM from the make method",
  description:
    "Copies the current method's lines into an empty engineering BOM. Needs item_method:update.",
  middleware: onItem(METHOD_WRITE),
  request: { params: itemParam },
  responses: {
    200: jsonResponse("The engineering BOM", ebomSchema),
    ...ebomWriteErrors,
  },
});

const buildRoute = createRoute({
  method: "post",
  operationId: "buildManufacturingBom",
  path: "/item/{itemId}/ebom/build",
  tags: TAGS,
  summary: "Build the manufacturing BOM",
  description:
    "Writes a new draft make method from the engineering BOM: phantoms replaced by their own lines, left-out lines dropped, line types as set. Every BOM line check applies; activate the draft as usual. Needs item_method:update.",
  middleware: onItem(METHOD_WRITE),
  request: { params: itemParam, body: json(buildMbomBody) },
  responses: {
    200: jsonResponse("The new draft", builtMbomSchema),
    400: invalid,
    403: denied("item_method:update"),
    404: itemGone,
    409: preflightResponses[409],
    422: preflightResponses[422],
  },
});

const reviewedRoute = createRoute({
  method: "post",
  operationId: "markManufacturingBomReviewed",
  path: "/item/{itemId}/ebom/reviewed",
  tags: TAGS,
  summary: "Mark the manufacturing BOM reviewed",
  description:
    "Clears the review flag until the engineering BOM changes again. Needs item_method:update.",
  middleware: onItem(METHOD_WRITE),
  request: { params: itemParam },
  responses: {
    200: jsonResponse("The engineering BOM", ebomSchema),
    ...ebomWriteErrors,
  },
});

const reviewsRoute = createRoute({
  method: "get",
  operationId: "listManufacturingBomReviews",
  path: "/{workspaceId}/ebom-reviews",
  tags: TAGS,
  summary: "List manufacturing BOMs to review",
  description:
    "Items whose engineering BOM changed after their manufacturing BOM was built. Needs item_method:read.",
  middleware: onWorkspace(METHOD_READ),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The items", ebomReviewListSchema),
    403: denied("item_method:read"),
  },
});

const importRoute = createRoute({
  method: "post",
  operationId: "importEngineeringData",
  path: "/{workspaceId}/import",
  tags: TAGS,
  summary: "Import items, BOMs and files",
  description:
    "Items by your system's key (kept as the item's external reference): new keys add items, known keys update only what differs. BOM lines per parent: a new draft method only when they differ from the current one. Files (base64) are added once per item, name and size. Sending the same data again changes nothing. Each row answers on its own. Needs item:create, item:update and item_method:update.",
  middleware: onWorkspace({
    item: ["read", "create", "update"],
    item_method: ["read", "update"],
  }),
  request: { params: workspaceParam, body: json(importBody) },
  responses: {
    200: jsonResponse("What happened to each row", importResultSchema),
    400: invalid,
    403: denied("item:create, item:update and item_method:update"),
  },
});

const engineeringRoutes = apiRouter<Variables>()
  .openapi(propertiesRoute, async (c) =>
    c.json(await listProperties(c.req.valid("param").workspaceId), 200),
  )
  .openapi(savePropertyRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    await saveProperty(workspaceId, userOf(c), c.req.valid("json"));
    return c.json(await listProperties(workspaceId), 200);
  })
  .openapi(deletePropertyRoute, async (c) => {
    const { workspaceId, propertyId } = c.req.valid("param");
    await deleteProperty(workspaceId, userOf(c), propertyId);
    return c.json(await listProperties(workspaceId), 200);
  })
  .openapi(settingsRoute, async (c) =>
    c.json(await getEngineeringSettings(c.req.valid("param").workspaceId), 200),
  )
  .openapi(updateSettingsRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    await updateEngineeringSettings(
      workspaceId,
      userOf(c),
      c.req.valid("json"),
    );
    return c.json(await getEngineeringSettings(workspaceId), 200);
  })
  .openapi(itemMaterialRoute, async (c) =>
    c.json(await itemMaterialOf(c.get("item").id), 200),
  )
  .openapi(setItemMaterialRoute, async (c) =>
    c.json(
      await setItemMaterial(c.get("item"), userOf(c), c.req.valid("json")),
      200,
    ),
  )
  .openapi(createMaterialRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { name, unitId, ...choice } = c.req.valid("json");
    const item = await createMaterialItem({
      workspaceId,
      userId: userOf(c),
      choice,
      name,
      unitId,
    });
    return c.json({ id: item.id, number: item.number, name: item.name }, 200);
  })
  .openapi(ebomRoute, async (c) => c.json(await ebomView(c.get("item")), 200))
  .openapi(addEbomLineRoute, async (c) => {
    await addEbomLine(c.get("item"), userOf(c), c.req.valid("json"));
    return c.json(await ebomView(c.get("item")), 200);
  })
  .openapi(updateEbomLineRoute, async (c) => {
    await updateEbomLine(
      c.get("item"),
      userOf(c),
      c.req.valid("param").lineId,
      c.req.valid("json"),
    );
    return c.json(await ebomView(c.get("item")), 200);
  })
  .openapi(deleteEbomLineRoute, async (c) => {
    await deleteEbomLine(c.get("item"), userOf(c), c.req.valid("param").lineId);
    return c.json(await ebomView(c.get("item")), 200);
  })
  .openapi(startFromMethodRoute, async (c) => {
    await ebomFromMethod(c.get("item"), userOf(c));
    return c.json(await ebomView(c.get("item")), 200);
  })
  .openapi(buildRoute, async (c) => {
    const built = await buildMbom(
      c.get("item"),
      userOf(c),
      c.req.valid("json").acknowledgedWarnings,
    );
    return c.json(built, 200);
  })
  .openapi(reviewedRoute, async (c) => {
    await markMbomReviewed(c.get("item"), userOf(c));
    return c.json(await ebomView(c.get("item")), 200);
  })
  .openapi(reviewsRoute, async (c) =>
    c.json(await reviewsNeeded(c.req.valid("param").workspaceId), 200),
  )
  .openapi(importRoute, async (c) => {
    const body = c.req.valid("json");
    const result = await runImport({
      workspaceId: c.req.valid("param").workspaceId,
      userId: userOf(c),
      items: body.items,
      bomLines: body.bomLines,
      files: body.files,
    });
    return c.json(result, 200);
  });

export default engineeringRoutes;
