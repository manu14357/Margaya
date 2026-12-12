import {
  createSalesOrder,
  type NewSalesOrderLine,
} from "../sales-order/service";
import { shiftDate } from "../utils/calendar-date";
import {
  announceQuote,
  assertQuoteAllows,
  onQuote,
  type QuoteCall,
  type QuoteLineRow,
  quoteHistory,
} from "./core";
import { type QuoteSnapshot, sentSnapshot } from "./snapshot";

// The order the customer said yes to: the lines it took, at the quantity and
// price of the snapshot it read. One live order per quote; the sales-order
// folder checks that again under the quote's lock.

export function orderLinesOf(
  offer: QuoteSnapshot,
  lines: readonly Pick<QuoteLineRow, "id" | "acceptedBreakId">[],
  today: string,
): NewSalesOrderLine[] {
  const taken = new Map(lines.map((line) => [line.id, line.acceptedBreakId]));
  return offer.lines.flatMap((line) => {
    const chosen = line.breaks.find((entry) => entry.id === taken.get(line.id));
    if (!chosen) return [];
    return [
      {
        kind: line.kind,
        itemId: line.itemId,
        description: line.description,
        customerPartNumber: line.customerPartNumber,
        unitId: line.unitId,
        quantity: chosen.quantity,
        unitPrice: chosen.unitPrice,
        discountPercent: chosen.discountPercent,
        priceSource: chosen.priceSource,
        promisedDate:
          chosen.leadTimeDays === null
            ? null
            : shiftDate(today, chosen.leadTimeDays),
        quoteLineId: line.id,
        note: line.note,
      },
    ];
  });
}

export async function convertQuote(
  call: QuoteCall & { userId: string },
): Promise<{ id: string; number: string }> {
  const { result } = await onQuote(
    call,
    "quote_convert",
    async (state, context) => {
      assertQuoteAllows("convert", state);
      const { quote, today } = state;
      const offer = sentSnapshot(quote);
      if (!offer) throw new Error("An answered quote has no snapshot");
      const lines = orderLinesOf(offer, state.lines, today);
      const dates = lines.flatMap((line) => line.promisedDate ?? []).sort();
      const order = await createSalesOrder(context, {
        workspaceId: quote.workspaceId,
        userId: call.userId,
        customerId: quote.customerId,
        contactId: quote.contactId,
        shipToId: quote.shipToId,
        billToId: quote.billToId,
        customerPo: quote.customerPo,
        quoteId: quote.id,
        ownerId: quote.ownerId,
        currency: offer.currency,
        taxPercent: offer.taxPercent,
        promisedDate: dates.at(-1) ?? null,
        terms: offer.terms,
        customerNotes: offer.customerNotes,
        lines,
      });
      await quoteHistory(context.tx, quote, "converted", call.userId, {
        order: order.number,
      });
      announceQuote(context, quote);
      return order;
    },
  );
  return result;
}
