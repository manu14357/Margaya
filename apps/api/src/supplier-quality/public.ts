import type { MiddlewareHandler } from "hono";
import db from "../database";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { perIpLimit } from "../public-board/gate";
import { PUBLIC_LIMITS } from "../public-board/limits";
import { publicCompany } from "../share-link/company";
import {
  lockShareLink,
  markShareLinkAnswered,
  recordShareLinkOpened,
  resolveShareLink,
  type ShareLinkRow,
  shareLinkUnavailable,
} from "../share-link/service";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { publicScarSchema } from "./response";
import { afterAnswer, answerScar, publicScarView } from "./scars";
import { publicAnswerBody } from "./schema";

// The SCAR page a supplier opens from a link of kind "scar". Mounted under
// /public-supplier/scar, before the app-wide auth middleware, with the rules
// of the other supplier pages: the token in the X-Share-Token header, per-IP
// limits that count before the token is looked at, limits per link, one
// neutral 404, a bounded body, and the link locked again inside the
// answer's transaction. An answer counts once per send.

const TAGS = ["Public supplier pages"];
const LINK_404 =
  "The link is unknown, over, turned off, or its record is no longer open";
const TOO_MANY = "Too many requests; see Retry-After";
/** Five sections of 8,000 characters, with room for JSON. */
const MAX_BODY_BYTES = 64 * 1024;

const LINK_READS = createRateLimiter({
  name: "scar-link-read",
  windowSeconds: 60,
  max: 120,
});
const LINK_WRITES = createRateLimiter({
  name: "scar-link-write",
  windowSeconds: 60,
  max: 10,
});
const LINK_WRITES_DAY = createRateLimiter({
  name: "scar-link-write-day",
  windowSeconds: 24 * 60 * 60,
  max: 50,
});

const read: MiddlewareHandler[] = [perIpLimit(PUBLIC_LIMITS.read)];
const write: MiddlewareHandler[] = [
  perIpLimit(PUBLIC_LIMITS.write),
  boundedRequestBody(MAX_BODY_BYTES),
];

const tokenHeader = z.object({
  "x-share-token": z.string().optional().openapi({
    description: "The token at the end of the page's address",
  }),
});

const getRoute = createRoute({
  method: "get",
  operationId: "getPublicScar",
  path: "/",
  tags: TAGS,
  summary: "Get a corrective action request by link",
  description:
    "What the supplier is asked to answer, and their answer so far. Nothing internal to the NCR.",
  security: [],
  middleware: read,
  request: { headers: tokenHeader },
  responses: {
    200: jsonResponse("The request", publicScarSchema),
    404: errorResponse(LINK_404),
    429: errorResponse(TOO_MANY),
  },
});

const answerRoute = createRoute({
  method: "post",
  operationId: "answerPublicScar",
  path: "/answer",
  tags: TAGS,
  summary: "Answer a corrective action request by link",
  description:
    "Sends an answer to every section asked. It counts once: after it the request waits for the buyer, who accepts it or sends it back (409 until then). Names the revision it answers, and is refused (409) when the request changed since.",
  security: [],
  middleware: write,
  request: {
    headers: tokenHeader,
    body: {
      required: true,
      content: { "application/json": { schema: publicAnswerBody } },
    },
  },
  responses: {
    200: jsonResponse("The answered request", publicScarSchema),
    400: errorResponse("A section asked was left empty, or an invalid field"),
    404: errorResponse(LINK_404),
    409: errorResponse(
      "Answered already, closed, or changed since it was read",
    ),
    413: errorResponse("The answer is too large"),
    429: errorResponse(TOO_MANY),
  },
});

async function openLink(
  token: string | undefined,
  use: "read" | "write",
): Promise<ShareLinkRow> {
  const link = await resolveShareLink(token, "scar");
  // The SCAR names a Purchasing supplier: both apps must be on.
  if (!(await isWorkspaceAppEnabled(link.workspaceId, "purchasing"))) {
    throw shareLinkUnavailable();
  }
  await enforceRateLimits(
    use === "read"
      ? [[LINK_READS, link.id]]
      : [
          [LINK_WRITES, link.id],
          [LINK_WRITES_DAY, link.id],
        ],
  );
  return link;
}

async function view(link: ShareLinkRow) {
  const [scar, company] = await Promise.all([
    publicScarView(link.workspaceId, link.recordId),
    publicCompany(db, link.workspaceId),
  ]);
  if (!scar) throw shareLinkUnavailable();
  return { company, ...scar };
}

const publicScar = apiRouter()
  .openapi(getRoute, async (c) => {
    const link = await openLink(c.req.valid("header")["x-share-token"], "read");
    const answer = await view(link);
    await recordShareLinkOpened(link.id);
    return c.json(answer, 200);
  })
  .openapi(answerRoute, async (c) => {
    const link = await openLink(
      c.req.valid("header")["x-share-token"],
      "write",
    );
    const body = c.req.valid("json");
    const scar = await db
      .transaction(async (tx) => {
        await lockShareLink({ tx }, link.id);
        const row = await answerScar(tx, {
          workspaceId: link.workspaceId,
          scarId: link.recordId,
          name: body.name,
          revision: body.revision,
          responses: body.responses,
        });
        await markShareLinkAnswered({ tx }, link.id);
        return row;
      })
      .catch((error: unknown) => {
        // A record gone reads like a link that never was.
        if (
          error instanceof Error &&
          "status" in error &&
          (error as { status: number }).status === 404
        ) {
          throw shareLinkUnavailable();
        }
        throw error;
      });
    await afterAnswer(scar);
    return c.json(await view(link), 200);
  });

export default publicScar;
