import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useOrderHistory } from "./order-history";
import { useSupplierHistoryAction } from "./supplier-labels";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));

describe("what the histories say", () => {
  it("says why a reopened order lost its quote", () => {
    const { describeAction } = renderHook(() => useOrderHistory()).result
      .current;
    const say = (quote: string | null, order: string | null) =>
      describeAction("quote_unlinked", { quote, order });
    expect(say("SQ-1", "PO-2")).toBe(
      'purchasing:orders.history.quoteOrderedElsewhere {"quote":"SQ-1","order":"PO-2"}',
    );
    expect(say("SQ-1", null)).toBe(
      'purchasing:orders.history.quoteChanged {"quote":"SQ-1"}',
    );
    expect(say(null, null)).toBe("purchasing:orders.history.quoteGone");
  });

  it("counts what a price list changed", () => {
    const say = renderHook(() => useSupplierHistoryAction()).result.current;
    expect(say("items_imported", { added: 2, updated: 0, prices: 9 })).toBe(
      'purchasing:suppliers.history.itemsImported {"added":"2","updated":"0"}',
    );
  });
});
