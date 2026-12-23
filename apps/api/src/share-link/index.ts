import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { type ShareLinkKind, shareLinkTable } from "../database/schema";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { appDisabledError } from "../workspace-app/gate";
import "./records";
import {
  isLinkKindOn,
  isSharedRecordType,
  OPTIONAL_PRICE_KINDS,
  SHARE_LINK_TARGETS,
  SHARED_RECORD_KINDS,
  type SharedRecordType,
  sharedRecord,
} from "./registry";
import {
  createdShareLinkSchema,
  revokedShareLinkSchema,
  shareLinkListSchema,
} from "./response";
import {
  createLinkBody,
  linkParam,
  listLinksQuery,
  workspaceIdParam,
} from "./schema";
import { createShareLink, listShareLinks, revokeShareLinks } from "./service";

// Links for people outside the workspace. Mounted under /workspace. The
// permission depends on the record (registry.ts): supplier quotes need
// rfq:read to see links and rfq:send to make or turn one off, orders
// purchase_order:read and purchase_order:release, and so on. A link that opens
// a page with prices needs the right to see them too.

const TAGS = ["Share links"];
const middleware = [workspaceAccess.fromParam()];
const REFUSED = "Missing permission, or the record's app is off";

type Variables = BaseVariables & { workspaceId: string };

/** The app of the record is on and the caller's role grants the right. */
async function assertMay(
  c: Context<{ Variables: Variables }>,
  recordType: SharedRecordType,
  right: "read" | "share",
  kind: ShareLinkKind = SHARED_RECORD_KINDS[recordType][0],
) {
  if (!(await isLinkKindOn(c.get("workspaceId"), kind))) {
    throw appDisabledError(SHARE_LINK_TARGETS[kind].apps[0]);
  }
  if (!(await hasWorkspacePermission(c, sharedRecord(recordType)[right]))) {
    throw new HTTPException(403, { message: "Insufficient permissions" });
  }
}

const listRoute = createRoute({
  method: "get",
  operationId: "listShareLinks",
  path: "/{workspaceId}/share-links",
  tags: TAGS,
  summary: "List a record's share links",
  description:
    "The links made for a record (a quote, an order, a service job, a customer), newest first, with visits and answers. Never the link itself.",
  middleware,
  request: { params: workspaceIdParam, query: listLinksQuery },
  responses: {
    200: jsonResponse("The links", shareLinkListSchema),
    403: errorResponse(REFUSED),
    404: errorResponse("The record is not in this workspace"),
  },
});

const createLinkRoute = createRoute({
  method: "post",
  operationId: "createShareLink",
  path: "/{workspaceId}/share-links",
  tags: TAGS,
  summary: "Create a share link",
  description:
    "Makes a link that opens one record without signing in. The answer holds the link once; it can't be read again. When the page shows prices, the caller must be allowed to see them. A supplier quote that was a draft becomes requested.",
  middleware,
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: createLinkBody } },
    },
  },
  responses: {
    201: jsonResponse("The link", createdShareLinkSchema),
    400: errorResponse("An invalid field"),
    403: errorResponse(`${REFUSED}, or you may not see prices`),
    404: errorResponse("The record is not in this workspace"),
    422: errorResponse(
      "The record can't be shared now, its supplier or customer is not in use, or it has too many live links",
    ),
  },
});

const revokeRoute = createRoute({
  method: "delete",
  operationId: "revokeShareLink",
  path: "/{workspaceId}/share-links/{linkId}",
  tags: TAGS,
  summary: "Turn off a share link",
  description: "The link stops working at once and can't be turned on again.",
  middleware,
  request: { params: linkParam },
  responses: {
    200: jsonResponse("Whether it was live", revokedShareLinkSchema),
    403: errorResponse(REFUSED),
    404: errorResponse("Unknown link"),
  },
});

const shareLink = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const { recordType, recordId } = c.req.valid("query");
    await assertMay(c, recordType, "read");
    const record = {
      workspaceId: c.get("workspaceId"),
      recordType,
      recordId,
    };
    await sharedRecord(recordType).projectOf(c, record, "read");
    const links = await listShareLinks(record);
    return c.json({ links }, 200);
  })
  .openapi(createLinkRoute, async (c) => {
    const body = c.req.valid("json");
    const workspaceId = c.get("workspaceId");
    const userId = c.get("userId");
    const { recordType, recordId } = body;
    const kind = body.kind ?? SHARED_RECORD_KINDS[recordType][0];
    if (!SHARED_RECORD_KINDS[recordType].includes(kind)) {
      throw new HTTPException(400, {
        message: `A ${kind} link can't open a ${recordType}`,
      });
    }
    await assertMay(c, recordType, "share", kind);
    const shared = sharedRecord(recordType);
    const ref = { workspaceId, recordId };
    const projectId = await shared.projectOf(c, ref, "share");
    const showPrices = body.showPrices ?? false;
    if (showPrices && !OPTIONAL_PRICE_KINDS.has(kind)) {
      throw new HTTPException(400, {
        message: `showPrices: a ${kind} link has no such setting`,
      });
    }
    if (await shared.showsHiddenPrices(c, kind, showPrices)) {
      throw new HTTPException(403, {
        message: "The link shows prices your role can't see",
      });
    }
    const link = await db.transaction(async (tx) => {
      const record = await shared.lockShareable(tx, { ...ref, kind });
      const contact =
        body.recipientName || body.recipientEmail ? null : record.contact;
      const created = await createShareLink(
        { tx },
        {
          ...ref,
          userId,
          kind,
          recordType,
          recipientName: body.recipientName ?? contact?.name,
          recipientEmail: body.recipientEmail ?? contact?.email,
          showPrices,
          expiresInDays: body.expiresInDays,
        },
      );
      await shared.afterCreate?.(tx, { ...ref, kind, userId });
      return created;
    });
    await shared.publish({ ...ref, projectId });
    c.header("Cache-Control", "no-store");
    return c.json(link, 201);
  })
  .openapi(revokeRoute, async (c) => {
    const { linkId } = c.req.valid("param");
    const workspaceId = c.get("workspaceId");
    const [link] = await db
      .select({
        kind: shareLinkTable.kind,
        recordType: shareLinkTable.recordType,
        recordId: shareLinkTable.recordId,
      })
      .from(shareLinkTable)
      .where(
        and(
          eq(shareLinkTable.id, linkId),
          eq(shareLinkTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    const recordType = link?.recordType;
    if (!link || !isSharedRecordType(recordType)) {
      throw new HTTPException(404, { message: "Share link not found" });
    }
    await assertMay(c, recordType, "share", link.kind);
    const shared = sharedRecord(recordType);
    const ref = { workspaceId, recordId: link.recordId };
    const projectId = await shared.projectOf(c, ref, "share");
    const count = await db.transaction((tx) =>
      revokeShareLinks(
        { tx },
        {
          workspaceId,
          userId: c.get("userId"),
          recordType,
          recordId: link.recordId,
          linkId,
        },
      ),
    );
    if (count > 0) await shared.publish({ ...ref, projectId });
    return c.json({ revoked: count > 0 }, 200);
  });

export default shareLink;
