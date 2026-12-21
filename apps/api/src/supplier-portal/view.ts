import { and, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  purchaseOrderRevisionTable,
  purchaseOrderTable,
  rfqTable,
  supplierContactTable,
  supplierQuoteTable,
  supplierTable,
} from "../database/schema";
import {
  acknowledgeOrder,
  supplierOrderView,
} from "../purchase-order/acknowledge";
import { renderOrderPdf } from "../purchase-order/pdf";
import { renderRequestPdf } from "../rfq/pdf";
import {
  declinePublicQuote,
  isOpenable,
  mayAnswer,
  publicQuote,
  type QuoteAnswer,
  submitPublicQuote,
} from "../rfq/public-quote";
import { runWrite } from "../rfq/run";
import { publicCompany } from "../share-link/company";
import { orderAnswer } from "../share-link/public-shapes";
import { isWorkspacePendingDeletion } from "../workspace-deletion/lock";
import { portalCorrectiveActions } from "./corrective-actions";
import type { PortalScope } from "./session";
import { MAX_LIST, RECORD_UNAVAILABLE } from "./types";

// What a portal account reads and answers. Every query names the workspace
// and the account's supplier; a record of another supplier, another
// workspace, a draft or a cancelled one answers the same 404 as one that
// never was. Orders and quotes are shown and answered through the same
// functions as the supplier's link pages, so both show the same fields and
// follow the same rules.

const unavailable = () =>
  new HTTPException(404, { message: RECORD_UNAVAILABLE });

/** The link pages' 404 reads as the portal's own. */
function neutral(error: unknown): never {
  throw error instanceof HTTPException && error.status === 404
    ? unavailable()
    : error;
}

/**
 * While the workspace is pending deletion it is read-only for everyone, so
 * an answer is refused with the same 404 as a record that isn't there.
 */
async function mustBeWritable(scope: PortalScope) {
  if (await isWorkspacePendingDeletion(scope.workspaceId)) throw unavailable();
}

/** Orders the supplier was sent: released at least once, not cancelled. */
const SENT_ORDER = notInArray(purchaseOrderTable.status, [
  "draft",
  "cancelled",
]);

export async function portalHome(scope: PortalScope) {
  const [[supplier], [contact], company] = await Promise.all([
    db
      .select({ name: supplierTable.name })
      .from(supplierTable)
      .where(
        and(
          eq(supplierTable.id, scope.supplierId),
          eq(supplierTable.workspaceId, scope.workspaceId),
        ),
      )
      .limit(1),
    db
      .select({ name: supplierContactTable.name })
      .from(supplierContactTable)
      .where(eq(supplierContactTable.id, scope.contactId))
      .limit(1),
    publicCompany(db, scope.workspaceId),
  ]);
  return {
    company,
    supplierName: supplier?.name ?? "",
    contactName: contact?.name ?? null,
  };
}

export type PortalOrderStatus =
  | "open"
  | "partly_received"
  | "received"
  | "closed";

function orderStatus(
  status: (typeof purchaseOrderTable.$inferSelect)["status"],
): PortalOrderStatus {
  if (status === "partially_received") return "partly_received";
  if (status === "received" || status === "closed") return status;
  // Released, or a released order the buyer is amending: still open.
  return "open";
}

export async function listPortalOrders(scope: PortalScope) {
  const orders = await db
    .select({
      id: purchaseOrderTable.id,
      status: purchaseOrderTable.status,
      promisedDate: purchaseOrderTable.promisedDate,
      acknowledgedAt: purchaseOrderTable.acknowledgedAt,
      createdAt: purchaseOrderTable.createdAt,
    })
    .from(purchaseOrderTable)
    .where(
      and(
        eq(purchaseOrderTable.workspaceId, scope.workspaceId),
        eq(purchaseOrderTable.supplierId, scope.supplierId),
        SENT_ORDER,
      ),
    )
    .orderBy(desc(purchaseOrderTable.createdAt))
    .limit(MAX_LIST);
  if (orders.length === 0) return [];
  // What the supplier was last sent of each: its last revision.
  const revisions = await db
    .selectDistinctOn([purchaseOrderRevisionTable.orderId], {
      orderId: purchaseOrderRevisionTable.orderId,
      revision: purchaseOrderRevisionTable.revision,
      total: purchaseOrderRevisionTable.total,
      number: sql<string>`${purchaseOrderRevisionTable.snapshot}->>'number'`,
      currency: sql<string>`${purchaseOrderRevisionTable.snapshot}->>'currency'`,
      orderDate: sql<
        string | null
      >`${purchaseOrderRevisionTable.snapshot}->>'orderDate'`,
      requiredDate: sql<
        string | null
      >`${purchaseOrderRevisionTable.snapshot}->>'requiredDate'`,
    })
    .from(purchaseOrderRevisionTable)
    .where(
      and(
        eq(purchaseOrderRevisionTable.workspaceId, scope.workspaceId),
        inArray(
          purchaseOrderRevisionTable.orderId,
          orders.map((order) => order.id),
        ),
      ),
    )
    .orderBy(
      purchaseOrderRevisionTable.orderId,
      desc(purchaseOrderRevisionTable.revision),
    );
  const last = new Map(revisions.map((row) => [row.orderId, row]));
  return orders.flatMap((order) => {
    const sent = last.get(order.id);
    if (!sent) return [];
    return [
      {
        id: order.id,
        number: sent.number,
        revision: sent.revision,
        status: orderStatus(order.status),
        orderDate: sent.orderDate,
        requiredDate: sent.requiredDate,
        promisedDate: order.promisedDate,
        confirmedAt: order.acknowledgedAt,
        currency: sent.currency,
        total: sent.total,
      },
    ];
  });
}

/** The order is this supplier's and was sent; else the neutral 404. */
async function ownOrder(scope: PortalScope, orderId: string) {
  const [order] = await db
    .select({ id: purchaseOrderTable.id })
    .from(purchaseOrderTable)
    .where(
      and(
        eq(purchaseOrderTable.id, orderId),
        eq(purchaseOrderTable.workspaceId, scope.workspaceId),
        eq(purchaseOrderTable.supplierId, scope.supplierId),
        SENT_ORDER,
      ),
    )
    .limit(1);
  if (!order) throw unavailable();
}

export async function portalOrder(scope: PortalScope, orderId: string) {
  await ownOrder(scope, orderId);
  const [view, company] = await Promise.all([
    supplierOrderView(db, {
      workspaceId: scope.workspaceId,
      orderId,
    }).catch(neutral),
    publicCompany(db, scope.workspaceId),
  ]);
  if (!view) throw unavailable();
  return orderAnswer(view, company);
}

export async function confirmPortalOrder(
  scope: PortalScope,
  orderId: string,
  body: {
    name: string;
    note?: string | null;
    revision: number;
    promisedDate?: string | null;
    lines?: { lineId: string; promisedDate: string | null }[];
  },
) {
  await mustBeWritable(scope);
  await portalOrder(scope, orderId);
  await runWrite("Confirming an order", async (context) => {
    // Again under the order's lock, in case it changed hands meanwhile.
    const [order] = await context.tx
      .select({ supplierId: purchaseOrderTable.supplierId })
      .from(purchaseOrderTable)
      .where(
        and(
          eq(purchaseOrderTable.id, orderId),
          eq(purchaseOrderTable.workspaceId, scope.workspaceId),
        ),
      )
      .for("update");
    if (!order || order.supplierId !== scope.supplierId) throw unavailable();
    await acknowledgeOrder(context, {
      workspaceId: scope.workspaceId,
      orderId,
      name: body.name,
      note: body.note,
      revision: body.revision,
      promisedDate: body.promisedDate,
      lines: body.lines,
      userId: null,
      portalAccountId: scope.accountId,
    }).catch(neutral);
  });
  return portalOrder(scope, orderId);
}

export async function portalOrderPdf(
  scope: PortalScope,
  orderId: string,
  locale: string,
) {
  const order = await portalOrder(scope, orderId);
  // The revision the supplier was sent, never the draft of an amendment.
  return renderOrderPdf({
    workspaceId: scope.workspaceId,
    orderId,
    revision: order.revision,
    prices: true,
    locale,
  });
}

export type PortalQuoteStatus = "open" | "submitted" | "declined" | "closed";

export async function listPortalQuotes(scope: PortalScope) {
  const rows = await db
    .select({ quote: supplierQuoteTable, rfq: rfqTable })
    .from(supplierQuoteTable)
    .leftJoin(rfqTable, eq(rfqTable.id, supplierQuoteTable.rfqId))
    .where(
      and(
        eq(supplierQuoteTable.workspaceId, scope.workspaceId),
        eq(supplierQuoteTable.supplierId, scope.supplierId),
        notInArray(supplierQuoteTable.status, ["draft", "cancelled"]),
      ),
    )
    .orderBy(desc(supplierQuoteTable.createdAt))
    .limit(MAX_LIST);
  return rows
    .filter((row) => isOpenable(row))
    .map(({ quote, rfq }) => {
      const canAnswer = mayAnswer({ quote, rfq });
      const status: PortalQuoteStatus = !canAnswer
        ? "closed"
        : quote.status === "declined"
          ? "declined"
          : quote.status === "submitted"
            ? "submitted"
            : "open";
      return {
        id: quote.id,
        number: rfq?.number ?? quote.number,
        title: rfq?.title ?? null,
        dueDate: rfq?.dueDate ?? null,
        status,
        canAnswer,
        submittedAt: quote.submittedAt,
      };
    });
}

const quoteRef = (scope: PortalScope, quoteId: string) => ({
  id: null,
  workspaceId: scope.workspaceId,
  recordId: quoteId,
  supplierId: scope.supplierId,
  portalAccountId: scope.accountId,
});

export function portalQuote(scope: PortalScope, quoteId: string) {
  return publicQuote(quoteRef(scope, quoteId)).catch(neutral);
}

export async function answerPortalQuote(
  scope: PortalScope,
  quoteId: string,
  answer: QuoteAnswer,
) {
  await mustBeWritable(scope);
  await submitPublicQuote(quoteRef(scope, quoteId), answer).catch(neutral);
  return portalQuote(scope, quoteId);
}

export async function declinePortalQuote(
  scope: PortalScope,
  quoteId: string,
  input: { name: string; reason?: string | null },
) {
  await mustBeWritable(scope);
  await declinePublicQuote(quoteRef(scope, quoteId), input).catch(neutral);
  return portalQuote(scope, quoteId);
}

export async function portalQuotePdf(
  scope: PortalScope,
  quoteId: string,
  locale: string,
) {
  await portalQuote(scope, quoteId);
  return renderRequestPdf({ workspaceId: scope.workspaceId, quoteId, locale });
}

export type PortalDocument = {
  kind: "purchase_order" | "request_for_quote";
  recordId: string;
  number: string;
  revision: number | null;
};

/**
 * Documents the supplier may download: the PDF of each order as last sent,
 * and of each request for quote. Both are what their emails attach.
 */
export async function listPortalDocuments(
  scope: PortalScope,
): Promise<PortalDocument[]> {
  const [orders, quotes] = await Promise.all([
    listPortalOrders(scope),
    listPortalQuotes(scope),
  ]);
  return [
    ...orders.map((order) => ({
      kind: "purchase_order" as const,
      recordId: order.id,
      number: order.number,
      revision: order.revision,
    })),
    ...quotes.map((quote) => ({
      kind: "request_for_quote" as const,
      recordId: quote.id,
      number: quote.number,
      revision: null,
    })),
  ];
}

export function listPortalCorrectiveActions(scope: PortalScope) {
  return portalCorrectiveActions(scope);
}
