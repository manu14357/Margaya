import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { assertRecordAccess } from "../app-record/access";
import { requireEntitlement } from "../billing/require-entitlement-middleware";
import { assertItemsAppOn } from "../item/platform";
import { sendPoster, sendWebModel } from "../model-conversion/send";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { downloadQuery } from "../record-file/schema";
import { createObjectSourceUrl } from "../storage/s3";
import { normalizeApiServerUrl } from "../utils/openapi-spec";
import { preflightResponses } from "../utils/posting/preflight";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { hasTaskRight, type ModelSource, modelAccess } from "./access";
import { checkInterference } from "./client";
import { createDraftBom, MAX_BOM_LINES, proposeItems } from "./draft-bom";
import { geometryKey } from "./files";
import { groupParts, partRows } from "./parts";
import { requeueGeometry } from "./queue";
import {
  bomProposalSchema,
  draftBomSchema,
  geometryDetailSchema,
  geometryModelSchema,
  interferenceSchema,
  modelDimensionListSchema,
} from "./response";
import { announceGeometry } from "./runner";
import {
  bomProposalQuery,
  draftBomBody,
  interferenceBody,
  modelParam,
} from "./schema";
import { geometryReads, geometrySourceBase } from "./settings";
import { toGeometryModel } from "./state";
import { readStored } from "./stored";
import { GeometryError } from "./types";

// What was read from a 3D file (tag "3D models"), mounted at /geometry: the
// web model, picture, parts tree, dimensions and mass of a record's file or
// a task's attachment. A model is reached by its id, which the file's own
// answer names, and opens for whoever may open that file (access.ts).

const TAGS = ["3D models"];
const NO_ACCESS = {
  404: errorResponse("Unknown model, or a file the caller may not open"),
} as const;

type Variables = BaseVariables & { workspaceId: string; source: ModelSource };

function json<T>(schema: T) {
  return { required: true, content: { "application/json": { schema } } };
}

const getModelRoute = createRoute({
  method: "get",
  operationId: "getGeometryModel",
  path: "/models/{modelId}",
  tags: TAGS,
  summary: "Get a 3D model's parts",
  description:
    "The parts tree with each part's place, size and volume, and the measures of the whole model. The ids are those of the web model's nodes.",
  middleware: [modelAccess] as const,
  request: { params: modelParam },
  responses: {
    200: jsonResponse("The model and its parts", geometryDetailSchema),
    ...NO_ACCESS,
  },
});

const dimensionsRoute = createRoute({
  method: "get",
  operationId: "listModelDimensions",
  path: "/models/{modelId}/dimensions",
  tags: TAGS,
  summary: "List the dimensions in a 3D model",
  description:
    "Dimensions, tolerances, datums and notes the design program wrote into the file. Empty when it holds none.",
  middleware: [modelAccess] as const,
  request: { params: modelParam },
  responses: {
    200: jsonResponse("The dimensions", modelDimensionListSchema),
    ...NO_ACCESS,
  },
});

const webRoute = createRoute({
  method: "get",
  operationId: "getGeometryWebModel",
  path: "/models/{modelId}/web",
  tags: TAGS,
  summary: "Get a 3D model for the browser",
  description:
    "The converted model as a binary glTF file, for the browser's own viewer. Answers 304 when the ETag in If-None-Match still fits. Needs the same access as the model.",
  middleware: [modelAccess] as const,
  request: { params: modelParam, query: downloadQuery },
  responses: {
    200: {
      description: "The web model",
      content: {
        "model/gltf-binary": { schema: { type: "string", format: "binary" } },
      },
    },
    304: { description: "Not modified since the ETag in If-None-Match" },
    ...NO_ACCESS,
  },
});

const posterRoute = createRoute({
  method: "get",
  operationId: "getGeometryPoster",
  path: "/models/{modelId}/poster",
  tags: TAGS,
  summary: "Get a 3D model's picture",
  description:
    "A PNG picture of the model, made when it was converted. Answers 304 when the ETag in If-None-Match still fits. Needs the same access as the model.",
  middleware: [modelAccess] as const,
  request: { params: modelParam },
  responses: {
    200: {
      description: "The picture",
      content: {
        "image/png": { schema: { type: "string", format: "binary" } },
      },
    },
    304: { description: "Not modified since the ETag in If-None-Match" },
    ...NO_ACCESS,
  },
});

const rebuildRoute = createRoute({
  method: "post",
  operationId: "rebuildGeometryModel",
  path: "/models/{modelId}/rebuild",
  tags: TAGS,
  summary: "Read a 3D file again",
  description:
    "Queues the file for the geometry service again, after a failure or to pick up a newer service. What it has stays until the new result is ready. Needs the update permission of the file's record, or task:update for a task's attachment.",
  middleware: [modelAccess, requireEntitlement] as const,
  request: { params: modelParam },
  responses: {
    200: jsonResponse("The model, queued", geometryModelSchema),
    403: errorResponse("Missing the update permission"),
    ...NO_ACCESS,
    409: errorResponse("The geometry service is off, or doesn't read the file"),
  },
});

const bomProposalRoute = createRoute({
  method: "get",
  operationId: "proposeModelBom",
  path: "/models/{modelId}/bom-proposal",
  tags: TAGS,
  summary: "Propose BOM lines from a 3D model",
  description:
    "Counts equal parts and looks up the item each most likely is. Saves nothing. Needs item:read and the Items app on.",
  middleware: [
    modelAccess,
    requireWorkspacePermission({ item: ["read"] }),
  ] as const,
  request: { params: modelParam, query: bomProposalQuery },
  responses: {
    200: jsonResponse("The proposed lines", bomProposalSchema),
    403: errorResponse("Missing item:read, or the Items app is off"),
    ...NO_ACCESS,
    409: errorResponse("The model has no parts tree"),
  },
});

const draftBomRoute = createRoute({
  method: "post",
  operationId: "createDraftBomFromModel",
  path: "/models/{modelId}/draft-bom",
  tags: TAGS,
  summary: "Save BOM lines as a draft method",
  description:
    "Creates a draft method of the item with the accepted lines, and the parts that don't exist yet. The active method stays as it is until a person activates the draft. Needs item:read and item_method:update, item:create for new parts, and the Items app on.",
  middleware: [
    modelAccess,
    requireWorkspacePermission({
      item: ["read"],
      item_method: ["read", "update"],
    }),
    requireEntitlement,
  ] as const,
  request: { params: modelParam, body: json(draftBomBody) },
  responses: {
    200: jsonResponse("The draft method", draftBomSchema),
    400: errorResponse("An invalid line"),
    403: errorResponse("Missing a permission, or the Items app is off"),
    404: errorResponse("Unknown model or item"),
    409: preflightResponses[409],
    422: preflightResponses[422],
  },
});

const interferenceRoute = createRoute({
  method: "post",
  operationId: "checkModelInterference",
  path: "/models/{modelId}/interference",
  tags: TAGS,
  summary: "Check which parts overlap",
  description:
    "Asks the geometry service which parts overlap, at rest or while some of them move in a straight line. Answers within a minute. One check at a time per person, and a few per minute.",
  middleware: [modelAccess, requireEntitlement] as const,
  request: { params: modelParam, body: json(interferenceBody) },
  responses: {
    200: jsonResponse("The overlaps", interferenceSchema),
    ...NO_ACCESS,
    409: errorResponse("The geometry service is off, or doesn't read the file"),
    422: errorResponse("The service could not check this model"),
    429: errorResponse("Too many checks at once or in a row; try again soon"),
    503: errorResponse("The service is busy or doesn't answer; try again"),
  },
});

// Anyone who may open a file may check it, but the service runs few jobs at
// once for the whole instance: one person or workspace must not hold it.
const interferenceByUser = createRateLimiter({
  name: "geometry-interference-user",
  windowSeconds: 60,
  max: 6,
});
const interferenceByWorkspace = createRateLimiter({
  name: "geometry-interference-workspace",
  windowSeconds: 60,
  max: 20,
});
const checking = new Set<string>();

function apiBaseUrl(c: Context) {
  return normalizeApiServerUrl(
    process.env.MARGAYA_API_URL || new URL(c.req.url).origin,
  );
}

const modelOf = (c: Context, { model, fileName }: ModelSource) => {
  const shown = toGeometryModel(model, fileName, apiBaseUrl(c));
  // Queued while the service was on, and never read before it went off.
  if (!shown) throw new HTTPException(404, { message: "3D model not found" });
  return shown;
};

function assertServiceReads({ fileName }: ModelSource) {
  if (geometryReads({ fileName })) return;
  throw new HTTPException(409, {
    message: "The geometry service is off, or doesn't read this file",
  });
}

const geometry = apiRouter<Variables>()
  .openapi(getModelRoute, async (c) => {
    const source = c.get("source");
    const { summary } = source.model;
    const model = modelOf(c, source);
    const tree = await readStored(source.model, "tree");
    return c.json(
      {
        model,
        source: {
          fileName: source.fileName,
          recordType: source.file?.recordType ?? null,
          recordId: source.file?.recordId ?? null,
          fileId: source.file?.id ?? null,
          taskId: source.task?.id ?? null,
        },
        centre: summary?.centre ?? null,
        triangles: summary?.triangles ?? 0,
        partCount: summary?.parts ?? 0,
        format: summary?.format ?? null,
        warnings: summary?.warnings ?? [],
        parts: tree ? partRows(tree) : [],
      },
      200,
    );
  })
  .openapi(dimensionsRoute, async (c) => {
    const dimensions = await readStored(c.get("source").model, "pmi");
    return c.json({ dimensions: dimensions ?? [] }, 200);
  })
  .openapi(webRoute, async (c) => {
    const { model, fileName } = c.get("source");
    const { download } = c.req.valid("query");
    return sendWebModel(c, {
      key: geometryKey(model, "web"),
      version: `${model.id}-${model.finishedAt?.getTime() ?? 0}`,
      missing: "The file has no web model",
      fileName,
      download: download === "1" || download === "true",
    });
  })
  .openapi(posterRoute, async (c) => {
    const { model } = c.get("source");
    return sendPoster(c, {
      key: geometryKey(model, "poster"),
      version: `${model.id}-${model.finishedAt?.getTime() ?? 0}`,
      missing: "The file has no picture",
    });
  })
  .openapi(rebuildRoute, async (c) => {
    const source = c.get("source");
    const { file, model, task } = source;
    if (file) {
      await assertRecordAccess(c, {
        workspaceId: model.workspaceId,
        recordType: file.recordType,
        recordId: file.recordId,
        need: "update",
      });
    } else if (!task || !(await hasTaskRight(c, task.projectId, "update"))) {
      throw new HTTPException(403, { message: "Insufficient permissions" });
    }
    assertServiceReads(source);
    const queued = await requeueGeometry(
      model.workspaceId,
      model.fileId
        ? { fileId: model.fileId }
        : { assetId: model.assetId as string },
    );
    if (queued) {
      await announceGeometry({
        workspaceId: model.workspaceId,
        fileId: model.fileId,
        recordType: file?.recordType ?? null,
        recordId: file?.recordId ?? null,
        assetId: model.assetId,
        projectId: task?.projectId ?? null,
        taskId: task?.id ?? null,
      });
    }
    return c.json(
      modelOf(c, {
        ...source,
        model: queued ? { ...model, status: "queued", reason: null } : model,
      }),
      200,
    );
  })
  .openapi(bomProposalRoute, async (c) => {
    const source = c.get("source");
    const { workspaceId } = source.model;
    await assertItemsAppOn(workspaceId);
    const { itemId, levels = "top" } = c.req.valid("query");
    const tree = await readStored(source.model, "tree");
    if (!tree) {
      throw new HTTPException(409, { message: "The model has no parts tree" });
    }
    const groups = groupParts(tree, levels);
    const lines = await proposeItems(
      workspaceId,
      groups.slice(0, MAX_BOM_LINES),
      itemId ?? null,
    );
    return c.json({ lines, truncated: groups.length > MAX_BOM_LINES }, 200);
  })
  .openapi(draftBomRoute, async (c) => {
    const { workspaceId } = c.get("source").model;
    await assertItemsAppOn(workspaceId);
    const body = c.req.valid("json");
    if (
      body.lines.some((line) => line.newItem) &&
      !(await hasWorkspacePermission(c, { item: ["create"] }))
    ) {
      throw new HTTPException(403, { message: "Insufficient permissions" });
    }
    return c.json(
      await createDraftBom({
        workspaceId,
        actorId: c.get("userId"),
        ...body,
      }),
      200,
    );
  })
  .openapi(interferenceRoute, async (c) => {
    const source = c.get("source");
    assertServiceReads(source);
    const { motion, pairs } = c.req.valid("json");
    const userId = c.get("userId") as string;
    if (checking.has(userId)) {
      throw new HTTPException(429, {
        message: "Your last check is still running",
      });
    }
    await enforceRateLimits([
      [interferenceByUser, userId],
      [interferenceByWorkspace, source.model.workspaceId],
    ]);
    checking.add(userId);
    try {
      const { contacts, ...rest } = await checkInterference(
        {
          sourceUrl: await createObjectSourceUrl(
            source.objectKey,
            geometrySourceBase(),
            2 * 60,
          ),
          fileName: source.fileName.slice(-200),
          ...(pairs ? { pairs: pairs as Array<[string, string]> } : {}),
          ...(motion
            ? {
                motion: {
                  ...motion,
                  direction: motion.direction as [number, number, number],
                },
              }
            : {}),
        },
        c.req.raw.signal,
      );
      return c.json(
        {
          ...rest,
          contacts: contacts.map((hit) => ({ ...hit, atMm: hit.atMm ?? null })),
        },
        200,
      );
    } catch (error) {
      if (!(error instanceof GeometryError)) throw error;
      throw new HTTPException(error.retry ? 503 : 422, {
        message: error.retry
          ? "The geometry service is busy or doesn't answer"
          : "The geometry service could not check this model",
      });
    } finally {
      checking.delete(userId);
    }
  });

export default geometry;
