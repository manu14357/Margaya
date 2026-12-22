import { requireAiEnabled, requireAiUse } from "../ai/access";
import { aiErrorResponse } from "../ai/sse";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requireQualityApp } from "../quality/platform";
import { contentDisposition } from "../record-file/disposition";
import { memberRole } from "../record-file/service";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { assertSourceFile, drawingAccess } from "./access";
import { characteristicsCsv } from "./csv";
import { parseDimension } from "./parse-dimension";
import { addToPlan, undoAddToPlan } from "./plan";
import { proposeFromText, setDrawingFile } from "./proposals";
import { proposeFromAi } from "./read-ai";
import { dimensionView, drawingFile, readSheet } from "./reading";
import {
  balloonSchema,
  deletedSchema,
  drawingListSchema,
  drawingSchema,
  foundSchema,
  parsedCalloutSchema,
  planResultSchema,
  sheetCalloutsSchema,
  undoneSchema,
} from "./response";
import {
  addToPlanBody,
  balloonIdParam,
  createBalloonBody,
  createDrawingBody,
  decideBody,
  drawingIdParam,
  listDrawingsQuery,
  mergeBody,
  parseCalloutQuery,
  readAiBody,
  removeBody,
  reviseDrawingBody,
  setFileBody,
  undoPlanBody,
  updateBalloonBody,
  updateDrawingBody,
  workspaceIdParam,
} from "./schema";
import {
  addBalloon,
  balloonsOf,
  balloonView,
  createDrawing,
  decideBalloons,
  deleteDrawing,
  drawingDetail,
  listDrawings,
  mergeIntoBalloon,
  removeBalloons,
  renumberBalloons,
  reviseDrawing,
  updateBalloon,
  updateDrawing,
} from "./service";
import type { DrawingRow } from "./types";
import "./pdf";
import "./records";
import "./subscribers";

// Numbered balloons on drawings, and the inspection characteristics they
// become. Part of the Quality app: reading needs inspection_plan:read,
// changing inspection_plan:update. A drawing whose file the caller may not
// open answers 404.

const TAGS = ["Quality"];
const APP_OFF = "the Quality app is off (code APP_DISABLED)";
const NO_READ = `Missing inspection_plan:read, or ${APP_OFF}`;
const NO_UPDATE = `Missing inspection_plan:update, or ${APP_OFF}`;
const OLD_REVISION = "The drawing has a newer revision, or it does not fit";

type Variables = BaseVariables & {
  workspaceId: string;
  drawing: DrawingRow;
};

function jsonBody<T>(schema: T) {
  return { required: true, content: { "application/json": { schema } } };
}

type Needs = Parameters<typeof requireWorkspacePermission>[0];
const inWorkspace = (needs: Needs) =>
  [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(needs),
    requireQualityApp(),
  ] as const;
const onDrawing = (needs: Needs) =>
  [
    drawingAccess(),
    requireWorkspacePermission(needs),
    requireQualityApp(),
  ] as const;

const READ = { inspection_plan: ["read"] };
const UPDATE = { inspection_plan: ["update"] };

const changeResponses = {
  400: errorResponse("A field is missing or does not fit"),
  403: errorResponse(NO_UPDATE),
  404: errorResponse("Drawing or balloon not found"),
  409: errorResponse(OLD_REVISION),
};

const listRoute = createRoute({
  method: "get",
  operationId: "listDrawings",
  path: "/workspace/{workspaceId}",
  tags: TAGS,
  summary: "List drawings",
  description:
    "The newest revision of each drawing, the last changed first. Drawings whose file the caller may not open are left out. Needs inspection_plan:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: workspaceIdParam, query: listDrawingsQuery },
  responses: {
    200: jsonResponse("The drawings", drawingListSchema),
    403: errorResponse(NO_READ),
  },
});

const createRouteDef = createRoute({
  method: "post",
  operationId: "createDrawing",
  path: "/workspace/{workspaceId}",
  tags: TAGS,
  summary: "Create a drawing",
  description:
    "Makes revision 1. With `source` it starts with a copy of a file of another record; otherwise upload a record file to it (record type `drawing`) and set that. Needs inspection_plan:update.",
  middleware: [...inWorkspace(UPDATE)] as const,
  request: { params: workspaceIdParam, body: jsonBody(createDrawingBody) },
  responses: {
    200: jsonResponse("The drawing", drawingSchema),
    400: errorResponse("A field is missing or does not fit"),
    403: errorResponse(NO_UPDATE),
    404: errorResponse("Item or file not found"),
    422: errorResponse("The file can't be read"),
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getDrawing",
  path: "/{drawingId}",
  tags: TAGS,
  summary: "Get a drawing",
  description:
    "One revision with its balloons, the drawing's other revisions, and the inspection plans that show it. Needs inspection_plan:read.",
  middleware: [...onDrawing(READ)] as const,
  request: { params: drawingIdParam },
  responses: {
    200: jsonResponse("The drawing", drawingSchema),
    403: errorResponse(NO_READ),
    404: errorResponse("Drawing not found"),
  },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateDrawing",
  path: "/{drawingId}",
  tags: TAGS,
  summary: "Edit a drawing",
  description:
    "Its title, item, printed revision, unit and general tolerance class. The class counts for callouts read from now on. Needs inspection_plan:update.",
  middleware: [...onDrawing(UPDATE)] as const,
  request: { params: drawingIdParam, body: jsonBody(updateDrawingBody) },
  responses: {
    200: jsonResponse("The drawing", drawingSchema),
    ...changeResponses,
  },
});

const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteDrawing",
  path: "/{drawingId}",
  tags: TAGS,
  summary: "Delete a drawing revision",
  description:
    "Deletes the newest revision with its balloons and files. Refused while an active or archived inspection plan shows it. Needs inspection_plan:update.",
  middleware: [...onDrawing(UPDATE)] as const,
  request: { params: drawingIdParam },
  responses: {
    200: jsonResponse("Deleted", deletedSchema),
    ...changeResponses,
  },
});

const setFileRoute = createRoute({
  method: "put",
  operationId: "setDrawingFile",
  path: "/{drawingId}/file",
  tags: TAGS,
  summary: "Set a drawing's file",
  description:
    "Shows one of the drawing's record files (PDF, PNG, JPEG or a 3D model) as its sheet. On a later revision the balloons of the one before come along with their numbers and are compared with the new sheet's text. Refused once the revision has balloons. Needs inspection_plan:update.",
  middleware: [...onDrawing(UPDATE)] as const,
  request: { params: drawingIdParam, body: jsonBody(setFileBody) },
  responses: {
    200: jsonResponse("The drawing", drawingSchema),
    ...changeResponses,
    422: errorResponse("The file can't be read"),
  },
});

const reviseRoute = createRoute({
  method: "post",
  operationId: "reviseDrawing",
  path: "/{drawingId}/revisions",
  tags: TAGS,
  summary: "Make a new drawing revision",
  description:
    "Starts the next revision. With `source` its file is set and compared right away; otherwise upload a file to it and set that. Refused while balloons wait for a decision. Needs inspection_plan:update.",
  middleware: [...onDrawing(UPDATE)] as const,
  request: { params: drawingIdParam, body: jsonBody(reviseDrawingBody) },
  responses: {
    200: jsonResponse("The new revision", drawingSchema),
    ...changeResponses,
    422: errorResponse("The file can't be read"),
  },
});

const calloutsRoute = createRoute({
  method: "get",
  operationId: "getDrawingCallouts",
  path: "/{drawingId}/callouts",
  tags: TAGS,
  summary: "Read a drawing's callouts",
  description:
    "The callouts in the file's own text with their places, read into numbers by rules, without AI. Changes nothing. Needs inspection_plan:read.",
  middleware: [...onDrawing(READ)] as const,
  request: { params: drawingIdParam },
  responses: {
    200: jsonResponse("The callouts", sheetCalloutsSchema),
    403: errorResponse(NO_READ),
    404: errorResponse("Drawing not found"),
    409: errorResponse("The drawing has no file yet"),
    422: errorResponse("The file can't be read"),
  },
});

const parseRoute = createRoute({
  method: "get",
  operationId: "parseDrawingCallout",
  path: "/{drawingId}/parse",
  tags: TAGS,
  summary: "Read one callout",
  description:
    "Reads a typed callout such as `4x Ø8 ±0.1` into its feature, nominal and limits, with the drawing's unit and tolerance class. `dimension` is null when it is something else. Needs inspection_plan:read.",
  middleware: [...onDrawing(READ)] as const,
  request: { params: drawingIdParam, query: parseCalloutQuery },
  responses: {
    200: jsonResponse("What it says", parsedCalloutSchema),
    403: errorResponse(NO_READ),
    404: errorResponse("Drawing not found"),
  },
});

const readRoute = createRoute({
  method: "post",
  operationId: "readDrawing",
  path: "/{drawingId}/read",
  tags: TAGS,
  summary: "Find the callouts of a drawing",
  description:
    "Adds the callouts in the file's own text as balloons that wait for a decision. Works without AI. Those already on the drawing, or dismissed, are not added again. Needs inspection_plan:update.",
  middleware: [...onDrawing(UPDATE)] as const,
  request: { params: drawingIdParam },
  responses: {
    200: jsonResponse("What was found", foundSchema),
    ...changeResponses,
    422: errorResponse("The file can't be read"),
  },
});

const readAiRoute = createRoute({
  method: "post",
  operationId: "readDrawingWithAi",
  path: "/{drawingId}/read-ai",
  tags: TAGS,
  summary: "Find the callouts of a page with AI",
  description:
    "Sends a picture of one page, or a part of it, to the AI model, for scans and photos without text. It only copies out what is written; the numbers are read by rules. Everything found waits for a decision. Needs inspection_plan:update and ai:use.",
  middleware: [
    ...onDrawing(UPDATE),
    requireAiUse,
    requireAiEnabled("quality"),
  ] as const,
  request: { params: drawingIdParam, body: jsonBody(readAiBody) },
  responses: {
    200: jsonResponse("What was found", foundSchema),
    400: errorResponse("A field is missing or does not fit"),
    403: aiErrorResponse("Missing a permission, or AI is off (AI_DISABLED)"),
    404: errorResponse("Drawing not found"),
    409: aiErrorResponse("AI_NOT_CONFIGURED, or an older revision"),
    422: errorResponse("The file can't be read"),
    429: aiErrorResponse("AI_BUDGET_EXCEEDED or AI_RATE_LIMITED"),
    502: aiErrorResponse("AI_PROVIDER_ERROR"),
  },
});

const createBalloonRoute = createRoute({
  method: "post",
  operationId: "createDrawingBalloon",
  path: "/{drawingId}/balloons",
  tags: TAGS,
  summary: "Add a balloon",
  description:
    "A balloon placed by hand gets the next free number and is kept right away. Needs inspection_plan:update.",
  middleware: [...onDrawing(UPDATE)] as const,
  request: { params: drawingIdParam, body: jsonBody(createBalloonBody) },
  responses: {
    200: jsonResponse("The balloon", balloonSchema),
    ...changeResponses,
  },
});

const updateBalloonRoute = createRoute({
  method: "patch",
  operationId: "updateDrawingBalloon",
  path: "/{drawingId}/balloons/{balloonId}",
  tags: TAGS,
  summary: "Edit or move a balloon",
  description:
    "Saves the fields given. A number another balloon has is swapped. Needs inspection_plan:update.",
  middleware: [...onDrawing(UPDATE)] as const,
  request: { params: balloonIdParam, body: jsonBody(updateBalloonBody) },
  responses: {
    200: jsonResponse("The balloon", balloonSchema),
    ...changeResponses,
  },
});

const decideRoute = createRoute({
  method: "post",
  operationId: "decideDrawingBalloons",
  path: "/{drawingId}/balloons/decide",
  tags: TAGS,
  summary: "Keep or dismiss balloons",
  description:
    "Settles balloons that were found or changed, or puts settled ones back to waiting. Needs inspection_plan:update.",
  middleware: [...onDrawing(UPDATE)] as const,
  request: { params: drawingIdParam, body: jsonBody(decideBody) },
  responses: {
    200: jsonResponse("The drawing", drawingSchema),
    ...changeResponses,
  },
});

const mergeRoute = createRoute({
  method: "post",
  operationId: "mergeDrawingBalloons",
  path: "/{drawingId}/balloons/merge",
  tags: TAGS,
  summary: "Merge balloons",
  description:
    "Makes one balloon of several: the target keeps its number and takes in what the others say; they are taken off. Needs inspection_plan:update.",
  middleware: [...onDrawing(UPDATE)] as const,
  request: { params: drawingIdParam, body: jsonBody(mergeBody) },
  responses: {
    200: jsonResponse("The drawing", drawingSchema),
    ...changeResponses,
  },
});

const removeRoute = createRoute({
  method: "post",
  operationId: "removeDrawingBalloons",
  path: "/{drawingId}/balloons/remove",
  tags: TAGS,
  summary: "Take balloons off",
  description:
    "They can be put back with `reopen`, and their numbers are not given to other callouts. Needs inspection_plan:update.",
  middleware: [...onDrawing(UPDATE)] as const,
  request: { params: drawingIdParam, body: jsonBody(removeBody) },
  responses: {
    200: jsonResponse("The drawing", drawingSchema),
    ...changeResponses,
  },
});

const renumberRoute = createRoute({
  method: "post",
  operationId: "renumberDrawingBalloons",
  path: "/{drawingId}/balloons/renumber",
  tags: TAGS,
  summary: "Number balloons in reading order",
  description:
    "1, 2, 3 by page, from top to bottom and left to right. Refused on a later revision and once an activated plan shows the drawing. Needs inspection_plan:update.",
  middleware: [...onDrawing(UPDATE)] as const,
  request: { params: drawingIdParam },
  responses: {
    200: jsonResponse("The drawing", drawingSchema),
    ...changeResponses,
  },
});

const planRoute = createRoute({
  method: "post",
  operationId: "addDrawingToInspectionPlan",
  path: "/{drawingId}/plan",
  tags: TAGS,
  summary: "Add the balloons to an inspection plan",
  description:
    "Makes a characteristic of each kept balloon on a draft plan, with the balloon's number. Doing it again updates them; how they are checked stays. An active plan gets a new draft revision. `dryRun` only says what would change. Needs inspection_plan:update.",
  middleware: [...onDrawing(UPDATE)] as const,
  request: { params: drawingIdParam, body: jsonBody(addToPlanBody) },
  responses: {
    200: jsonResponse("What changed, or would change", planResultSchema),
    ...changeResponses,
  },
});

const undoPlanRoute = createRoute({
  method: "post",
  operationId: "undoAddDrawingToInspectionPlan",
  path: "/{drawingId}/plan/undo",
  tags: TAGS,
  summary: "Take back adding to a plan",
  description:
    "Puts the draft back as it was, or deletes the draft that was made. For an hour, by the same person, while nobody changed the draft since. Needs inspection_plan:update.",
  middleware: [...onDrawing(UPDATE)] as const,
  request: { params: drawingIdParam, body: jsonBody(undoPlanBody) },
  responses: {
    200: jsonResponse("Taken back", undoneSchema),
    ...changeResponses,
  },
});

const csvRoute = createRoute({
  method: "get",
  operationId: "exportDrawingCharacteristics",
  path: "/{drawingId}/csv",
  tags: TAGS,
  summary: "Export a drawing's characteristics",
  description:
    "One row a balloon. The drawing with its balloons is the record PDF `balloons`. Needs inspection_plan:read.",
  middleware: [...onDrawing(READ)] as const,
  request: { params: drawingIdParam },
  responses: {
    200: {
      description: "The CSV file",
      content: { "text/csv": { schema: { type: "string" as const } } },
    },
    403: errorResponse(NO_READ),
    404: errorResponse("Drawing not found"),
  },
});

/** Sets a new revision's file; one that can't be read leaves nothing behind. */
async function withFile(
  made: { drawing: DrawingRow; fileToSet: string | null },
  userId: string,
) {
  if (made.fileToSet) {
    try {
      await setDrawingFile(made.drawing, userId, made.fileToSet);
    } catch (error) {
      await deleteDrawing(made.drawing, userId);
      throw error;
    }
  }
  return drawingDetail(made.drawing.id);
}

const drawing = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const role = await memberRole(c.get("userId"), workspaceId);
    return c.json(
      await listDrawings(workspaceId, c.req.valid("query"), role),
      200,
    );
  })
  .openapi(createRouteDef, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const body = c.req.valid("json");
    if (body.source) await assertSourceFile(c, workspaceId, body.source);
    const made = await createDrawing(workspaceId, c.get("userId"), body);
    return c.json(await withFile(made, c.get("userId")), 200);
  })
  .openapi(getRoute, async (c) =>
    c.json(await drawingDetail(c.get("drawing").id), 200),
  )
  .openapi(updateRoute, async (c) => {
    const row = await updateDrawing(
      c.get("drawing"),
      c.get("userId"),
      c.req.valid("json"),
    );
    return c.json(await drawingDetail(row.id), 200);
  })
  .openapi(deleteRoute, async (c) =>
    c.json(await deleteDrawing(c.get("drawing"), c.get("userId")), 200),
  )
  .openapi(setFileRoute, async (c) => {
    const row = c.get("drawing");
    await setDrawingFile(row, c.get("userId"), c.req.valid("json").fileId);
    return c.json(await drawingDetail(row.id), 200);
  })
  .openapi(reviseRoute, async (c) => {
    const body = c.req.valid("json");
    if (body.source) {
      await assertSourceFile(c, c.get("workspaceId"), body.source);
    }
    const made = await reviseDrawing(c.get("drawing"), c.get("userId"), body);
    return c.json(await withFile(made, c.get("userId")), 200);
  })
  .openapi(calloutsRoute, async (c) => {
    const row = c.get("drawing");
    const { hasText, callouts } = await readSheet(await drawingFile(row), row);
    return c.json(
      {
        hasText,
        callouts: callouts.map(({ dimension, ...callout }) => ({
          ...callout,
          dimension: dimensionView(dimension),
        })),
      },
      200,
    );
  })
  .openapi(parseRoute, async (c) => {
    const { unit, toleranceClass } = c.get("drawing");
    const { text } = c.req.valid("query");
    return c.json(
      {
        dimension: dimensionView(
          parseDimension(text, { unit, toleranceClass }),
        ),
      },
      200,
    );
  })
  .openapi(readRoute, async (c) => {
    const row = c.get("drawing");
    const found = await proposeFromText(row, c.get("userId"));
    return c.json({ found, drawing: await drawingDetail(row.id) }, 200);
  })
  .openapi(readAiRoute, async (c) => {
    const row = c.get("drawing");
    const found = await proposeFromAi(
      row,
      c.get("userId"),
      c.req.valid("json"),
    );
    return c.json(
      {
        found: { ...found, hasText: true },
        drawing: await drawingDetail(row.id),
      },
      200,
    );
  })
  .openapi(decideRoute, async (c) => {
    const row = c.get("drawing");
    await decideBalloons(row, c.get("userId"), c.req.valid("json"));
    return c.json(await drawingDetail(row.id), 200);
  })
  .openapi(mergeRoute, async (c) => {
    const row = c.get("drawing");
    const { targetId, otherIds } = c.req.valid("json");
    await mergeIntoBalloon(row, c.get("userId"), targetId, otherIds);
    return c.json(await drawingDetail(row.id), 200);
  })
  .openapi(removeRoute, async (c) => {
    const row = c.get("drawing");
    await removeBalloons(row, c.get("userId"), c.req.valid("json").ids);
    return c.json(await drawingDetail(row.id), 200);
  })
  .openapi(renumberRoute, async (c) => {
    const row = c.get("drawing");
    await renumberBalloons(row, c.get("userId"));
    return c.json(await drawingDetail(row.id), 200);
  })
  .openapi(createBalloonRoute, async (c) =>
    c.json(
      balloonView(
        await addBalloon(
          c.get("drawing"),
          c.get("userId"),
          c.req.valid("json"),
        ),
      ),
      200,
    ),
  )
  .openapi(updateBalloonRoute, async (c) =>
    c.json(
      balloonView(
        await updateBalloon(
          c.get("drawing"),
          c.get("userId"),
          c.req.valid("param").balloonId,
          c.req.valid("json"),
        ),
      ),
      200,
    ),
  )
  .openapi(planRoute, async (c) => {
    const { planId, newPlan, dryRun } = c.req.valid("json");
    return c.json(
      await addToPlan(
        c.get("drawing"),
        c.get("userId"),
        // The schema makes sure one of them is there.
        planId
          ? { planId }
          : { newPlan: newPlan as NonNullable<typeof newPlan> },
        dryRun,
      ),
      200,
    );
  })
  .openapi(undoPlanRoute, async (c) =>
    c.json(
      await undoAddToPlan(
        c.get("drawing"),
        c.get("userId"),
        c.req.valid("json").undoToken,
      ),
      200,
    ),
  )
  .openapi(csvRoute, async (c) => {
    const row = c.get("drawing");
    return new Response(characteristicsCsv(await balloonsOf(row.id)), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": contentDisposition(
          `${row.number}-${row.revision}.csv`,
          false,
        ),
        "Cache-Control": "no-store",
      },
    });
  });

export default drawing;
