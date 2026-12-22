import { requireInventoryApp } from "../inventory/platform";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  createStorageType,
  deleteStorageType,
  listStorageTypes,
  renameStorageType,
} from "./storage-types";
import { MAX_STORAGE_TYPE } from "./types";

// The workspace's list of storage types (storage-types.ts). Reading needs
// stock:read; changing the list needs workspace:manage_settings. The
// Inventory app must be on.

type Variables = BaseVariables & { workspaceId: string };
type Permissions = Parameters<typeof requireWorkspacePermission>[0];

const TAGS = ["Inventory"];
const guarded = (permissions: Permissions) =>
  [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(permissions),
    requireInventoryApp(),
  ] as const;
const READ = { stock: ["read"] } satisfies Permissions;
const ADMIN = { workspace: ["manage_settings"] } satisfies Permissions;

const workspaceParam = z.object({ workspaceId: z.string() });
const typeParam = z.object({ workspaceId: z.string(), typeId: z.string() });
const nameBody = z.object({
  name: z
    .string()
    .min(1)
    .max(MAX_STORAGE_TYPE * 2)
    .openapi({
      description: `Saved in lower case with single spaces; at most ${MAX_STORAGE_TYPE} characters.`,
      example: "cold",
    }),
});
const jsonBody = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

export const storageTypeListSchema = z
  .object({
    storageTypes: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        locations: z.number().int().openapi({
          description: "Locations that carry this type.",
        }),
        rules: z.number().int().openapi({
          description: "Storage rules that ask for this type.",
        }),
      }),
    ),
  })
  .openapi("StorageTypeList");

const refused = {
  403: errorResponse(
    "Missing permission, or the Inventory app is off (code APP_DISABLED)",
  ),
  404: errorResponse("Not found in this workspace"),
};

const listRoute = createRoute({
  method: "get",
  operationId: "listStorageTypes",
  path: "/{workspaceId}/storage-types",
  tags: TAGS,
  summary: "List the storage types",
  description:
    "The types locations carry and storage rules ask for, with how many use each. Needs stock:read.",
  middleware: [...guarded(READ)] as const,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The storage types", storageTypeListSchema),
    ...refused,
  },
});

const createTypeRoute = createRoute({
  method: "post",
  operationId: "createStorageType",
  path: "/{workspaceId}/storage-types",
  tags: TAGS,
  summary: "Add a storage type",
  description: "Needs workspace:manage_settings.",
  middleware: [...guarded(ADMIN)] as const,
  request: { params: workspaceParam, body: jsonBody(nameBody) },
  responses: {
    200: jsonResponse("The storage types", storageTypeListSchema),
    400: errorResponse("The name is empty or too long"),
    ...refused,
    409: errorResponse("The name is taken, or the list is full"),
  },
});

const renameTypeRoute = createRoute({
  method: "patch",
  operationId: "renameStorageType",
  path: "/{workspaceId}/storage-types/{typeId}",
  tags: TAGS,
  summary: "Rename a storage type",
  description:
    "Every location and storage rule that names the type gets the new name. Needs workspace:manage_settings.",
  middleware: [...guarded(ADMIN)] as const,
  request: { params: typeParam, body: jsonBody(nameBody) },
  responses: {
    200: jsonResponse("The storage types", storageTypeListSchema),
    400: errorResponse("The name is empty or too long"),
    ...refused,
    409: errorResponse("The name is taken"),
  },
});

const deleteTypeRoute = createRoute({
  method: "delete",
  operationId: "deleteStorageType",
  path: "/{workspaceId}/storage-types/{typeId}",
  tags: TAGS,
  summary: "Delete a storage type nothing uses",
  description:
    "Refused (409) while a location or storage rule names it. Needs workspace:manage_settings.",
  middleware: [...guarded(ADMIN)] as const,
  request: { params: typeParam },
  responses: {
    200: jsonResponse("The storage types", storageTypeListSchema),
    ...refused,
    409: errorResponse("A location or rule uses the type"),
  },
});

const storageTypeRoutes = apiRouter<Variables>()
  .openapi(listRoute, async (c) =>
    c.json(await listStorageTypes(c.req.valid("param").workspaceId), 200),
  )
  .openapi(createTypeRoute, async (c) =>
    c.json(
      await createStorageType(
        { workspaceId: c.get("workspaceId"), userId: c.get("userId") },
        c.req.valid("json").name,
      ),
      200,
    ),
  )
  .openapi(renameTypeRoute, async (c) =>
    c.json(
      await renameStorageType(
        { workspaceId: c.get("workspaceId"), userId: c.get("userId") },
        c.req.valid("param").typeId,
        c.req.valid("json").name,
      ),
      200,
    ),
  )
  .openapi(deleteTypeRoute, async (c) =>
    c.json(
      await deleteStorageType(
        { workspaceId: c.get("workspaceId"), userId: c.get("userId") },
        c.req.valid("param").typeId,
      ),
      200,
    ),
  );

export default storageTypeRoutes;
