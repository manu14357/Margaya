import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { taskCreateProbe } from "../inspection";
import { INSPECTION_LOT_RECORD_TYPE } from "../inspection-plan/types";
import { openLineIssue, settleLotLine } from "../inventory-document/inspection";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { requireQualityApp } from "../quality/platform";
import {
  checkSignature,
  type PendingSignature,
  saveSignature,
  signingStep,
} from "../signature/service";
import { requireUserSession } from "../utils/require-user-session";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { lotAccess } from "./access";
import { lotIssueSchema, lotListSchema, lotSchema } from "./response";
import {
  cancelLotBody,
  createLotBody,
  decideLotBody,
  listLotsQuery,
  lotIdParam,
  lotIssueBody,
  recordReadingsBody,
  reviewLotBody,
  sampleLabelBody,
  workspaceIdParam,
} from "./schema";
import {
  cancelLot,
  decideLot,
  type LotRow,
  labelSample,
  linkIssue,
  listLots,
  lotDetail,
  openLotIssue,
  openManualLot,
  recordReadings,
  rejectedPart,
  reviewLot,
  settleOnLot,
} from "./service";
import "./records";
import "./subscribers";

// Quality II: inspection lots, samples and the measurement
// grid. Mounted on the Quality router (quality/index.ts), so every path here
// sits under /api/quality. Reading needs inspection_plan:read; recording
// readings quality_issue:create; deciding and reviewing quality_issue:update,
// and the reviewer is never someone who recorded a reading or decided.

const TAGS = ["Quality"];
const APP_OFF = "the Quality app is off (code APP_DISABLED)";

type Variables = BaseVariables & {
  workspaceId: string;
  inspectionLot: LotRow;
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
const onLot = (needs: Needs) =>
  [
    lotAccess(),
    requireWorkspacePermission(needs),
    requireQualityApp(),
  ] as const;

const READ = { inspection_plan: ["read"] };
const RECORD = { inspection_plan: ["read"], quality_issue: ["create"] };
const DECIDE = { inspection_plan: ["read"], quality_issue: ["update"] };

/** Final results of a goods-in lot settle its receipt line too. */
function settleFor(
  userId: string,
  note: string | null | undefined,
  acknowledgedWarnings: readonly string[] | undefined,
) {
  return (
    lot: LotRow,
    result: "accepted" | "rejected",
    write: Parameters<typeof settleOnLot>[2],
  ) =>
    lot.source === "receipt" && lot.documentId && lot.receiptLineId
      ? settleLotLine({
          workspaceId: lot.workspaceId,
          userId,
          documentId: lot.documentId,
          lineId: lot.receiptLineId,
          result: result === "accepted" ? "passed" : "failed",
          // A partial acceptance passes the line; the rest goes to reject.
          rejectQuantity: result === "accepted" ? rejectedPart(lot) : null,
          note: note ?? lot.decisionNote,
          acknowledgedWarnings,
          apply: write,
        })
      : settleOnLot(lot, result, write);
}

async function detailOf(
  c: Context,
  lot: LotRow,
  rejectTransfer: { id: string; number: string } | null = null,
) {
  return { ...(await lotDetail(lot, c.get("userId"))), rejectTransfer };
}

const listRoute = createRoute({
  method: "get",
  operationId: "listInspectionLots",
  path: "/workspace/{workspaceId}/inspection-lots",
  tags: TAGS,
  summary: "List inspection lots",
  description:
    "Open lots by default (pending, in progress, in review), newest first. Filters: status, source, plan, item, supplier, work order, operation and text (number or reference). Lots of work orders in projects you can't see are left out. Needs inspection_plan:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: workspaceIdParam, query: listLotsQuery },
  responses: {
    200: jsonResponse("The lots", lotListSchema),
    403: errorResponse(`Missing inspection_plan:read, or ${APP_OFF}`),
  },
});

const createRouteDef = createRoute({
  method: "post",
  operationId: "createInspectionLot",
  path: "/workspace/{workspaceId}/inspection-lots",
  tags: TAGS,
  summary: "Open an inspection lot by hand",
  description:
    "Opens a lot on an active plan, with the sample worked out from the lot size. Receipts, operations and finished work orders open their own lots. Needs quality_issue:create and inspection_plan:read.",
  middleware: [...inWorkspace(RECORD)] as const,
  request: { params: workspaceIdParam, body: jsonBody(createLotBody) },
  responses: {
    200: jsonResponse("The lot", lotSchema),
    400: errorResponse("A field is missing or does not fit"),
    403: errorResponse(`Missing a permission, or ${APP_OFF}`),
    404: errorResponse("Inspection plan not found"),
    409: errorResponse("The plan is not active"),
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getInspectionLot",
  path: "/inspection-lot/{lotId}",
  tags: TAGS,
  summary: "Get an inspection lot",
  description:
    "The lot with the characteristics it checks, every reading, the verdict the readings give and whether you may review it. Needs inspection_plan:read.",
  middleware: [...onLot(READ)] as const,
  request: { params: lotIdParam },
  responses: {
    200: jsonResponse("The lot", lotSchema),
    403: errorResponse(`Missing inspection_plan:read, or ${APP_OFF}`),
    404: errorResponse("Inspection lot not found"),
  },
});

const readingsRoute = createRoute({
  method: "put",
  operationId: "recordInspectionReadings",
  path: "/inspection-lot/{lotId}/readings",
  tags: TAGS,
  summary: "Record readings",
  description:
    "Sets cells of the measurement grid (a cell without a value is cleared). A gauge passes the workspace's gauge gate: a retired or failed gauge is refused, one out of calibration is refused or needs its warning acknowledged. Only a lot that is not decided or in review. Needs quality_issue:create and inspection_plan:read.",
  middleware: [...onLot(RECORD)] as const,
  request: { params: lotIdParam, body: jsonBody(recordReadingsBody) },
  responses: {
    200: jsonResponse("The lot", lotSchema),
    400: errorResponse("A reading does not fit its characteristic or sample"),
    403: errorResponse(`Missing a permission, or ${APP_OFF}`),
    404: errorResponse("Inspection lot not found"),
    409: errorResponse(
      "The lot is decided or in review, or a gauge warning needs acknowledging",
    ),
  },
});

const sampleLabelRoute = createRoute({
  method: "post",
  operationId: "labelInspectionSample",
  path: "/inspection-lot/{lotId}/samples",
  tags: TAGS,
  summary: "Scan or label a sample",
  description:
    "Names the piece a sample is by its serial number or label. Without a sample number, scanning a piece that is already a sample goes to that sample, and a new one takes the first sample without a label. Only a lot that is not decided or in review. Needs quality_issue:create and inspection_plan:read.",
  middleware: [...onLot(RECORD)] as const,
  request: { params: lotIdParam, body: jsonBody(sampleLabelBody) },
  responses: {
    200: jsonResponse(
      "The sample and the lot",
      z
        .object({
          sampleIndex: z.number(),
          added: z.boolean().openapi({
            description: "False when the piece was a sample already.",
          }),
          lot: lotSchema,
        })
        .openapi("InspectionSampleLabelled"),
    ),
    400: errorResponse("No label to scan, or a sample number out of range"),
    403: errorResponse(`Missing a permission, or ${APP_OFF}`),
    404: errorResponse("Inspection lot not found"),
    409: errorResponse(
      "The lot is decided or in review, every sample has a label, or another sample has this label",
    ),
  },
});

const decideRoute = createRoute({
  method: "post",
  operationId: "decideInspectionLot",
  path: "/inspection-lot/{lotId}/decide",
  tags: TAGS,
  summary: "Accept or reject a lot",
  description:
    "Accepting needs every reading in and no characteristic at its reject number (a critical one rejects on any failure); rejecting against passing readings needs a note. acceptedQuantity accepts only part of the lot, for example after sorting, with a note giving the reason: the rest is rejected, goes to the reject location on a goods-in lot, and may open an NCR. It needs every reading too, and a finished order's final lot is accepted or rejected as a whole. When the plan asks a review the lot waits for a second person and nothing else changes; otherwise the result is final. A goods-in lot then passes or fails its receipt line, and rejected goods move to the site's reject location. Takes your electronic signature (approved or reviewed) when the workspace asks one for inspection decisions. Needs quality_issue:update and inspection_plan:read.",
  middleware: [...onLot(DECIDE)] as const,
  request: { params: lotIdParam, body: jsonBody(decideLotBody) },
  responses: {
    200: jsonResponse("The lot", lotSchema),
    400: errorResponse(
      "A note is needed, the accepted part is not inside the lot, or the signature: SIGNATURE_REQUIRED, SIGNATURE_MEANING or SIGNATURE_NO_PASSWORD",
    ),
    403: errorResponse(
      `Missing a permission, the signature was refused (SIGNATURE_SESSION_REQUIRED, SIGNATURE_INVALID), or ${APP_OFF}`,
    ),
    404: errorResponse("Inspection lot not found"),
    409: errorResponse("Readings missing or rejecting, or the lot is decided"),
  },
});

const reviewRoute = createRoute({
  method: "post",
  operationId: "reviewInspectionLot",
  path: "/inspection-lot/{lotId}/review",
  tags: TAGS,
  summary: "Review a lot's decision",
  description:
    "A second person approves the decision (it becomes final, with its effect on stock) or sends the lot back with a note. Nobody who recorded a reading in the lot or decided it may review it (403), and it needs a signed-in person, not an API key. Approving takes your electronic signature when the workspace asks one for inspection reviews. Needs quality_issue:update and inspection_plan:read.",
  middleware: [requireUserSession, ...onLot(DECIDE)] as const,
  request: { params: lotIdParam, body: jsonBody(reviewLotBody) },
  responses: {
    200: jsonResponse("The lot", lotSchema),
    400: errorResponse(
      "A note is missing, or the signature: SIGNATURE_REQUIRED, SIGNATURE_MEANING or SIGNATURE_NO_PASSWORD",
    ),
    403: errorResponse(
      `You recorded or decided this lot, you used an API key, a permission is missing, the signature was refused (SIGNATURE_SESSION_REQUIRED, SIGNATURE_INVALID), or ${APP_OFF}`,
    ),
    404: errorResponse("Inspection lot not found"),
    409: errorResponse("The lot does not wait for review"),
    429: errorResponse("Too many signing attempts"),
  },
});

const cancelRoute = createRoute({
  method: "post",
  operationId: "cancelInspectionLot",
  path: "/inspection-lot/{lotId}/cancel",
  tags: TAGS,
  summary: "Cancel a lot opened by hand",
  description:
    "Only an open lot opened by hand; other lots close with their source (a voided receipt, a cancelled work order). Needs quality_issue:update and inspection_plan:read.",
  middleware: [...onLot(DECIDE)] as const,
  request: { params: lotIdParam, body: jsonBody(cancelLotBody) },
  responses: {
    200: jsonResponse("The lot", lotSchema),
    403: errorResponse(`Missing a permission, or ${APP_OFF}`),
    404: errorResponse("Inspection lot not found"),
    409: errorResponse("Not an open lot opened by hand"),
  },
});

const issueRoute = createRoute({
  method: "post",
  operationId: "openInspectionLotIssue",
  path: "/inspection-lot/{lotId}/issue",
  tags: TAGS,
  summary: "Open an NCR for a rejected lot",
  description:
    "Opens the NCR of a rejected lot, or of the rejected part of a partly accepted one, or returns the one it has. A rejected goods-in lot opens it on its receipt line. Needs quality_issue:create, inspection_plan:read and task:create in the NCR's project.",
  middleware: [...onLot(RECORD)] as const,
  request: { params: lotIdParam, body: jsonBody(lotIssueBody) },
  responses: {
    200: jsonResponse("The NCR", lotIssueSchema),
    400: errorResponse("Choose a project"),
    403: errorResponse(`Missing a permission, or ${APP_OFF}`),
    404: errorResponse("Inspection lot not found"),
    409: errorResponse("The lot is not rejected"),
  },
});

const inspectionLots = apiRouter<Variables>()
  .openapi(listRoute, async (c) =>
    c.json(
      await listLots(
        c.req.valid("param").workspaceId,
        c.req.valid("query"),
        await requestHiddenProjectIds(c),
      ),
      200,
    ),
  )
  .openapi(createRouteDef, async (c) => {
    const lot = await openManualLot({
      workspaceId: c.req.valid("param").workspaceId,
      userId: c.get("userId"),
      ...c.req.valid("json"),
    });
    return c.json(await detailOf(c, lot), 200);
  })
  .openapi(getRoute, async (c) =>
    c.json(await detailOf(c, c.get("inspectionLot")), 200),
  )
  .openapi(readingsRoute, async (c) => {
    const body = c.req.valid("json");
    const lot = await recordReadings({
      lot: c.get("inspectionLot"),
      userId: c.get("userId"),
      readings: body.readings,
      acknowledgedWarnings: body.acknowledgedWarnings,
    });
    return c.json(await detailOf(c, lot), 200);
  })
  .openapi(sampleLabelRoute, async (c) => {
    const body = c.req.valid("json");
    const { lot, sampleIndex, added } = await labelSample({
      lot: c.get("inspectionLot"),
      userId: c.get("userId"),
      label: body.label,
      sampleIndex: body.sampleIndex,
    });
    return c.json({ sampleIndex, added, lot: await detailOf(c, lot) }, 200);
  })
  .openapi(decideRoute, async (c) => {
    const body = c.req.valid("json");
    const userId = c.get("userId");
    const { lot, rejectTransfer } = await decideLot({
      lot: c.get("inspectionLot"),
      userId,
      result: body.result,
      acceptedQuantity: body.acceptedQuantity,
      note: body.note,
      settle: settleFor(userId, body.note, body.acknowledgedWarnings),
      sign: signingStep(c, {
        workspaceId: c.get("inspectionLot").workspaceId,
        kind: "inspection_decision",
        recordType: INSPECTION_LOT_RECORD_TYPE,
        recordId: c.get("inspectionLot").id,
        signature: body.signature,
        meanings: ["approved", "reviewed"],
      }),
    });
    return c.json(await detailOf(c, lot, rejectTransfer), 200);
  })
  .openapi(reviewRoute, async (c) => {
    const body = c.req.valid("json");
    const userId = c.get("userId");
    const signed: { pending: PendingSignature | null } = { pending: null };
    const contentOf = (row: LotRow) => ({
      lot: row.number,
      result: row.proposedResult,
      decidedBy: row.decidedBy,
      decidedAt: row.decidedAt,
      updatedAt: row.updatedAt,
    });
    const { lot, rejectTransfer } = await reviewLot({
      lot: c.get("inspectionLot"),
      userId,
      approve: body.approve,
      note: body.note,
      settle: settleFor(userId, null, body.acknowledgedWarnings),
      beforeApprove: async (row) => {
        signed.pending = await checkSignature(c, {
          workspaceId: row.workspaceId,
          kind: "inspection_review",
          recordType: INSPECTION_LOT_RECORD_TYPE,
          recordId: row.id,
          content: contentOf(row),
          signature: body.signature,
          meanings: ["approved", "reviewed"],
        });
      },
      // Signed and approved together, so no reviewed lot is left unsigned.
      onApproved: async (tx, row) => {
        if (signed.pending) {
          await saveSignature(signed.pending, tx, contentOf(row));
        }
      },
    });
    return c.json(await detailOf(c, lot, rejectTransfer), 200);
  })
  .openapi(cancelRoute, async (c) => {
    const lot = await cancelLot({
      lot: c.get("inspectionLot"),
      userId: c.get("userId"),
      reason: c.req.valid("json").reason,
    });
    return c.json(await detailOf(c, lot), 200);
  })
  .openapi(issueRoute, async (c) => {
    const lot = c.get("inspectionLot");
    const userId = c.get("userId");
    const partial = lot.status === "accepted" && rejectedPart(lot) !== null;
    if (lot.status !== "rejected" && !partial) {
      throw new HTTPException(409, {
        message: "Only a rejected or partly accepted lot opens an NCR",
      });
    }
    if (lot.qualityIssueId) return c.json({ issueId: lot.qualityIssueId }, 200);
    const hiddenProjectIds = await requestHiddenProjectIds(c);
    const probe = taskCreateProbe(c);
    const { projectId } = c.req.valid("json");
    // A partly accepted receipt line passed: its NCR is the lot's own.
    if (
      !partial &&
      lot.source === "receipt" &&
      lot.documentId &&
      lot.receiptLineId
    ) {
      const { issueId } = await openLineIssue({
        workspaceId: lot.workspaceId,
        documentId: lot.documentId,
        userId,
        lineId: lot.receiptLineId,
        projectId,
        hiddenProjectIds,
        probe,
      });
      await linkIssue(lot, issueId, userId);
      return c.json({ issueId }, 200);
    }
    return c.json(
      await openLotIssue({ lot, userId, projectId, hiddenProjectIds, probe }),
      200,
    );
  });

export default inspectionLots;
