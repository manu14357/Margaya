import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { assertRecordAccess } from "../app-record/access";
import { getAppRecordType, type PermissionMap } from "../app-record/registry";
import { requireEntitlement } from "../billing/require-entitlement-middleware";
import { publishEvent } from "../events";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { isWorkspaceGuest } from "../project/visibility";
import { assertRecordWriteAccess } from "../record-file/access";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { appDisabledError, isWorkspaceAppEnabled } from "../workspace-app/gate";
import {
  deletedSchema,
  recordFieldDefinitionListSchema,
  recordFieldDefinitionSchema,
  recordFieldValuesSchema,
  recordTagsSchema,
  tagSuggestionsSchema,
} from "./response";
import {
  createFieldDefinitionBody,
  fieldDefinitionParam,
  fieldTypeParam,
  listDefinitionsQuery,
  recordParam,
  setFieldValuesBody,
  setTagsBody,
  tagSuggestionQuery,
  updateFieldDefinitionBody,
} from "./schema";
import {
  createFieldDefinition,
  deleteFieldDefinition,
  listFieldDefinitions,
  readFieldValues,
  readTags,
  setFieldValues,
  setTags,
  tagSuggestions,
  updateFieldDefinition,
} from "./service";

// Custom fields and tags on app records (tag "Record fields"), mounted under
// /workspace. Field definitions are settings (workspace:manage_settings);
// values and tags follow the record gate (record type permission, app
// switch, visibility) and, for values, the record type's own edit rule.

const TAGS = ["Record fields"];
const ERRORS = {
  403: errorResponse(
    "No workspace access, a missing permission, or the record type's app is off (code APP_DISABLED)",
  ),
  404: errorResponse("Unknown record type, record or field"),
} as const;

type Variables = BaseVariables & { workspaceId: string };

function jsonBody<T>(schema: T) {
  return { required: true, content: { "application/json": { schema } } };
}

/** A known record type with its app on, the caller holding `need`. */
async function assertRecordType(
  c: Context,
  workspaceId: string,
  recordType: string,
  need: "read" | PermissionMap,
) {
  const definition = getAppRecordType(recordType);
  if (!definition)
    throw new HTTPException(404, { message: "Unknown record type" });
  if (await isWorkspaceGuest(c.get("userId"), workspaceId)) {
    throw new HTTPException(404, { message: "Unknown record type" });
  }
  const permission = need === "read" ? definition.permissions.read : need;
  if (!(await hasWorkspacePermission(c, permission))) {
    throw new HTTPException(403, { message: "Insufficient permissions" });
  }
  if (!(await isWorkspaceAppEnabled(workspaceId, definition.appKey))) {
    throw appDisabledError(definition.appKey);
  }
  return definition;
}

const MANAGE = { workspace: ["manage_settings"] };

const listDefinitionsRoute = createRoute({
  method: "get",
  operationId: "listRecordFields",
  path: "/{workspaceId}/record-fields/{recordType}",
  tags: TAGS,
  summary: "List a record type's custom fields",
  description:
    "The workspace's custom fields for a record type, in order. Archived fields are left out unless includeArchived=true. Needs the record type's read permission and its app on.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: fieldTypeParam, query: listDefinitionsQuery },
  responses: {
    200: jsonResponse("The fields", recordFieldDefinitionListSchema),
    ...ERRORS,
  },
});

const createDefinitionRoute = createRoute({
  method: "post",
  operationId: "createRecordField",
  path: "/{workspaceId}/record-fields/{recordType}",
  tags: TAGS,
  summary: "Add a custom field to a record type",
  description:
    "Adds a field (text, number, date, dropdown, boolean, multi_select or url) at the end. Its type is fixed once created. Needs workspace:manage_settings and the record type's app on.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(MANAGE),
    requireEntitlement,
  ] as const,
  request: {
    params: fieldTypeParam,
    body: jsonBody(createFieldDefinitionBody),
  },
  responses: {
    200: jsonResponse("The new field", recordFieldDefinitionSchema),
    400: errorResponse("Invalid field, or too many fields"),
    ...ERRORS,
  },
});

const updateDefinitionRoute = createRoute({
  method: "patch",
  operationId: "updateRecordField",
  path: "/{workspaceId}/record-fields/{recordType}/{fieldId}",
  tags: TAGS,
  summary: "Update a custom field",
  description:
    "Renames, reorders, archives or restores a field, changes whether it is required, or changes a list field's choices (a choice records still use can't be removed). Needs workspace:manage_settings and the record type's app on.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(MANAGE),
  ] as const,
  request: {
    params: fieldDefinitionParam,
    body: jsonBody(updateFieldDefinitionBody),
  },
  responses: {
    200: jsonResponse("The field", recordFieldDefinitionSchema),
    400: errorResponse("Invalid change"),
    ...ERRORS,
    409: errorResponse("A removed choice is still used by records"),
  },
});

const deleteDefinitionRoute = createRoute({
  method: "delete",
  operationId: "deleteRecordField",
  path: "/{workspaceId}/record-fields/{recordType}/{fieldId}",
  tags: TAGS,
  summary: "Delete a custom field",
  description:
    "Deletes the field and every record's value of it. Archive it instead to keep the values. Needs workspace:manage_settings and the record type's app on.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(MANAGE),
  ] as const,
  request: { params: fieldDefinitionParam },
  responses: {
    200: jsonResponse("Whether a field was deleted", deletedSchema),
    ...ERRORS,
  },
});

const readValuesRoute = createRoute({
  method: "get",
  operationId: "getRecordFieldValues",
  path: "/{workspaceId}/records/{recordType}/{recordId}/fields",
  tags: TAGS,
  summary: "Get a record's custom field values",
  description:
    "The record type's active fields with this record's values. Needs the record type's read permission, the record visible to the caller and the app on.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: recordParam },
  responses: {
    200: jsonResponse("The fields and values", recordFieldValuesSchema),
    ...ERRORS,
  },
});

const setValuesRoute = createRoute({
  method: "put",
  operationId: "setRecordFieldValues",
  path: "/{workspaceId}/records/{recordType}/{recordId}/fields",
  tags: TAGS,
  summary: "Set a record's custom field values",
  description:
    "Saves the values sent in one step with one history entry; fields left out keep their value. Values are checked against the field's type and choices, and required fields can't be cleared. Needs the record type's update permission, a record that allows edits and the app on.",
  middleware: [workspaceAccess.fromParam(), requireEntitlement] as const,
  request: { params: recordParam, body: jsonBody(setFieldValuesBody) },
  responses: {
    200: jsonResponse("The fields and values", recordFieldValuesSchema),
    400: errorResponse("An unknown field or an invalid value"),
    ...ERRORS,
    409: errorResponse("The record can't be changed in its current state"),
  },
});

const readTagsRoute = createRoute({
  method: "get",
  operationId: "getRecordTags",
  path: "/{workspaceId}/records/{recordType}/{recordId}/tags",
  tags: TAGS,
  summary: "Get a record's tags",
  description:
    "The record's tags. Needs the record type's read permission, the record visible to the caller and the app on.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: recordParam },
  responses: {
    200: jsonResponse("The tags", recordTagsSchema),
    ...ERRORS,
  },
});

const setTagsRoute = createRoute({
  method: "put",
  operationId: "setRecordTags",
  path: "/{workspaceId}/records/{recordType}/{recordId}/tags",
  tags: TAGS,
  summary: "Set a record's tags",
  description:
    "Replaces the record's tags (trimmed, unique ignoring case, at most 30 of up to 40 characters) and writes the record's history. Needs the record type's update permission and the app on.",
  middleware: [workspaceAccess.fromParam(), requireEntitlement] as const,
  request: { params: recordParam, body: jsonBody(setTagsBody) },
  responses: {
    200: jsonResponse("The tags", recordTagsSchema),
    ...ERRORS,
  },
});

const suggestionsRoute = createRoute({
  method: "get",
  operationId: "listRecordTagSuggestions",
  path: "/{workspaceId}/record-tags/{recordType}",
  tags: TAGS,
  summary: "List tag suggestions",
  description:
    "Tags already used on records of the type, most used first (at most 50), optionally matching q. Needs the record type's read permission and its app on.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: fieldTypeParam, query: tagSuggestionQuery },
  responses: {
    200: jsonResponse("The tags", tagSuggestionsSchema),
    ...ERRORS,
  },
});

const recordField = apiRouter<Variables>()
  .openapi(listDefinitionsRoute, async (c) => {
    const { workspaceId, recordType } = c.req.valid("param");
    await assertRecordType(c, workspaceId, recordType, "read");
    const includeArchived = c.req.valid("query").includeArchived === "true";
    return c.json(
      {
        fields: await listFieldDefinitions(
          workspaceId,
          recordType,
          includeArchived,
        ),
      },
      200,
    );
  })
  .openapi(createDefinitionRoute, async (c) => {
    const { workspaceId, recordType } = c.req.valid("param");
    await assertRecordType(c, workspaceId, recordType, MANAGE);
    const field = await createFieldDefinition({
      workspaceId,
      recordType,
      ...c.req.valid("json"),
      actorId: c.get("userId"),
    });
    await publishEvent("record.fields_changed", {
      workspaceId,
      recordType,
      userId: c.get("userId"),
    });
    return c.json(field, 200);
  })
  .openapi(updateDefinitionRoute, async (c) => {
    const { workspaceId, recordType, fieldId } = c.req.valid("param");
    await assertRecordType(c, workspaceId, recordType, MANAGE);
    const field = await updateFieldDefinition(
      workspaceId,
      recordType,
      fieldId,
      c.req.valid("json"),
    );
    await publishEvent("record.fields_changed", {
      workspaceId,
      recordType,
      userId: c.get("userId"),
    });
    return c.json(field, 200);
  })
  .openapi(deleteDefinitionRoute, async (c) => {
    const { workspaceId, recordType, fieldId } = c.req.valid("param");
    await assertRecordType(c, workspaceId, recordType, MANAGE);
    const deleted = await deleteFieldDefinition(
      workspaceId,
      recordType,
      fieldId,
    );
    if (deleted) {
      await publishEvent("record.fields_changed", {
        workspaceId,
        recordType,
        userId: c.get("userId"),
      });
    }
    return c.json({ deleted }, 200);
  })
  .openapi(readValuesRoute, async (c) => {
    const params = c.req.valid("param");
    const access = await assertRecordWriteAccess(c, {
      ...params,
      need: "read",
    });
    return c.json(
      { fields: await readFieldValues(params), canEdit: access.editable },
      200,
    );
  })
  .openapi(setValuesRoute, async (c) => {
    const params = c.req.valid("param");
    await assertRecordWriteAccess(c, { ...params, need: "update" });
    const userId = c.get("userId");
    const changes = await setFieldValues(
      params,
      c.req.valid("json").values,
      userId,
    );
    if (Object.keys(changes).length > 0) {
      // Ids only: values may hold anything a field was made for.
      await publishEvent("record.fields_updated", { ...params, userId });
    }
    return c.json(
      { fields: await readFieldValues(params), canEdit: true },
      200,
    );
  })
  .openapi(readTagsRoute, async (c) => {
    const params = c.req.valid("param");
    const access = await assertRecordWriteAccess(c, {
      ...params,
      need: "read",
    });
    // Tags follow the update permission only, not the record's edit rule:
    // tagging a released record is filing, not changing it.
    const canEdit = await hasWorkspacePermission(
      c,
      access.definition.permissions.update,
    );
    return c.json({ tags: await readTags(params), canEdit }, 200);
  })
  .openapi(setTagsRoute, async (c) => {
    const params = c.req.valid("param");
    await assertRecordAccess(c, { ...params, need: "update" });
    const userId = c.get("userId");
    const result = await setTags(params, c.req.valid("json").tags, userId);
    if (result.added.length > 0 || result.removed.length > 0) {
      await publishEvent("record.tags_updated", { ...params, userId });
    }
    return c.json({ tags: result.tags, canEdit: true }, 200);
  })
  .openapi(suggestionsRoute, async (c) => {
    const { workspaceId, recordType } = c.req.valid("param");
    await assertRecordType(c, workspaceId, recordType, "read");
    return c.json(
      {
        tags: await tagSuggestions(
          workspaceId,
          recordType,
          c.req.valid("query").q,
        ),
      },
      200,
    );
  });

export default recordField;
