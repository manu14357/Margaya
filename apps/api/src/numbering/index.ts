import { HTTPException } from "hono/http-exception";
import { publishEvent } from "../events";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { assertWorkspaceAppEnabled } from "../workspace-app/gate";
import { isRecordSequence, sequenceDefinition } from "./definitions";
import { numberSequenceListSchema, numberSequenceSchema } from "./response";
import {
  numberingPreviewQuery,
  numberingSequenceParam,
  numberingWorkspaceParam,
  updateSequenceBody,
} from "./schema";
import { listSequences, previewNextNumber, updateSequence } from "./service";

// Readable record numbers (tag "Numbering"): one counter per workspace and
// sequence, used by the apps (quality issues, gauges, maintenance orders).
// Mounted under /workspace.

const TAGS = ["Numbering"];

type Variables = BaseVariables & { workspaceId: string };

/** The sequence's app must be on; unknown keys answer 404. */
async function assertSequenceAvailable(workspaceId: string, key: string) {
  const definition = sequenceDefinition(key);
  if (!definition || isRecordSequence(key)) {
    throw new HTTPException(404, { message: "Unknown number sequence" });
  }
  await assertWorkspaceAppEnabled(workspaceId, definition.appKey);
}

const listRoute = createRoute({
  method: "get",
  operationId: "listNumberSequences",
  path: "/{workspaceId}/numbering",
  tags: TAGS,
  summary: "List number sequences",
  description:
    "The number sequences of the workspace's enabled apps, each with its format, next counter value and a preview of the next number. Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
  ] as const,
  request: { params: numberingWorkspaceParam },
  responses: {
    200: jsonResponse("The sequences", numberSequenceListSchema),
    403: errorResponse(
      "No workspace access, or missing workspace:manage_settings",
    ),
  },
});

const previewRoute = createRoute({
  method: "get",
  operationId: "previewNextNumber",
  path: "/{workspaceId}/numbering/{key}/preview",
  tags: TAGS,
  summary: "Preview the next number",
  description:
    "The next number of a sequence as it would read now, for create forms. Takes nothing: the number is taken when the record is saved, so it may differ. Needs workspace:read and the sequence's app switched on.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["read"] }),
  ] as const,
  request: { params: numberingSequenceParam, query: numberingPreviewQuery },
  responses: {
    200: jsonResponse("The sequence and its preview", numberSequenceSchema),
    403: errorResponse("No workspace access, or the sequence's app is off"),
    404: errorResponse("Unknown number sequence"),
  },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateNumberSequence",
  path: "/{workspaceId}/numbering/{key}",
  tags: TAGS,
  summary: "Change a number sequence",
  description:
    "Changes the prefix, suffix, padding or next counter value. The next value can only move up: numbers already issued are never issued again. Counters never reset by period; date tokens only change the text. Needs workspace:manage_settings and the sequence's app switched on.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
  ] as const,
  request: {
    params: numberingSequenceParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateSequenceBody } },
    },
  },
  responses: {
    200: jsonResponse("The saved sequence", numberSequenceSchema),
    400: errorResponse("An unknown token, a too long text or a bad padding"),
    403: errorResponse(
      "No workspace access, missing workspace:manage_settings, or the sequence's app is off",
    ),
    404: errorResponse("Unknown number sequence"),
    409: errorResponse("The next value is lower than the current one"),
  },
});

const numbering = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json({ sequences: await listSequences(workspaceId) }, 200);
  })
  .openapi(previewRoute, async (c) => {
    const { workspaceId, key } = c.req.valid("param");
    await assertSequenceAvailable(workspaceId, key);
    return c.json(
      await previewNextNumber({
        workspaceId,
        sequenceKey: key,
        siteCode: c.req.valid("query").siteCode,
      }),
      200,
    );
  })
  .openapi(updateRoute, async (c) => {
    const { workspaceId, key } = c.req.valid("param");
    await assertSequenceAvailable(workspaceId, key);
    const userId = c.get("userId");
    const { before, after } = await updateSequence({
      workspaceId,
      sequenceKey: key,
      userId,
      update: c.req.valid("json"),
    });
    await publishEvent("numbering.sequence_updated", {
      workspaceId,
      sequenceKey: key,
      userId,
      before: {
        prefix: before.prefix,
        suffix: before.suffix,
        padding: before.padding,
        next: Number(before.next),
      },
      after: {
        prefix: after.prefix,
        suffix: after.suffix,
        padding: after.padding,
        next: Number(after.next),
      },
    });
    return c.json(
      await previewNextNumber({ workspaceId, sequenceKey: key }),
      200,
    );
  });

export default numbering;
