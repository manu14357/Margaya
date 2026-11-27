import { requireEntitlement } from "../billing/require-entitlement-middleware";
import {
  createRoute,
  errorResponse,
  jsonResponse,
  responseTimestamp,
  z,
} from "../openapi";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { whiteboardRoute } from "./middleware";
import { whiteboardElementSchema, whiteboardSettingsSchema } from "./response";
import { whiteboardParam } from "./schema";
import {
  WHITEBOARD_VERSION_KINDS,
  WHITEBOARD_VERSION_LIMITS,
} from "./versions";

// Routes for a board's version history (/api/whiteboard/{id}/versions).
// Reads need whiteboard:read; saving and restoring need whiteboard:update
// on a board that is not locked or archived.

const TAGS = ["Whiteboards"];
const FEATURE_OFF =
  "the Whiteboards feature is turned off for the board's project";
const NOT_FOUND =
  "Unknown whiteboard or version, a board in the trash, or one in a project the caller can't see";
const LOCKED = "The whiteboard is locked or archived";

// ---------------------------------------------------------------------------
// Request schemas

export const whiteboardVersionParam = whiteboardParam.extend({
  versionId: z.string().min(1).openapi({ description: "The version's id." }),
});

export const saveWhiteboardVersionBody = z
  .object({
    name: z
      .string()
      .trim()
      .max(WHITEBOARD_VERSION_LIMITS.nameLength)
      .nullable()
      .optional()
      .openapi({
        description: `An optional name for the version, at most ${WHITEBOARD_VERSION_LIMITS.nameLength} characters.`,
      }),
  })
  .strict();

// ---------------------------------------------------------------------------
// Response schemas

const versionShape = {
  id: z.string(),
  whiteboardId: z.string(),
  kind: z.enum(WHITEBOARD_VERSION_KINDS).openapi({
    description:
      "auto: the board as it was before an editing session (at most one every 10 minutes); manual: saved by someone; restore: the content a restore put back.",
  }),
  name: z
    .string()
    .nullable()
    .openapi({ description: "The name of a manual version, if any." }),
  createdById: z.string().nullable().openapi({
    description:
      "Who saved it: the last editor for automatic versions, the person who saved or restored otherwise.",
  }),
  contributorIds: z.array(z.string()).openapi({
    description: "Everyone whose edits the version holds, as far as known.",
  }),
  elementCount: z.number().int(),
  restoredFromId: z.string().nullable().openapi({
    description: "For restore versions, the version that was restored.",
  }),
  savedAt: responseTimestamp,
  createdAt: responseTimestamp,
  canDelete: z.boolean().openapi({
    description:
      "Whether the caller may delete it: manual versions only, by the person who saved it (with whiteboard:update) or with whiteboard:delete.",
  }),
};

export const whiteboardVersionSchema = z
  .object(versionShape)
  .openapi("WhiteboardVersion");

export const whiteboardVersionListSchema = z
  .object({ versions: z.array(whiteboardVersionSchema) })
  .openapi("WhiteboardVersionList");

export const whiteboardVersionDetailSchema = z
  .object({
    ...versionShape,
    elements: z.array(whiteboardElementSchema),
    settings: whiteboardSettingsSchema,
  })
  .openapi("WhiteboardVersionDetail");

export const whiteboardVersionRestoreSchema = z
  .object({
    restored: z.boolean().openapi({
      description:
        "False when the board already showed the version's content (nothing changed).",
    }),
    version: whiteboardVersionSchema.nullable().openapi({
      description: "The new restore version; null when nothing changed.",
    }),
    contentVersion: z.number().int(),
  })
  .openapi("WhiteboardVersionRestore");

export const deletedWhiteboardVersionSchema = z
  .object({ id: z.string(), whiteboardId: z.string() })
  .openapi("DeletedWhiteboardVersion");

// ---------------------------------------------------------------------------
// Routes

export const listWhiteboardVersionsRoute = createRoute({
  method: "get",
  operationId: "listWhiteboardVersions",
  path: "/{id}/versions",
  tags: TAGS,
  summary: "List whiteboard versions",
  description: `The board's saved versions, newest first, without their content. Automatic versions keep the board as it was before an editing session, at most one every 10 minutes; the newest ${WHITEBOARD_VERSION_LIMITS.automatic} automatic and restore versions and the newest ${WHITEBOARD_VERSION_LIMITS.manual} manual ones are kept. Needs whiteboard:read.`,
  middleware: [...whiteboardRoute("read")] as const,
  request: { params: whiteboardParam },
  responses: {
    200: jsonResponse("The versions", whiteboardVersionListSchema),
    403: errorResponse(`Missing whiteboard:read, or ${FEATURE_OFF}`),
    404: errorResponse(NOT_FOUND),
  },
});

export const saveWhiteboardVersionRoute = createRoute({
  method: "post",
  operationId: "saveWhiteboardVersion",
  path: "/{id}/versions",
  tags: TAGS,
  summary: "Save whiteboard version",
  description:
    "Save the board as it is now (unsaved live edits on this server included) as a manual version, optionally named. Needs whiteboard:update on a board that is not locked or archived.",
  middleware: [
    boundedRequestBody(16 * 1024),
    ...whiteboardRoute("update"),
    requireEntitlement,
  ] as const,
  request: {
    params: whiteboardParam,
    body: {
      required: false,
      content: { "application/json": { schema: saveWhiteboardVersionBody } },
    },
  },
  responses: {
    201: jsonResponse("The new version", whiteboardVersionSchema),
    400: errorResponse("Invalid body"),
    403: errorResponse(`Missing whiteboard:update, or ${FEATURE_OFF}`),
    404: errorResponse(NOT_FOUND),
    409: errorResponse(LOCKED),
  },
});

export const getWhiteboardVersionRoute = createRoute({
  method: "get",
  operationId: "getWhiteboardVersion",
  path: "/{id}/versions/{versionId}",
  tags: TAGS,
  summary: "Get whiteboard version",
  description:
    "One version with its elements and settings. Needs whiteboard:read.",
  middleware: [...whiteboardRoute("read")] as const,
  request: { params: whiteboardVersionParam },
  responses: {
    200: jsonResponse("The version", whiteboardVersionDetailSchema),
    403: errorResponse(`Missing whiteboard:read, or ${FEATURE_OFF}`),
    404: errorResponse(NOT_FOUND),
  },
});

export const getWhiteboardVersionPreviewRoute = createRoute({
  method: "get",
  operationId: "getWhiteboardVersionPreview",
  path: "/{id}/versions/{versionId}/preview.svg",
  tags: TAGS,
  summary: "Get whiteboard version preview",
  description:
    "A standalone SVG image of a version, drawn like the board preview: live task cards, and page cards of pages the caller may open. Images show as placeholders. Cached privately for 5 minutes. Needs whiteboard:read.",
  middleware: [...whiteboardRoute("read")] as const,
  request: { params: whiteboardVersionParam },
  responses: {
    200: {
      description: "The SVG image",
      content: { "image/svg+xml": { schema: { type: "string" } } },
    },
    403: errorResponse(`Missing whiteboard:read, or ${FEATURE_OFF}`),
    404: errorResponse(NOT_FOUND),
  },
});

export const restoreWhiteboardVersionRoute = createRoute({
  method: "post",
  operationId: "restoreWhiteboardVersion",
  path: "/{id}/versions/{versionId}/restore",
  tags: TAGS,
  summary: "Restore whiteboard version",
  description:
    "Make the board show a version again. The board as it was is kept as a version first, so the restore can be undone, and the restored content is recorded as a restore version. Everyone with the board open sees the change at once. Needs whiteboard:update on a board that is not locked or archived.",
  middleware: [...whiteboardRoute("update"), requireEntitlement] as const,
  request: { params: whiteboardVersionParam },
  responses: {
    200: jsonResponse("The restore", whiteboardVersionRestoreSchema),
    403: errorResponse(`Missing whiteboard:update, or ${FEATURE_OFF}`),
    404: errorResponse(NOT_FOUND),
    409: errorResponse(
      `${LOCKED}, or the restore would exceed the board's element limit`,
    ),
    413: errorResponse("The restored board would be too large"),
  },
});

export const deleteWhiteboardVersionRoute = createRoute({
  method: "delete",
  operationId: "deleteWhiteboardVersion",
  path: "/{id}/versions/{versionId}",
  tags: TAGS,
  summary: "Delete whiteboard version",
  description:
    "Delete a manual version. The person who saved it with whiteboard:update, or whiteboard:delete. Automatic and restore versions can't be deleted; older ones are dropped on their own.",
  middleware: [...whiteboardRoute("read")] as const,
  request: { params: whiteboardVersionParam },
  responses: {
    200: jsonResponse("The deleted version", deletedWhiteboardVersionSchema),
    403: errorResponse(
      `Not the version's author and no whiteboard:delete, or ${FEATURE_OFF}`,
    ),
    404: errorResponse(NOT_FOUND),
    409: errorResponse("The version is not a manual one"),
  },
});
