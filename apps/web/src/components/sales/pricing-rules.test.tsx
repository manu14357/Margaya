import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type PricingRule, readPriceTrace } from "@/fetchers/finance/pricing";
import type { Quote, QuoteBreak } from "@/fetchers/sales/quotes";
import { PriceTraceNote } from "./price-trace";
import {
  readPriority,
  ruleDraft,
  ruleInput,
  ruleReady,
} from "./pricing-rule-draft";
import { PricingRulesSection } from "./pricing-rules-section";
import { BreakCost, canRollUp, QuoteCostDialog } from "./quote-cost-rollup";

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  toast: { success: vi.fn(), error: vi.fn() },
  api: {
    listPricingRules: vi.fn(),
    createPricingRule: vi.fn(),
    updatePricingRule: vi.fn(),
    deletePricingRule: vi.fn(),
    rollUpQuoteCost: vi.fn(),
  },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () =>
    new Proxy({}, { get: (_, key: string) => () => m.can[key] ?? false }),
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@/fetchers/finance/pricing", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...m.api,
}));
vi.mock("@/hooks/queries/company-profile/use-company-profile", () => ({
  useCompanyProfile: () => ({ data: { currency: "USD" } }),
}));

const rule: PricingRule = {
  id: "r1",
  name: "Distributor rule",
  active: true,
  priority: 5,
  customer: null,
  customerType: "Distributor",
  item: null,
  itemCategory: null,
  minQuantity: "10",
  validFrom: null,
  validTo: null,
  kind: "discount",
  unitPrice: null,
  currency: null,
  discountPercent: "8.000",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const show = (element: ReactElement) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {element}
    </QueryClientProvider>,
  );

beforeEach(() => {
  m.can = { canReadPricingRules: true, canUpdatePricingRules: true };
  m.api.listPricingRules.mockResolvedValue([rule]);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the pricing rules section", () => {
  it("is not there, and asks nothing, without the right to read rules", () => {
    m.can = {};
    const { container } = show(<PricingRulesSection workspaceId="w1" />);
    expect(container.textContent).toBe("");
    expect(m.api.listPricingRules).not.toHaveBeenCalled();
  });

  it("lists who, what and how much; readers get no actions", async () => {
    m.can = { canReadPricingRules: true };
    show(<PricingRulesSection workspaceId="w1" />);
    expect(await screen.findByText("Distributor rule")).toBeTruthy();
    expect(
      screen.getByText('sales:pricingRules.percentOff {"percent":"8"}'),
    ).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says so when there are none, and offers a retry when it failed", async () => {
    m.api.listPricingRules.mockResolvedValueOnce([]);
    show(<PricingRulesSection workspaceId="w1" />);
    expect(await screen.findByText("sales:pricingRules.empty")).toBeTruthy();
    cleanup();
    m.api.listPricingRules.mockRejectedValueOnce(new Error("down"));
    show(<PricingRulesSection workspaceId="w1" />);
    fireEvent.click(await screen.findByText("maintenance:common.retry"));
    expect(await screen.findByText("Distributor rule")).toBeTruthy();
  });

  it("adds a discount for everyone", async () => {
    m.api.createPricingRule.mockResolvedValue(rule);
    show(<PricingRulesSection workspaceId="w1" />);
    fireEvent.click(await screen.findByText("sales:pricingRules.add"));
    fireEvent.change(screen.getByLabelText("sales:pricingRules.form.name"), {
      target: { value: " Spring " },
    });
    fireEvent.change(screen.getByLabelText("sales:pricingRules.form.percent"), {
      target: { value: "5" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "sales:pricingRules.form.create" }),
    );
    await waitFor(() =>
      expect(m.api.createPricingRule).toHaveBeenCalledWith(
        "w1",
        expect.objectContaining({
          name: "Spring",
          kind: "discount",
          discountPercent: "5",
          unitPrice: null,
          customerId: null,
          customerType: null,
        }),
      ),
    );
  });
});

describe("the rule form's values", () => {
  it("goes there and back, and drops choices taken back", () => {
    const draft = ruleDraft(rule);
    expect(ruleInput(draft, "USD")).toMatchObject({
      customerType: "Distributor",
      minQuantity: "10",
      discountPercent: "8",
      priority: 5,
    });
    expect(
      ruleInput(
        { ...draft, for: "everyone", kind: "price", unitPrice: "2.5" },
        "EUR",
      ),
    ).toMatchObject({
      customerType: null,
      unitPrice: "2.5",
      currency: "EUR",
      discountPercent: null,
    });
  });

  it("waits for everything the rule names", () => {
    const draft = { ...ruleDraft(null), name: "R", discountPercent: "5" };
    expect(ruleReady(draft, "USD")).toBe(true);
    expect(ruleReady({ ...draft, for: "customer" }, "USD")).toBe(false);
    expect(ruleReady({ ...draft, on: "item" }, "USD")).toBe(false);
    expect(ruleReady({ ...draft, discountPercent: "101" }, "USD")).toBe(false);
    expect(ruleReady({ ...draft, kind: "price" }, "USD")).toBe(false);
    expect(readPriority("1001")).toBeNull();
    expect(readPriority("-5")).toBe(-5);
  });
});

describe("a line's price trace", () => {
  it("names the rule and the percent", () => {
    const trace = JSON.stringify({
      kind: "discount",
      rule: "Distributor rule",
      percent: "8.000",
      list: "Standard",
    });
    show(<PriceTraceNote trace={trace} />);
    expect(
      screen.getByText(
        'sales:pricingRules.trace.discount {"rule":"Distributor rule","percent":"8"}',
      ),
    ).toBeTruthy();
  });

  it("shows nothing for no trace or one it can't read", () => {
    const { container } = show(<PriceTraceNote trace="{oops" />);
    expect(container.textContent).toBe("");
    expect(readPriceTrace(null)).toBeNull();
    expect(readPriceTrace("null")).toBeNull();
  });
});

describe("the cost roll-up", () => {
  const quote = {
    id: "q1",
    currency: "USD",
    allowedActions: ["edit"],
    costsHidden: false,
    pricesHidden: false,
  } as unknown as Quote;
  const entry = {
    unitCost: "18.4",
    costBreakdown: { material: "2.4", operations: "6", outside: "0" },
    priceSource: "markup",
    markupPercent: "50.000",
  } as unknown as QuoteBreak;

  it("shows the cost, its parts and the markup", () => {
    show(<BreakCost quote={quote} entry={entry} />);
    expect(screen.getByText(/\$18\.40/)).toBeTruthy();
    expect(screen.getByText(/costRollup\.material/)).toBeTruthy();
    expect(screen.queryByText(/costRollup\.outside/)).toBeNull();
    expect(
      screen.getByText('sales:quotes.costRollup.markupOf {"percent":"50"}'),
    ).toBeTruthy();
  });

  it("shows a markup per part when the parts had their own", () => {
    show(
      <BreakCost
        quote={quote}
        entry={
          {
            ...entry,
            markupPercent: "28.333",
            markups: { material: "20", operations: "40", outside: "10" },
          } as unknown as QuoteBreak
        }
      />,
    );
    expect(
      screen.getByText(
        'sales:quotes.costRollup.markupsOf {"material":"20","operations":"40","outside":"10"}',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/costRollup\.markupOf /)).toBeNull();
  });

  it("is only for drafts and people who see costs", () => {
    expect(canRollUp(quote)).toBe(true);
    expect(canRollUp({ ...quote, costsHidden: true })).toBe(false);
    expect(canRollUp({ ...quote, allowedActions: [] })).toBe(false);
    const { container } = show(
      <BreakCost quote={{ ...quote, costsHidden: true }} entry={entry} />,
    );
    expect(container.textContent).toBe("");
  });

  it("sends the markup only when asked, and lists what had no cost", async () => {
    m.api.rollUpQuoteCost.mockResolvedValue({
      updated: 1,
      missingCosts: ["BOLT"],
      missingRates: [],
    });
    show(
      <QuoteCostDialog
        workspaceId="w1"
        quote={quote}
        line={null}
        open
        onOpenChange={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "sales:quotes.costRollup.action" }),
    );
    expect(await screen.findByText("BOLT")).toBeTruthy();
    expect(m.api.rollUpQuoteCost).toHaveBeenCalledWith(
      { workspaceId: "w1", quoteId: "q1" },
      {},
    );
  });

  it("sends a markup for each part when asked", async () => {
    m.api.rollUpQuoteCost.mockResolvedValue({
      updated: 1,
      missingCosts: [],
      missingRates: [],
    });
    show(
      <QuoteCostDialog
        workspaceId="w1"
        quote={quote}
        line={null}
        open
        onOpenChange={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "sales:quotes.costRollup.priceFromCost",
      }),
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: "sales:quotes.costRollup.byPart" }),
    );
    const action = screen.getByRole("button", {
      name: "sales:quotes.costRollup.action",
    }) as HTMLButtonElement;
    expect(action.disabled).toBe(true);
    const fill = (key: string, value: string) =>
      fireEvent.change(
        screen.getByLabelText(`sales:quotes.costRollup.markupFor.${key}`),
        { target: { value } },
      );
    fill("material", "20");
    fill("operations", "40");
    fill("outside", "10");
    fireEvent.click(action);
    await waitFor(() =>
      expect(m.api.rollUpQuoteCost).toHaveBeenCalledWith(
        { workspaceId: "w1", quoteId: "q1" },
        { markups: { material: "20", operations: "40", outside: "10" } },
      ),
    );
  });
});
