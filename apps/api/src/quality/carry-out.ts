import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryBalanceTable,
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  postingKeyTable,
  qualityIssueLineTable,
  qualityIssueTable,
  supplierReturnLineTable,
  supplierReturnTable,
} from "../database/schema";
import { isInventoryAppOn, takeNextNumber } from "../inventory/platform";
import { DOCUMENT_SEQUENCE_KEYS } from "../inventory/types";
import { submitDocument } from "../inventory-document/approval";
import { approvalProblem } from "../inventory-document/approval-rule";
import { createDraftIn, deleteDraft } from "../inventory-document/drafts";
import { postLocked } from "../inventory-document/post";
import { acceptLots, lockLots, releaseHoldsOf } from "../lot/holds";
import type { LotQuantity } from "../lot/service";
import { isPurchasingAppOn } from "../purchasing/platform";
import { withSafePosting } from "../utils/posting";
import { broadcastToWorkspace } from "../ws/workspace-hints";
import type { IssueRow } from "./access";
import { keptBackBy, settleIssueLots } from "./issue-lots";
import {
  assertIssueOpen,
  history,
  type IssueCaller,
  lineOf,
  lockOpenIssue,
  publishIssue,
} from "./issues";
import { RECORD_TYPE } from "./platform";
import { issueDetail, type Reader } from "./queries";
import type { CarryOutKind, CarryOutState, Disposition } from "./types";

export { CARRY_OUT_KINDS, CARRY_OUT_STATES } from "./types";

// Carrying a decision out: scrap leaves stock through an adjustment, return
// to customer through a shipment, return to supplier through a supplier
// return. The adjustment and the shipment are posted from the NCR line and
// linked to it; the supplier return is drafted from the line and shipped
// from its own page. Closing the NCR checks that each step was posted.

export const STEP_OF: Partial<Record<Disposition, CarryOutKind>> = {
  scrap: "scrap",
  return_to_customer: "customer_return",
  return_to_supplier: "supplier_return",
};

export type LineCarryOut = {
  kind: CarryOutKind;
  state: CarryOutState;
  document: {
    id: string;
    number: string;
    type: "stock_document" | "supplier_return";
    status: string;
  } | null;
};

type StepLine = {
  id: string;
  disposition: Disposition;
  itemId: string | null;
  lotId: string | null;
  stockDocumentId: string | null;
};

/**
 * The step each decided line needs and how far it got. A line gets none
 * when its decision moves nothing, it names no item, or the app that would
 * post the step is off: then the decision is only recorded.
 */
export async function lineSteps(
  issue: { id: string; workspaceId: string },
  lines: readonly StepLine[],
  reader: Reader = db,
): Promise<Map<string, LineCarryOut>> {
  const steps = new Map<string, LineCarryOut>();
  const candidates = lines.filter(
    (line) => STEP_OF[line.disposition] && line.itemId,
  );
  if (candidates.length === 0) return steps;
  const needsPurchasing = candidates.some(
    (line) => STEP_OF[line.disposition] === "supplier_return",
  );
  const [inventoryOn, purchasingOn] = await Promise.all([
    isInventoryAppOn(issue.workspaceId),
    needsPurchasing ? isPurchasingAppOn(issue.workspaceId) : false,
  ]);
  const active = candidates.filter((line) =>
    STEP_OF[line.disposition] === "supplier_return"
      ? purchasingOn
      : inventoryOn,
  );
  if (active.length === 0) return steps;

  const documentIds = active.flatMap((line) => line.stockDocumentId ?? []);
  const documents = new Map(
    (documentIds.length
      ? await reader
          .select({
            id: inventoryDocumentTable.id,
            number: inventoryDocumentTable.number,
            status: inventoryDocumentTable.status,
          })
          .from(inventoryDocumentTable)
          .where(inArray(inventoryDocumentTable.id, documentIds))
      : []
    ).map((row) => [row.id, row]),
  );
  const returns = active.some(
    (line) => STEP_OF[line.disposition] === "supplier_return",
  )
    ? await reader
        .select({
          id: supplierReturnTable.id,
          number: supplierReturnTable.number,
          status: supplierReturnTable.status,
          itemId: supplierReturnLineTable.itemId,
        })
        .from(supplierReturnTable)
        .innerJoin(
          supplierReturnLineTable,
          eq(supplierReturnLineTable.returnId, supplierReturnTable.id),
        )
        .where(
          and(
            eq(supplierReturnTable.qualityIssueId, issue.id),
            ne(supplierReturnTable.status, "cancelled"),
          ),
        )
    : [];

  const open: StepLine[] = [];
  for (const line of active) {
    const kind = STEP_OF[line.disposition] as CarryOutKind;
    if (kind === "supplier_return") {
      const own = returns.filter((row) => row.itemId === line.itemId);
      const shipped = own.find((row) => row.status === "shipped");
      const draft = own.find((row) => row.status === "draft");
      const found = shipped ?? draft;
      steps.set(line.id, {
        kind,
        state: shipped ? "done" : draft ? "waiting" : "open",
        document: found
          ? {
              id: found.id,
              number: found.number,
              type: "supplier_return",
              status: found.status,
            }
          : null,
      });
    } else {
      const document = line.stockDocumentId
        ? documents.get(line.stockDocumentId)
        : undefined;
      const state: CarryOutState =
        document?.status === "posted"
          ? "done"
          : document?.status === "in_approval" || document?.status === "draft"
            ? "waiting"
            : "open";
      steps.set(line.id, {
        kind,
        state,
        document: document
          ? {
              id: document.id,
              number: document.number,
              type: "stock_document",
              status: document.status,
            }
          : null,
      });
    }
    if (steps.get(line.id)?.state === "open") open.push(line);
  }
  // A step can't be posted once none of the material is left in stock.
  if (open.length > 0) {
    const left = await stockLeft(reader, issue.workspaceId, open);
    for (const line of open) {
      const step = steps.get(line.id);
      if (step && !left.has(line.id)) step.state = "nothing_left";
    }
  }
  return steps;
}

/** The lines whose item (and lot, when named) still has stock somewhere. */
async function stockLeft(
  reader: Reader,
  workspaceId: string,
  lines: readonly StepLine[],
): Promise<Set<string>> {
  const itemIds = [...new Set(lines.flatMap((line) => line.itemId ?? []))];
  const rows = await reader
    .select({
      itemId: inventoryBalanceTable.itemId,
      lotId: inventoryBalanceTable.lotId,
      onHand: sql<string>`sum(${inventoryBalanceTable.onHand})::text`,
    })
    .from(inventoryBalanceTable)
    .where(
      and(
        eq(inventoryBalanceTable.workspaceId, workspaceId),
        inArray(inventoryBalanceTable.itemId, itemIds),
      ),
    )
    .groupBy(inventoryBalanceTable.itemId, inventoryBalanceTable.lotId);
  const left = new Set<string>();
  for (const line of lines) {
    const total = rows
      .filter(
        (row) =>
          row.itemId === line.itemId &&
          (!line.lotId || row.lotId === line.lotId),
      )
      .reduce((sum, row) => sum + Number(row.onHand ?? "0"), 0);
    if (total > 0) left.add(line.id);
  }
  return left;
}

export type CarryOutInput = {
  siteId: string;
  binId: string | null;
  quantity: string;
  lots?: readonly LotQuantity[];
  reasonId?: string | null;
  note?: string | null;
  partnerName?: string | null;
  carrier?: string | null;
  trackingNumber?: string | null;
  acknowledgedWarnings?: readonly string[];
  idempotencyKey?: string | null;
};

const conflict = (message: string) => new HTTPException(409, { message });

const DECISION_CHANGED = "The decision on this line changed. Reload the NCR.";

/**
 * Posts the stock step of a scrap or return-to-customer line and links it
 * to the line, in one transaction with the NCR's lock. Where an approval
 * policy covers adjustments, the scrap is sent for approval instead and
 * counts once it is posted. The route checked stock:adjust (scrap) or
 * stock:move (shipment) for `checked`, the decision it read, and that the
 * Inventory app is on; a line decided otherwise since then is refused.
 */
export async function carryOutLine(
  issue: IssueRow,
  caller: IssueCaller,
  lineId: string,
  checked: Disposition,
  input: CarryOutInput,
) {
  await assertIssueOpen(issue);
  const line = await lineOf(issue, lineId);
  if (line.disposition !== checked) throw conflict(DECISION_CHANGED);
  const kind = STEP_OF[line.disposition];
  if (!kind || kind === "supplier_return") {
    throw conflict(
      "Only a scrap or return-to-customer decision is carried out here",
    );
  }
  if (!line.itemId) throw conflict("Name the item on this line first");
  const itemId = line.itemId;
  const scrap = kind === "scrap";
  const needsApproval =
    scrap &&
    Boolean(
      await approvalProblem(db, {
        workspaceId: issue.workspaceId,
        kind: "adjustment",
        status: "draft",
        approvalRequestId: null,
      }),
    );
  const { workspaceId } = issue;
  const { userId } = caller;
  const { result } = await withSafePosting(
    {
      workspaceId,
      userId,
      scope: "quality.carry_out",
      recordType: RECORD_TYPE.issue,
      recordId: issue.id,
      idempotencyKey: input.idempotencyKey,
      lock: async (tx) => {
        await lockOpenIssue(tx, issue.id);
        const [row] = await tx
          .select({
            disposition: qualityIssueLineTable.disposition,
            quantity: qualityIssueLineTable.quantity,
            stockDocumentId: qualityIssueLineTable.stockDocumentId,
            status: inventoryDocumentTable.status,
          })
          .from(qualityIssueLineTable)
          .leftJoin(
            inventoryDocumentTable,
            eq(
              inventoryDocumentTable.id,
              qualityIssueLineTable.stockDocumentId,
            ),
          )
          .where(eq(qualityIssueLineTable.id, line.id))
          .for("update", { of: qualityIssueLineTable });
        return row;
      },
      notFoundMessage: "Line not found",
    },
    async (row, context) => {
      const { tx } = context;
      if (row.disposition !== checked) throw conflict(DECISION_CHANGED);
      if (row.status && row.status !== "voided") {
        throw conflict("This line was carried out already");
      }
      // The number first: every posting takes it before it locks stock.
      const number = await takeNextNumber(tx, {
        workspaceId,
        sequenceKey: scrap
          ? DOCUMENT_SEQUENCE_KEYS.adjustment
          : DOCUMENT_SEQUENCE_KEYS.shipment,
      });
      if (!scrap && line.lotId) {
        await lockLots(tx, workspaceId, [line.lotId]);
      }
      const kept = line.lotId
        ? await keptBackBy(tx, issue, line.lotId)
        : { byIssue: false, rejected: false, rejectedByOthers: false };
      if (!scrap && line.lotId) {
        // Going back to its owner: the NCR's own hold and rejection of the
        // lot give way, so the shipment may take it. Another hold still
        // holds, and so does a rejection this NCR didn't make.
        if (kept.rejectedByOthers) {
          throw conflict(
            "This lot was rejected outside this NCR. Someone who may hold lots must accept it again first.",
          );
        }
        // They give way only to what the line decides about.
        if (
          kept.byIssue &&
          row.quantity !== null &&
          Number(input.quantity) > row.quantity
        ) {
          throw conflict(
            "This lot is on hold or rejected. Return no more than the quantity on this line.",
          );
        }
        await releaseHoldsOf(context, {
          workspaceId,
          userId,
          source: "quality",
          sourceId: issue.id,
          lotIds: [line.lotId],
        });
        if (kept.rejected) {
          await acceptLots(context, {
            workspaceId,
            userId,
            lotIds: [line.lotId],
            reason: issue.number,
          });
        }
      }
      const lots = line.lotId
        ? [{ lotId: line.lotId, quantity: input.quantity }]
        : input.lots;
      const created = await createDraftIn(context, {
        workspaceId,
        userId,
        kind: scrap ? "adjustment" : "shipment",
        siteId: input.siteId,
        number,
        purpose: scrap ? null : "customer",
        reference: issue.number,
        partnerName: scrap ? null : input.partnerName?.trim() || null,
        carrier: scrap ? null : input.carrier?.trim() || null,
        trackingNumber: scrap ? null : input.trackingNumber?.trim() || null,
        lines: [
          {
            itemId,
            quantity: input.quantity,
            direction: scrap ? "out" : null,
            fromBinId: input.binId,
            ...(scrap ? { toBinId: input.binId } : {}),
            lots,
            reasonId: scrap ? (input.reasonId ?? null) : null,
            note: input.note?.trim() || line.description,
          },
        ],
      });
      const { document } = created;
      await tx
        .update(inventoryDocumentLineTable)
        .set({ qualityIssueId: issue.id })
        .where(eq(inventoryDocumentLineTable.documentId, document.id));
      await tx
        .update(qualityIssueLineTable)
        .set({ stockDocumentId: document.id })
        .where(eq(qualityIssueLineTable.id, line.id));
      await history(tx, issue, "carried_out", userId, {
        lineId: line.id,
        description: line.description,
        kind,
        documentNumber: document.number,
      });
      if (needsApproval) {
        return {
          documentId: document.id,
          number: document.number,
          status: "in_approval" as const,
        };
      }
      await postLocked(context, {
        userId,
        acknowledgedWarnings: input.acknowledgedWarnings,
        ...created,
      });
      await settleIssueLots(context, {
        issue,
        userId,
        lotIds: [line.lotId],
        // What the NCR kept back before stays kept back, whoever carries
        // the step out: only the pieces that left are done with.
        mayHold: kept.byIssue || caller.mayHoldLots,
      });
      return {
        documentId: document.id,
        number: document.number,
        status: "posted" as const,
      };
    },
  );
  if (result.status === "in_approval") {
    await sendForApproval(issue, caller, line.id, result.documentId, input);
  }
  publishIssue("quality.issue_updated", issue, userId, {
    changed: ["lines"],
  });
  return issueDetail(issue.id, caller.hidden);
}

/**
 * Sends the scrap adjustment for approval. Refused (short stock, no
 * approver): the draft and its link go, and the same key may try again.
 */
async function sendForApproval(
  issue: IssueRow,
  caller: IssueCaller,
  lineId: string,
  documentId: string,
  input: CarryOutInput,
) {
  const [document] = await db
    .select({ status: inventoryDocumentTable.status })
    .from(inventoryDocumentTable)
    .where(eq(inventoryDocumentTable.id, documentId));
  // A repeat with the same key: sent already.
  if (document?.status !== "draft") return;
  try {
    await submitDocument({
      workspaceId: issue.workspaceId,
      userId: caller.userId,
      documentId,
      acknowledgedWarnings: input.acknowledgedWarnings,
    });
  } catch (error) {
    await db
      .update(qualityIssueLineTable)
      .set({ stockDocumentId: null })
      .where(
        and(
          eq(qualityIssueLineTable.id, lineId),
          eq(qualityIssueLineTable.stockDocumentId, documentId),
        ),
      );
    await deleteDraft({
      workspaceId: issue.workspaceId,
      userId: caller.userId,
      documentId,
    }).catch(() => undefined);
    if (input.idempotencyKey) {
      await db
        .delete(postingKeyTable)
        .where(
          and(
            eq(postingKeyTable.workspaceId, issue.workspaceId),
            eq(postingKeyTable.key, input.idempotencyKey.trim()),
          ),
        );
    }
    throw error;
  }
}

/**
 * After a stock document that carries out NCR lines was posted or voided:
 * settles the lots those lines name and refreshes the Quality screens.
 */
export async function settleCarriedOutLots(
  documentId: string,
  userId: string | null,
) {
  const rows = await db
    .select({ issue: qualityIssueTable, lotId: qualityIssueLineTable.lotId })
    .from(qualityIssueLineTable)
    .innerJoin(
      qualityIssueTable,
      eq(qualityIssueTable.id, qualityIssueLineTable.issueId),
    )
    .where(eq(qualityIssueLineTable.stockDocumentId, documentId));
  for (const { issue, lotId } of rows) {
    if (issue.closedAt) continue;
    if (lotId) {
      await withSafePosting(
        {
          workspaceId: issue.workspaceId,
          userId,
          scope: "quality.carry_out_settle",
          recordType: RECORD_TYPE.issue,
          recordId: issue.id,
          lock: async (tx) => {
            const [row] = await tx
              .select({ closedAt: qualityIssueTable.closedAt })
              .from(qualityIssueTable)
              .where(eq(qualityIssueTable.id, issue.id))
              .for("update");
            return row && !row.closedAt ? row : undefined;
          },
        },
        (_row, context) =>
          settleIssueLots(context, {
            issue,
            userId,
            lotIds: [lotId],
          }),
      ).catch((error: unknown) => {
        console.warn("Settling an NCR's lot after a stock step failed:", error);
      });
    }
    await broadcastToWorkspace(issue.workspaceId, {
      type: "QUALITY_CHANGED",
      workspaceId: issue.workspaceId,
    });
  }
}
