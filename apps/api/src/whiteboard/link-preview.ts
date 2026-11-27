import { HTTPException } from "hono/http-exception";
import { requireEntitlement } from "../billing/require-entitlement-middleware";
import db from "../database";
import { createRoute, errorResponse, jsonResponse } from "../openapi";
import {
  linkPreviewBody,
  linkPreviewSchema,
  linkPreviews,
} from "../page/link-preview";
import { PageTitleError } from "../utils/fetch-page-title";
import type { PageMetadata } from "../utils/page-metadata";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { assertCanEdit } from "./controllers/update-whiteboard";
import { whiteboardRoute } from "./middleware";
import type { WhiteboardCaller } from "./rules";
import { whiteboardParam } from "./schema";
import { loadWhiteboard } from "./shared";

// Link cards on a board (POST /api/whiteboard/{id}/link-preview): the same
// guarded read of a public page's head that link cards in pages use, with
// its own per-user budget. The editor stores the result in the card.

export const whiteboardLinkPreviewRoute = createRoute({
  method: "post",
  operationId: "getWhiteboardLinkPreview",
  path: "/{id}/link-preview",
  tags: ["Whiteboards"],
  summary: "Read a link preview for a whiteboard",
  description:
    "Read the title, description, site name, icon and preview image of a public web page, for a link card on this board. Needs whiteboard:update on a board that is not locked or archived. The server follows at most 3 redirects, reads at most 256 KiB for at most 8 seconds, and checks every hop's resolved address. At most 30 previews a minute per user.",
  middleware: [...whiteboardRoute("update"), requireEntitlement] as const,
  request: {
    params: whiteboardParam,
    body: {
      required: true,
      content: { "application/json": { schema: linkPreviewBody } },
    },
  },
  responses: {
    200: jsonResponse("The page's preview metadata", linkPreviewSchema),
    400: errorResponse("Not an http(s) URL"),
    403: errorResponse(
      "Missing whiteboard:update, or the Whiteboards feature is turned off for the board's project",
    ),
    404: errorResponse("Unknown whiteboard"),
    409: errorResponse("The whiteboard is locked or archived"),
    422: errorResponse(
      "The link could not be read: a refused destination, an error, a timeout or not an HTML page",
    ),
    429: errorResponse("Too many previews; try again shortly"),
    503: errorResponse("Link previews are turned off on this instance"),
  },
});

const limiter = createRateLimiter({
  name: "whiteboard-link-preview",
  windowSeconds: 60,
  max: 30,
});

export async function getWhiteboardLinkPreview({
  whiteboardId,
  url,
  caller,
}: {
  whiteboardId: string;
  url: string;
  caller: WhiteboardCaller;
}): Promise<PageMetadata> {
  const board = await loadWhiteboard(db, whiteboardId);
  assertCanEdit(board, caller);
  if (!linkPreviews.enabled) {
    throw new HTTPException(503, { message: "Link previews are turned off" });
  }
  await enforceRateLimits([[limiter, caller.userId]]);
  try {
    const metadata = await linkPreviews.fetch(url);
    return { ...metadata, url };
  } catch (error) {
    if (error instanceof PageTitleError) {
      throw new HTTPException(422, { message: "The link could not be read" });
    }
    throw error;
  }
}
