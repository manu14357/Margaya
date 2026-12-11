import { notifySystem } from "../notification/system";
import { memberIdsWith } from "../utils/member-ids-with";
import type { QuoteRow, RfqRow } from "./core";

// Inbox notices about a supplier's answer, to the person who asked. Never
// with a price.

export const QUOTE_SUBMITTED_TYPE = "supplier_quote_submitted";
export const QUOTE_DECLINED_TYPE = "supplier_quote_declined";

export async function notifyQuoteAnswered(input: {
  quote: Pick<QuoteRow, "id" | "workspaceId" | "number" | "createdBy">;
  rfq: Pick<RfqRow, "id" | "number" | "createdBy"> | null;
  supplierName: string;
  declined: boolean;
}) {
  const { quote, rfq, supplierName, declined } = input;
  const userId = rfq?.createdBy ?? quote.createdBy;
  if (!userId) return;
  // They may have left the workspace, or no longer read quotes.
  const readers = await memberIdsWith(quote.workspaceId, { rfq: ["read"] });
  if (!readers.includes(userId)) return;
  const number = rfq?.number ?? quote.number;
  await notifySystem({
    userId,
    type: declined ? QUOTE_DECLINED_TYPE : QUOTE_SUBMITTED_TYPE,
    // English fallbacks for email and digests; the web renders the type.
    title: declined
      ? `${supplierName} declined ${number}`
      : `${supplierName} answered ${number}`,
    content: declined
      ? `${supplierName} will not quote this time.`
      : `The prices of ${supplierName} are in.`,
    eventData: {
      workspaceId: quote.workspaceId,
      supplierQuoteId: quote.id,
      rfqId: rfq?.id ?? null,
      requestNumber: number,
      supplierName,
    },
    resourceId: quote.workspaceId,
    resourceType: "workspace",
    actorId: null,
  });
}
