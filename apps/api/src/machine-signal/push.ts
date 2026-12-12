import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { perIpLimit, publicResponseHeaders } from "../public-board/gate";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { presentedKeyHash } from "./key";
import { findSourceByKey, receiveSignals } from "./receive";
import { pushResultSchema } from "./response";
import { pushBody } from "./schema";
import { MAX_PUSH_BYTES } from "./types";

// Where machines send their signals. Mounted at /machine-push before the
// app-wide auth middleware: the machine's key authenticates, nobody signs in.
//
// The order matters. The address's limit counts first, so guessing is bounded
// before anything is looked up. Then the key: every wrong one takes the same
// steps and gets the same answer, whether it never existed, was replaced, was
// turned off or belongs to a workspace without Maintenance. Only then is the
// body read, up to a fixed size. The answer names nothing of the workspace.

const REFUSED = "Unknown or inactive machine key";

/** A hall of machines behind one address. */
const PER_ADDRESS = createRateLimiter({
  name: "machine-push-ip",
  windowSeconds: 60,
  max: 1200,
});
const PER_MACHINE = createRateLimiter({
  name: "machine-push-source",
  windowSeconds: 60,
  max: 120,
});

type Variables = BaseVariables & { machineSourceId: string };

const refused = () =>
  new HTTPException(401, {
    message: REFUSED,
    res: new Response(REFUSED, {
      status: 401,
      headers: {
        "Content-Type": "text/plain; charset=UTF-8",
        "WWW-Authenticate": "Bearer",
      },
    }),
  });

const machineKey: MiddlewareHandler<{ Variables: Variables }> = async (
  c,
  next,
) => {
  const source = await findSourceByKey(
    presentedKeyHash(c.req.header("authorization")),
  );
  if (!source) throw refused();
  await enforceRateLimits([[PER_MACHINE, source.id]]);
  c.set("machineSourceId", source.id);
  return next();
};

const pushRoute = createRoute({
  method: "post",
  operationId: "sendMachineSignals",
  path: "/",
  tags: ["Maintenance: machines"],
  summary: "Send a machine's state",
  description:
    "For a sensor, a gateway or a script at a work center. Send a signal when the state changes, and the same state again now and then (well within the machine's offline time) so Margaya knows it is still there. Repeating a request is safe: a signal id counts once. Signals are applied in the order they happened; one from before the last signal heard changes nothing. At most 120 requests a minute for one machine.",
  security: [{ machineKey: [] }],
  middleware: [
    perIpLimit(PER_ADDRESS),
    machineKey,
    boundedRequestBody(MAX_PUSH_BYTES),
  ] as const,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: pushBody } },
    },
  },
  responses: {
    200: jsonResponse("What became of the signals", pushResultSchema),
    400: errorResponse("A field is missing or wrong; nothing was recorded"),
    401: errorResponse("The key is missing, wrong, replaced or turned off"),
    413: errorResponse("The request is larger than 64 KB"),
    429: errorResponse("Too many requests; see Retry-After"),
  },
});

const router = apiRouter<Variables>();
router.openAPIRegistry.registerComponent("securitySchemes", "machineKey", {
  type: "http",
  scheme: "bearer",
  description: "The key of a machine (only for sending its signals)",
});
router.use("*", publicResponseHeaders());

const routes = router.openapi(pushRoute, async (c) => {
  const now = new Date();
  const body = c.req.valid("json");
  const signals = "signals" in body ? body.signals : [body];
  const result = await receiveSignals(
    c.get("machineSourceId"),
    signals.map(({ at, ...signal }) => ({
      ...signal,
      at: at ? new Date(at) : null,
    })),
    now,
  );
  // Turned off between the two steps.
  if (!result) throw refused();
  return c.json({ ...result, serverTime: now }, 200);
});

export default routes;
