import { configurationsOf } from "../configurator/uses";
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
        pricingRuleId: chosen.pricingRuleId ?? null,
        priceTrace: chosen.priceTrace ?? null,
        promisedDate:
          chosen.leadTimeDays === null
            ? null
            : shiftDate(today, chosen.leadTimeDays),
        quoteLineId: line.id,
        note: line.note,
        // The code and the rate the quote kept, carried as they are.
        ...(line.taxRate !== undefined && line.taxRate !== null
          ? { taxCodeId: line.taxCodeId ?? null, taxRate: line.taxRate }
          : {}),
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
      const taken = orderLinesOf(offer, state.lines, today);
      // A configured line stays configured on the order.
      const configurations = await configurationsOf(
        context.tx,
        "sales_quote_line",
        taken.flatMap((line) => line.quoteLineId ?? []),
      );
      const lines = taken.map((line) => {
        const chosen = configurations.get(line.quoteLineId ?? "");
        return {
          ...line,
          configurationId: chosen?.itemId === line.itemId ? chosen?.id : null,
        };
      });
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
        exchangeRate: offer.exchangeRate ?? quote.exchangeRate,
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
