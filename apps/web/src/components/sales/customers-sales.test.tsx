import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { customerQuery } from "@/components/customers/customers-list";
import type { SalesRule } from "@/fetchers/sales/setup";
import { ItemSalesSection } from "./item-sales-section";
import { pipelineQuery, shownStages } from "./pipeline-tab";
import { localToday } from "./pipeline-ui";
import { PriceBreaksDialog, readBreaks } from "./price-breaks-dialog";
import { PricesTab } from "./prices-tab";
import { ruleValue, SalesRulesEditor } from "./sales-rules-editor";

// The Customers lane's screens: price lists, the price breaks dialog, the
// item's Sales section, the rules editor, and the pure helpers behind them.

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  apps: [] as string[],
  priceLists: { isPending: false, isError: false, data: undefined } as {
    isPending: boolean;
    isError: boolean;
    data?: unknown;
    refetch?: () => void;
  },
  itemPrices: { isPending: false, isError: false, data: undefined } as {
    isPending: boolean;
    isError: boolean;
    data?: unknown;
  },
  rules: { isPending: false, isError: false, data: undefined } as {
    isPending: boolean;
    isError: boolean;
    data?: unknown;
  },
  setSalePrice: vi.fn(),
  updateRule: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({
    children,
    to,
    params = {},
  }: {
    children?: ReactNode;
    to: string;
    params?: Record<string, string>;
  }) => (
    <a href={to.replace(/\$(\w+)/g, (_, key) => params[key] ?? "")}>
      {children}
    </a>
  ),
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
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    isPending: false,
    isEnabled: (key: string) => m.apps.includes(key),
  }),
}));
vi.mock("@/components/version-display", () => ({ APP_VERSION: "1.0.0" }));
vi.mock("@/hooks/queries/customers/use-price-lists", () => ({
  usePriceLists: () => m.priceLists,
  useItemPrices: () => m.itemPrices,
}));
vi.mock("@/hooks/mutations/customers/use-price-list-mutations", () => ({
  usePriceListMutations: () => ({
    create: { mutate: vi.fn(), isPending: false },
    update: { mutate: vi.fn(), isPending: false },
    setSalePrice: { mutateAsync: m.setSalePrice, isPending: false },
  }),
}));
vi.mock("@/hooks/queries/customers/use-customers", () => ({
  useItemPartNumbers: () => ({
    isPending: false,
    isError: false,
    data: { partNumbers: [] },
  }),
  useCustomerTypes: () => ({ data: { types: [] } }),
  useCustomer: () => ({ data: undefined }),
}));
vi.mock("@/hooks/queries/sales/use-sales-setup", () => ({
  useSalesRules: () => m.rules,
}));
vi.mock("@/hooks/mutations/sales/use-sales-setup-mutations", () => ({
  useSalesRuleMutations: () => ({
    create: { mutate: vi.fn(), isPending: false },
    update: { mutate: m.updateRule, isPending: false },
    remove: { mutate: vi.fn(), isPending: false },
  }),
}));

function renderWith(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

beforeEach(() => {
  m.can = {};
  m.apps = ["sales"];
  m.priceLists = { isPending: false, isError: false, data: undefined };
  m.itemPrices = { isPending: false, isError: false, data: undefined };
  m.rules = { isPending: false, isError: false, data: undefined };
  m.setSalePrice.mockReset().mockResolvedValue({});
  m.updateRule.mockReset();
});
afterEach(cleanup);

describe("helpers", () => {
  it("reads price breaks: an empty price is no price, a price needs a quantity", () => {
    expect(
      readBreaks([
        { minQuantity: "1", unitPrice: "2,5" },
        { minQuantity: "", unitPrice: "" },
      ]),
    ).toEqual([{ minQuantity: "1", unitPrice: "2.5" }]);
    expect(readBreaks([{ minQuantity: "", unitPrice: "3" }])).toBeNull();
    expect(readBreaks([])).toEqual([]);
  });

  it("sends a rule's limit only when its check has one", () => {
    expect(ruleValue("not_sold", "5")).toBeNull();
    expect(ruleValue("min_quantity", " 12,5 ")).toBe("12.5");
  });

  it("turns the address into filters", () => {
    expect(
      customerQuery({ q: "north", status: "made-up", kind: "Retail" }),
    ).toEqual({ q: "north", type: "Retail" });
    expect(pipelineQuery({ status: "won" }).outcome).toBe("won");
    expect(pipelineQuery({ status: "nonsense" }).outcome).toBe("open");
    const stages = [
      { slug: "a", outcome: "open" },
      { slug: "b", outcome: "won" },
    ] as Parameters<typeof shownStages>[0];
    expect(shownStages(stages, "open").map((stage) => stage.slug)).toEqual([
      "a",
    ]);
    expect(shownStages(stages, "all")).toHaveLength(2);
    expect(localToday(new Date(2027, 0, 5))).toBe("2027-01-05");
  });
});

describe("PricesTab", () => {
  const props = { workspaceId: "ws", search: {}, onSearchChange: vi.fn() };

  it("tells a person without the right why there is nothing", () => {
    renderWith(<PricesTab {...props} />);
    expect(screen.getByText("sales:prices.noAccessTitle")).toBeTruthy();
  });

  it("shows the empty state, then the lists with their marks", () => {
    m.can = { canReadSalesPrices: true, canUpdateCustomers: true };
    m.priceLists = {
      isPending: false,
      isError: false,
      data: { priceLists: [] },
    };
    const { rerender } = renderWith(<PricesTab {...props} />);
    expect(screen.getByText("sales:prices.emptyTitle")).toBeTruthy();

    m.priceLists = {
      isPending: false,
      isError: false,
      data: {
        priceLists: [
          {
            id: "std",
            name: "Standard USD",
            currency: "USD",
            isDefault: true,
            customerType: null,
            validFrom: null,
            validTo: null,
            active: true,
            itemCount: 3,
            customerCount: 0,
            updatedAt: "2027-01-01T00:00:00Z",
          },
          {
            id: "old",
            name: "Old deal",
            currency: "USD",
            isDefault: false,
            customerType: "Distributor",
            validFrom: null,
            validTo: "2001-01-01",
            active: true,
            itemCount: 1,
            customerCount: 2,
            updatedAt: "2027-01-01T00:00:00Z",
          },
        ],
      },
    };
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <PricesTab {...props} />
      </QueryClientProvider>,
    );
    expect(screen.getByText("Standard USD")).toBeTruthy();
    expect(screen.getByText("sales:prices.standard")).toBeTruthy();
    expect(screen.getByText("sales:prices.ended")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /Old deal/ }).getAttribute("href"),
    ).toBe("/dashboard/workspace/ws/sales/price-lists/old");
  });

  it("offers a retry when the lists fail", () => {
    m.can = { canReadSalesPrices: true };
    const refetch = vi.fn();
    m.priceLists = { isPending: false, isError: true, refetch };
    renderWith(<PricesTab {...props} />);
    fireEvent.click(screen.getByRole("button"));
    expect(refetch).toHaveBeenCalled();
  });
});

describe("PriceBreaksDialog", () => {
  it("refuses a price without a quantity and saves the rest", async () => {
    const onSave = vi.fn().mockResolvedValue({});
    const onOpenChange = vi.fn();
    renderWith(
      <PriceBreaksDialog
        title="Prices"
        currency="USD"
        unitCode="pcs"
        breaks={[{ minQuantity: "1", unitPrice: "10" }]}
        open
        onOpenChange={onOpenChange}
        onSave={onSave}
      />,
    );
    fireEvent.click(screen.getByText("sales:prices.breaks.add"));
    const price = screen.getByLabelText(
      'sales:prices.breaks.priceOf {"line":2}',
    );
    fireEvent.change(price, { target: { value: "8" } });
    fireEvent.click(screen.getByText("customers:form.save"));
    expect(
      await screen.findByText("sales:prices.breaks.incomplete"),
    ).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();

    const quantity = screen.getByLabelText(
      'sales:prices.breaks.fromOf {"line":2}',
    );
    fireEvent.change(quantity, { target: { value: "100" } });
    fireEvent.click(screen.getByText("customers:form.save"));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith([
        { minQuantity: "1", unitPrice: "10" },
        { minQuantity: "100", unitPrice: "8" },
      ]),
    );
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });
});

describe("ItemSalesSection", () => {
  const item = {
    id: "item",
    number: "BOLT",
    revision: "",
    name: "Bolt",
    unit: { id: "u", code: "pcs", name: "Pieces" },
  };

  it("shows nothing while Sales and Service are off", () => {
    m.apps = [];
    m.can = { canReadCustomers: true, canReadSalesPrices: true };
    const { container } = renderWith(
      <ItemSalesSection workspaceId="ws" item={item} />,
    );
    expect(container.textContent).toBe("");
  });

  it("hides the sale price from a person without the right", () => {
    m.can = { canReadCustomers: true };
    renderWith(<ItemSalesSection workspaceId="ws" item={item} />);
    expect(screen.getByText("sales:prices.item.title")).toBeTruthy();
    expect(screen.queryByText("sales:prices.item.salePrice")).toBeNull();
    expect(screen.getByText("customers:parts.emptyItem")).toBeTruthy();
  });

  it("shows the own price and the other lists, and saves a new one", async () => {
    m.can = {
      canReadCustomers: true,
      canReadSalesPrices: true,
      canUpdateSalesPrices: true,
      canUpdateCustomers: true,
    };
    const list = (
      id: string,
      name: string,
      isDefault: boolean,
      price: string,
    ) => ({
      id,
      name,
      currency: "USD",
      isDefault,
      customerType: null,
      validFrom: null,
      validTo: null,
      active: true,
      breaks: [{ minQuantity: "1", unitPrice: price }],
    });
    m.itemPrices = {
      isPending: false,
      isError: false,
      data: {
        currency: "USD",
        priceLists: [
          list("std", "Standard USD", true, "10"),
          list("dist", "Distributors", false, "9"),
        ],
      },
    };
    renderWith(<ItemSalesSection workspaceId="ws" item={item} />);
    expect(screen.getByText("$10.00")).toBeTruthy();
    expect(screen.getByText("Distributors")).toBeTruthy();
    fireEvent.click(screen.getByText("sales:prices.item.change"));
    fireEvent.click(await screen.findByText("customers:form.save"));
    await waitFor(() =>
      expect(m.setSalePrice).toHaveBeenCalledWith({
        itemId: "item",
        input: {
          currency: "USD",
          breaks: [{ minQuantity: "1", unitPrice: "10" }],
        },
      }),
    );
  });
});

describe("SalesRulesEditor", () => {
  const rule = (values: Partial<SalesRule>): SalesRule => ({
    id: "r1",
    name: "Floor price",
    condition: "min_unit_price",
    value: null,
    item: null,
    category: null,
    customer: null,
    customerType: "Retail",
    message: null,
    severity: "block",
    active: true,
    ...values,
  });

  it("describes each rule, hides a price it may not show, and turns one off", () => {
    m.rules = {
      isPending: false,
      isError: false,
      data: {
        rules: [
          rule({}),
          rule({
            id: "r2",
            name: "Steps",
            condition: "quantity_multiple",
            value: "10",
            severity: "warn",
            customerType: null,
            item: { id: "i", name: "Cable", number: "CAB", revision: "" },
          }),
        ],
      },
    };
    renderWith(<SalesRulesEditor workspaceId="ws" />);
    expect(screen.getByText("sales:rules.block")).toBeTruthy();
    expect(screen.getByText("sales:rules.warn")).toBeTruthy();
    const summaries = screen.getAllByText(/^sales:rules\.summary/);
    expect(summaries[0]?.textContent).toContain("sales:prices.hidden");
    expect(summaries[1]?.textContent).toContain(
      "sales:rules.conditions.quantityMultiple: 10",
    );
    expect(summaries[1]?.textContent).toContain('"what":"CAB"');

    fireEvent.click(
      screen.getByLabelText('sales:rules.activeOf {"name":"Steps"}'),
    );
    expect(m.updateRule).toHaveBeenCalledWith(
      { id: "r2", input: { active: false } },
      expect.anything(),
    );
  });

  it("asks for the first rule", () => {
    m.rules = { isPending: false, isError: false, data: { rules: [] } };
    renderWith(<SalesRulesEditor workspaceId="ws" />);
    expect(screen.getByText("sales:rules.empty")).toBeTruthy();
    expect(screen.getByText("sales:rules.add")).toBeTruthy();
  });
});
