import { isDecimalString } from "@margaya/apps";
import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  CHANGE_REQUEST_APP_KEY,
  MAX_REASON,
  MAX_TITLE,
} from "../change-request/types";
import db from "../database";
import { qualityIssueLineTable } from "../database/schema";
import { taskCreateProbe } from "../inspection";
import { INVENTORY_APP_KEY } from "../inventory/types";
import { lineLotsField } from "../lot/fields";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import {
  isWorkspaceGuest,
  requestHiddenProjectIds,
} from "../project/visibility";
import { requestLocale } from "../project-template/create";
import { acknowledgedWarningsField } from "../utils/posting";
import { preflightResponses } from "../utils/posting/preflight";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { assertWorkspaceAppEnabled } from "../workspace-app/gate";
import { type IssueRow, issueAccess } from "./access";
import { carryOutLine } from "./carry-out";
import { startChangeRequest } from "./change-request-link";
import { type IssueCaller, splitLine } from "./issues";
import { requireQualityApp } from "./platform";
import { recordLinksOf } from "./record-links";
import { issueSchema } from "./response";
import { issueIdParam, lineParam } from "./schema";

// NCR routes added after the first Quality router grew too large for one
// type: splitting a line, carrying a decision out in stock, starting a change
// request and naming the app records an NCR links to. Mounted on the Quality
// router.

const TAGS = ["Quality"];
const APP_OFF = "the Quality app is off (code APP_DISABLED)";

type Variables = BaseVariables & {
  workspaceId: string;
  projectId?: string;
  qualityIssue: IssueRow;
};

const onIssue = (
  permissions: Parameters<typeof requireWorkspacePermission>[0],
) =>
  [
    issueAccess(),
    requireWorkspacePermission(permissions),
    requireQualityApp(),
  ] as const;

async function callerOf(c: Context): Promise<IssueCaller> {
  return {
    userId: c.get("userId"),
    hidden: await requestHiddenProjectIds(c),
    mayHoldLots: await hasWorkspacePermission(c, { lot: ["hold"] }),
  };
}

const id = z.string().min(1).max(64);
const text = (max: number) => z.string().trim().max(max).nullable().optional();

export const carryOutBody = z
  .object({
    siteId: id,
    binId: id.nullable().openapi({
      description: "Where the material is taken from; null: at the site.",
    }),
    quantity: z
      .string()
      .max(20)
      .refine(
        (value) =>
          isDecimalString(value) && !value.startsWith("-") && Number(value) > 0,
        { message: "Enter a number above zero" },
      )
      .openapi({
        description: "In the item's own unit. Decimal text.",
        example: "4",
      }),
    lots: lineLotsField.openapi({
      description:
        "Batch and serial items whose line names no lot: which lots leave. A line's own lot is used otherwise.",
    }),
    reasonId: id.nullable().optional().openapi({
      description: "Scrap: the adjustment reason.",
    }),
    note: text(4000),
    partnerName: text(200).openapi({
      description: "Return to customer: who it goes to.",
    }),
    carrier: text(200),
    trackingNumber: text(200),
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey: z.string().min(8).max(200).optional().openapi({
      description: "Send the same key on a retry: it is done once only.",
    }),
  })
  .openapi("QualityCarryOutRequest");

const carryOutRoute = createRoute({
  method: "post",
  operationId: "carryOutQualityIssueLine",
  path: "/issue/{issueId}/lines/{lineId}/carry-out",
  tags: TAGS,
  summary: "Carry out a disposition in stock",
  description:
    "Posts the stock step of a line decided scrap (an adjustment taking the material out, sent for approval where a policy covers adjustments) or return to customer (a shipment with purpose customer), and links it to the line. The NCR closes only once the step is posted. Return to supplier is a supplier return instead. Needs quality_issue:update, plus stock:adjust for scrap or stock:move for a return, and the Inventory app.",
  middleware: [...onIssue({ quality_issue: ["update"] })] as const,
  request: {
    params: lineParam,
    body: {
      required: true,
      content: { "application/json": { schema: carryOutBody } },
    },
  },
  responses: {
    200: jsonResponse("The NCR", issueSchema),
    400: errorResponse("An invalid site, location, lot or quantity"),
    403: errorResponse(
      `Missing quality_issue:update, stock:adjust or stock:move; the Inventory app is off; or ${APP_OFF}`,
    ),
    404: errorResponse("NCR or line not found"),
    // 409 also: the line is not scrap or return to customer, it was carried
    // out already, or the NCR is closed.
    ...preflightResponses,
  },
});

export const splitLineBody = z
  .object({
    quantity: z.number().positive().max(1e12).openapi({
      description:
        "How much moves to the new line; above zero and below the line's quantity.",
      example: 4,
    }),
    note: text(4000).openapi({
      description: "The new line's note; the line's own note by default.",
    }),
  })
  .openapi("QualitySplitLineRequest");

const splitLineRoute = createRoute({
  method: "post",
  operationId: "splitQualityIssueLine",
  path: "/issue/{issueId}/lines/{lineId}/split",
  tags: TAGS,
  summary: "Split affected material",
  description:
    "Moves part of a pending line's quantity to a new line with the same item, lot and description, so each part can get its own disposition. The lot stays on hold. Needs quality_issue:update.",
  middleware: [...onIssue({ quality_issue: ["update"] })] as const,
  request: {
    params: lineParam,
    body: {
      required: true,
      content: { "application/json": { schema: splitLineBody } },
    },
  },
  responses: {
    200: jsonResponse("The NCR", issueSchema),
    400: errorResponse(
      "The quantity is not above zero and below the line's quantity",
    ),
    403: errorResponse(`Missing quality_issue:update, or ${APP_OFF}`),
    404: errorResponse("NCR or line not found"),
    409: errorResponse("The line is decided, or the NCR is closed"),
  },
});

export const startChangeRequestBody = z
  .object({
    title: z.string().trim().min(1).max(MAX_TITLE).optional().openapi({
      description: "The request's title; by default the NCR number and title.",
    }),
    reason: z.string().trim().max(MAX_REASON).nullable().optional(),
    itemIds: z.array(id).max(20).optional().openapi({
      description:
        "Items on the NCR's lines to attach, each as a revision change.",
    }),
  })
  .openapi("QualityStartChangeRequest");

const startChangeRequestRoute = createRoute({
  method: "post",
  operationId: "startQualityIssueChangeRequest",
  path: "/issue/{issueId}/change-request",
  tags: TAGS,
  summary: "Start a change request from an NCR",
  description:
    "Raises a change request in draft, its task made from this NCR: the NCR lists the request and the request's task lists the NCR. Needs quality_issue:update, change_request:create, task:create in the Engineering changes project, and the Items app.",
  middleware: [...onIssue({ quality_issue: ["update"] })] as const,
  request: {
    params: issueIdParam,
    body: {
      required: false,
      content: { "application/json": { schema: startChangeRequestBody } },
    },
  },
  responses: {
    200: jsonResponse(
      "The change request and the NCR",
      z
        .object({
          changeRequest: z.object({
            id: z.string(),
            number: z.string(),
            taskId: z.string(),
            projectId: z.string(),
          }),
          issue: issueSchema,
        })
        .openapi("QualityStartedChangeRequest"),
    ),
    400: errorResponse("An item that is not on the NCR's lines"),
    403: errorResponse(
      `Missing quality_issue:update, change_request:create or task:create in the Engineering changes project; the Items app is off; or ${APP_OFF}`,
    ),
    404: errorResponse("NCR not found"),
    409: errorResponse("An item is a draft of another change request"),
  },
});

const recordLinksRoute = createRoute({
  method: "get",
  operationId: "listQualityIssueRecordLinks",
  path: "/issue/{issueId}/record-links",
  tags: TAGS,
  summary: "Name an NCR's linked records",
  description:
    "The app records the NCR links to, with each record's number, title, status and web path below the workspace. A record whose app is off, whose read permission the caller lacks, or that is in a project hidden from them comes back hidden, without its name. Needs quality_issue:read.",
  middleware: [...onIssue({ quality_issue: ["read"] })] as const,
  request: { params: issueIdParam },
  responses: {
    200: jsonResponse(
      "The record links",
      z
        .object({
          links: z.array(
            z.object({
              linkId: z.string(),
              recordType: z.string(),
              recordId: z.string(),
              hidden: z.boolean(),
              number: z.string().nullable(),
              title: z.string().nullable(),
              status: z.string().nullable(),
              path: z.string().nullable(),
              archived: z.boolean(),
            }),
          ),
        })
        .openapi("QualityIssueRecordLinks"),
    ),
    403: errorResponse(`Missing quality_issue:read, or ${APP_OFF}`),
    404: errorResponse("NCR not found"),
  },
});

const ncrRoutes = apiRouter<Variables>()
  .openapi(splitLineRoute, async (c) => {
    const { lineId } = c.req.valid("param");
    return c.json(
      await splitLine(
        c.get("qualityIssue"),
        await callerOf(c),
        lineId,
        c.req.valid("json"),
      ),
      200,
    );
  })
  .openapi(recordLinksRoute, async (c) =>
    c.json(await recordLinksOf(c, c.get("qualityIssue")), 200),
  )
  .openapi(startChangeRequestRoute, async (c) => {
    const issue = c.get("qualityIssue");
    await assertWorkspaceAppEnabled(issue.workspaceId, CHANGE_REQUEST_APP_KEY);
    if (!(await hasWorkspacePermission(c, { change_request: ["create"] }))) {
      throw new HTTPException(403, {
        message: "Missing change_request:create permission",
      });
    }
    const body = c.req.valid("json") ?? {};
    return c.json(
      await startChangeRequest(issue, await callerOf(c), {
        locale: await requestLocale(c, undefined),
        canCreateLabels: await hasWorkspacePermission(c, {
          label: ["create"],
        }),
        probe: taskCreateProbe(c),
        title: body.title,
        reason: body.reason,
        itemIds: body.itemIds,
      }),
      200,
    );
  })
  .openapi(carryOutRoute, async (c) => {
    const issue = c.get("qualityIssue");
    const { lineId } = c.req.valid("param");
    await assertWorkspaceAppEnabled(issue.workspaceId, INVENTORY_APP_KEY);
    const [line] = await db
      .select({ disposition: qualityIssueLineTable.disposition })
      .from(qualityIssueLineTable)
      .where(
        and(
          eq(qualityIssueLineTable.id, lineId),
          eq(qualityIssueLineTable.issueId, issue.id),
        ),
      );
    if (!line) throw new HTTPException(404, { message: "Line not found" });
    const disposition = line.disposition;
    const allowed =
      disposition === "scrap"
        ? await hasWorkspacePermission(c, { stock: ["adjust"] })
        : await hasWorkspacePermission(c, { stock: ["move"] });
    if (
      (await isWorkspaceGuest(c.get("userId"), issue.workspaceId)) ||
      !allowed
    ) {
      throw new HTTPException(403, {
        message:
          disposition === "scrap"
            ? "Missing stock:adjust permission"
            : "Missing stock:move permission",
      });
    }
    return c.json(
      await carryOutLine(
        issue,
        await callerOf(c),
        lineId,
        disposition,
        c.req.valid("json"),
      ),
      200,
    );
  });

export default ncrRoutes;
