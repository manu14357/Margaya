import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { shareLinkTable, supplierQuoteTable } from "../database/schema";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import {
  maySeePrices,
  publishPurchasingChange,
  recordEvent,
  requirePurchasingApp,
} from "../purchasing/platform";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  contactOf,
  lockShareableRecord,
  SHARED_RECORDS,
  type SharedRecordType,
  visibleProjectOf,
} from "./records";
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
// permission depends on the record: supplier quotes need rfq:read to see
// links and rfq:send to make or turn one off, orders purchase_order:read and
// purchase_order:release. A link opens a page with prices, so making one needs
// the right to see them too.

const TAGS = ["Share links"];
const middleware = [workspaceAccess.fromParam(), requirePurchasingApp()];
const REFUSED = "Missing permission, or the Purchasing app is off";

type Variables = BaseVariables & { workspaceId: string };

async function assertMay(
  c: Context,
  recordType: SharedRecordType,
  right: "read" | "share",
) {
  if (!(await hasWorkspacePermission(c, SHARED_RECORDS[recordType][right]))) {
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
    "The links made for a supplier quote or purchase order, newest first, with visits and answers. Never the link itself.",
  middleware,
  request: { params: workspaceIdParam, query: listLinksQuery },
  responses: {
    200: jsonResponse("The links", shareLinkListSchema),
    403: errorResponse(REFUSED),
    404: errorResponse("The order is not in this workspace"),
  },
});

const createLinkRoute = createRoute({
  method: "post",
  operationId: "createShareLink",
  path: "/{workspaceId}/share-links",
  tags: TAGS,
  summary: "Create a share link",
  description:
    "Makes a link that opens one supplier quote or purchase order without signing in. The answer holds the link once; it can't be read again. The page shows prices, so the caller must be allowed to see them. A quote that was a draft becomes requested.",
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
      "The record can't be shared now, its supplier is not in use, or it has too many live links",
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
    await visibleProjectOf(c, record);
    const links = await listShareLinks(record);
    return c.json({ links }, 200);
  })
  .openapi(createLinkRoute, async (c) => {
    const body = c.req.valid("json");
    const workspaceId = c.get("workspaceId");
    const userId = c.get("userId");
    const { recordType, recordId } = body;
    await assertMay(c, recordType, "share");
    const projectId = await visibleProjectOf(c, {
      workspaceId,
      recordType,
      recordId,
    });
    if (!(await maySeePrices(c))) {
      throw new HTTPException(403, {
        message: "The link shows prices your role can't see",
      });
    }
    const link = await db.transaction(async (tx) => {
      const record = await lockShareableRecord(tx, {
        workspaceId,
        recordType,
        recordId,
      });
      const contact =
        body.recipientName || body.recipientEmail
          ? null
          : await contactOf(tx, record.contactId);
      const created = await createShareLink(
        { tx },
        {
          workspaceId,
          userId,
          kind: SHARED_RECORDS[recordType].kind,
          recordType,
          recordId,
          recipientName: body.recipientName ?? contact?.name,
          recipientEmail: body.recipientEmail ?? contact?.email,
          expiresInDays: body.expiresInDays,
        },
      );
      if (record.quoteStatus === "draft") {
        await tx
          .update(supplierQuoteTable)
          .set({ status: "requested" })
          .where(eq(supplierQuoteTable.id, recordId));
        await recordEvent(tx, {
          workspaceId,
          recordType,
          recordId,
          action: "status_changed",
          actorId: userId,
          changes: { status: { from: "draft", to: "requested" } },
        });
      }
      return created;
    });
    await publishPurchasingChange({
      workspaceId,
      recordType,
      recordId,
      projectId,
    });
    c.header("Cache-Control", "no-store");
    return c.json(link, 201);
  })
  .openapi(revokeRoute, async (c) => {
    const { linkId } = c.req.valid("param");
    const workspaceId = c.get("workspaceId");
    const [link] = await db
      .select({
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
    const recordType = link?.recordType as SharedRecordType | undefined;
    if (!link || !recordType || !SHARED_RECORDS[recordType]) {
      throw new HTTPException(404, { message: "Share link not found" });
    }
    await assertMay(c, recordType, "share");
    const projectId = await visibleProjectOf(c, {
      workspaceId,
      recordType,
      recordId: link.recordId,
    });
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
    if (count > 0) {
      await publishPurchasingChange({
        workspaceId,
        recordType,
        recordId: link.recordId,
        projectId,
      });
    }
    return c.json({ revoked: count > 0 }, 200);
  });

export default shareLink;
