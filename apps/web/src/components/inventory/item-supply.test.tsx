import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ItemStockSupply } from "@/fetchers/inventory/stock";
import { ItemSupplySection, SupplyFigures } from "./item-supply";

const m = vi.hoisted(() => ({ getItemStockSupply: vi.fn() }));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children?: ReactNode; to: string }) => (
    <a href={to}>{children}</a>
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
vi.mock("@/fetchers/inventory/stock", async (original) => ({
  ...(await original<object>()),
  getItemStockSupply: m.getItemStockSupply,
}));
// The chart needs a measured box; its own tests cover drawing.
vi.mock("@/components/charts/bar-chart", () => ({
  default: ({ ariaLabel }: { ariaLabel: string }) => (
    <div role="img" aria-label={ariaLabel} />
  ),
}));

const supply = (patch: Partial<ItemStockSupply> = {}): ItemStockSupply => ({
  today: "2026-12-22",
  itemId: "i1",
  available: "120",
  used30: "30",
  used90: "90",
  perDay30: "1",
  perDay90: "1",
  daysOfCover: 120,
  onOrder: "500",
  onWorkOrders: "40",
  onSalesOrders: "0",
  forecast: null,
  weeks: [
    { start: "2026-12-14", used: "7" },
    { start: "2026-12-21", used: "3" },
  ],
  incoming: [
    {
      orderId: "po1",
      number: "PO-0001",
      supplierName: "Steel Supply",
      dueDate: "2026-12-01",
      quantity: "500",
      late: true,
    },
  ],
  ...patch,
});

function renderWith(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{node}</QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  m.getItemStockSupply.mockReset();
});

describe("SupplyFigures", () => {
  it("shows cover, use and the order figures the reader may see", () => {
    render(<SupplyFigures data={supply()} unit="kg" />);
    expect(
      screen.getByText('inventory:stock.supply.days {"count":120}'),
    ).toBeTruthy();
    expect(
      screen.getByText("inventory:stock.supply.onOrderLabel"),
    ).toBeTruthy();
    expect(screen.getByText("500 kg")).toBeTruthy();
    // A null figure (no planning rights here) is left out, a zero is shown.
    expect(
      screen.queryByText("inventory:stock.supply.forecastLabel"),
    ).toBeNull();
    expect(
      screen.getByText("inventory:stock.supply.onSalesOrdersLabel"),
    ).toBeTruthy();
  });

  it("says the item was not used when there is no pace", () => {
    render(
      <SupplyFigures
        data={supply({ daysOfCover: null, onOrder: null, onWorkOrders: null })}
        unit="kg"
      />,
    );
    expect(screen.getByText("inventory:stock.supply.noUse")).toBeTruthy();
    expect(
      screen.queryByText("inventory:stock.supply.onOrderLabel"),
    ).toBeNull();
    expect(
      screen.queryByText("inventory:stock.supply.onWorkOrdersLabel"),
    ).toBeNull();
  });
});

describe("ItemSupplySection", () => {
  it("loads the item's supply and lists late incoming orders", async () => {
    m.getItemStockSupply.mockResolvedValue(supply());
    renderWith(<ItemSupplySection workspaceId="ws" itemId="i1" unit="kg" />);
    expect(await screen.findByText("PO-0001")).toBeTruthy();
    expect(screen.getByText("Steel Supply")).toBeTruthy();
    expect(screen.getByText(/inventory:stock\.supply\.late/)).toBeTruthy();
    expect(
      screen.getByRole("img", { name: /inventory:stock\.supply\.chart/ }),
    ).toBeTruthy();
    expect(m.getItemStockSupply).toHaveBeenCalledWith("ws", "i1", undefined);
  });

  it("hides the incoming list without order rights", async () => {
    m.getItemStockSupply.mockResolvedValue(
      supply({ incoming: null, onOrder: null }),
    );
    renderWith(<ItemSupplySection workspaceId="ws" itemId="i1" unit="kg" />);
    expect(
      await screen.findByText("inventory:stock.supply.coverLabel"),
    ).toBeTruthy();
    expect(screen.queryByText("inventory:stock.supply.incoming")).toBeNull();
  });
});
