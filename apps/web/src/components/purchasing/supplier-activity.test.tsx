import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupplierPerformance } from "@/fetchers/purchasing/suppliers";
import {
  PerformanceFacts,
  SupplierPerformanceView,
  SupplierPurchases,
} from "./supplier-activity";

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  apps: ["purchasing", "quality"] as string[],
  listOrders: vi.fn(),
  listQuotes: vi.fn(),
  listSupplierReturns: vi.fn(),
  listBills: vi.fn(),
  getSupplierPerformance: vi.fn(),
  listRisks: vi.fn(),
}));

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
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () =>
    new Proxy({}, { get: (_, key: string) => () => m.can[key] ?? false }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    isEnabled: (key: string) => m.apps.includes(key),
  }),
}));
vi.mock("@/fetchers/purchasing/orders", async (original) => ({
  ...(await original<object>()),
  listOrders: m.listOrders,
}));
vi.mock("@/fetchers/purchasing/rfqs", async (original) => ({
  ...(await original<object>()),
  listQuotes: m.listQuotes,
}));
vi.mock("@/fetchers/purchasing/returns", async (original) => ({
  ...(await original<object>()),
  listSupplierReturns: m.listSupplierReturns,
}));
vi.mock("@/fetchers/finance/bills", async (original) => ({
  ...(await original<object>()),
  listBills: m.listBills,
}));
vi.mock("@/fetchers/purchasing/suppliers", async (original) => ({
  ...(await original<object>()),
  getSupplierPerformance: m.getSupplierPerformance,
}));
vi.mock("@/fetchers/quality/risks", async (original) => ({
  ...(await original<object>()),
  listRisks: m.listRisks,
}));

function renderWith(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{node}</QueryClientProvider>,
  );
}

const performance = (
  patch: Partial<SupplierPerformance> = {},
): SupplierPerformance => ({
  months: 12,
  start: "2026-01-01",
  end: "2027-01-01",
  delivery: {
    receiptLines: 4,
    dueLines: 4,
    onTimeLines: 3,
    onTimeRate: 0.75,
    inspectedQuantity: 0,
    rejectedQuantity: 0,
    rejectRate: null,
  },
  quality: null,
  prices: {
    currency: "USD",
    billedLines: 4,
    varianceLines: 1,
    billedValue: "200",
    variance: "10",
    varianceRate: 0.05,
    unconverted: 0,
  },
  ...patch,
});

beforeEach(() => {
  m.can = {};
  m.apps = ["purchasing", "quality"];
  m.listOrders.mockResolvedValue({
    orders: [
      {
        id: "po1",
        number: "PO-00001",
        status: "released",
        amending: false,
        orderDate: "2026-12-01",
        dueDate: "2026-12-20",
        late: false,
        currency: "USD",
        total: "50",
        createdAt: "2026-12-01T10:00:00.000Z",
      },
    ],
    total: 7,
  });
  m.listQuotes.mockResolvedValue({ quotes: [], total: 0, pageSize: 50 });
  m.listSupplierReturns.mockResolvedValue({ returns: [], hasMore: false });
  m.listBills.mockResolvedValue({
    bills: [
      {
        id: "b1",
        number: "BI-00001",
        supplierReference: "INV-9",
        status: "approved",
        matchResult: "ok",
        billDate: "2026-12-05",
        paidOn: null,
        currency: "USD",
        total: "45",
      },
    ],
    nextOffset: null,
  });
  m.getSupplierPerformance.mockResolvedValue(performance());
  m.listRisks.mockResolvedValue({ risks: [] });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("SupplierPurchases", () => {
  it("lists orders and bills, each only with its right", async () => {
    m.can = { canReadPurchaseOrders: true, canReadSupplierBills: true };
    renderWith(<SupplierPurchases workspaceId="w1" supplierId="s1" />);
    expect(await screen.findByText("PO-00001")).toBeTruthy();
    expect(await screen.findByText("BI-00001")).toBeTruthy();
    expect(
      screen.getByText('purchasing:suppliers.activity.seeAllCount {"count":7}'),
    ).toBeTruthy();
    expect(m.listOrders).toHaveBeenCalledWith("w1", {
      supplierId: "s1",
      sort: "-created",
      limit: "5",
    });
    expect(m.listBills).toHaveBeenCalledWith("w1", { supplierId: "s1" });
    // No rfq:read: the quotes are not asked for.
    expect(m.listQuotes).not.toHaveBeenCalled();
    expect(
      await screen.findByText("purchasing:suppliers.activity.noReturns"),
    ).toBeTruthy();
  });

  it("never asks for bills without supplier_bill:read", async () => {
    m.can = { canReadPurchaseOrders: true, canReadRfqs: true };
    renderWith(<SupplierPurchases workspaceId="w1" supplierId="s1" />);
    expect(await screen.findByText("PO-00001")).toBeTruthy();
    expect(
      await screen.findByText("purchasing:suppliers.activity.noQuotes"),
    ).toBeTruthy();
    expect(m.listBills).not.toHaveBeenCalled();
    expect(screen.queryByText("purchasing:tabs.bills")).toBeNull();
  });
});

describe("SupplierPerformanceView", () => {
  it("shows the on-time rate and the price variance with risks", async () => {
    m.can = { canReadRisks: true };
    renderWith(<SupplierPerformanceView workspaceId="w1" supplierId="s1" />);
    expect(await screen.findByText("75%")).toBeTruthy();
    expect(
      screen.getByText("purchasing:suppliers.performance.priceVariance"),
    ).toBeTruthy();
    expect(m.getSupplierPerformance).toHaveBeenCalledWith("w1", "s1", "12");
    expect(
      await screen.findByText("purchasing:suppliers.performance.noRisks"),
    ).toBeTruthy();
    expect(m.listRisks).toHaveBeenCalledWith("w1", {
      supplierId: "s1",
      status: "active",
    });
  });

  it("asks for no risks while Quality is off", async () => {
    m.can = { canReadRisks: true };
    m.apps = ["purchasing"];
    renderWith(<SupplierPerformanceView workspaceId="w1" supplierId="s1" />);
    expect(await screen.findByText("75%")).toBeTruthy();
    expect(m.listRisks).not.toHaveBeenCalled();
  });

  it("says so when no part is visible", async () => {
    m.getSupplierPerformance.mockResolvedValue(
      performance({ delivery: null, prices: null, quality: null }),
    );
    renderWith(<SupplierPerformanceView workspaceId="w1" supplierId="s1" />);
    expect(
      await screen.findByText("purchasing:suppliers.performance.noAccess"),
    ).toBeTruthy();
  });
});

describe("PerformanceFacts", () => {
  it("does not call a request late that still has time", () => {
    const quality = {
      lotsAccepted: 1,
      lotsRejected: 1,
      ncrs: 1,
      scarsSent: 1,
      scarsDue: 0,
      scarsAnsweredOnTime: 0,
      responseRate: null,
      averageResponseDays: null,
      score: null,
    };
    const tile = () =>
      screen.getByText("quality:scorecard.answered").closest("div")
        ?.textContent;
    const { unmount } = renderWith(
      <PerformanceFacts data={performance({ quality })} />,
    );
    expect(tile()).toBe("quality:scorecard.answered–");
    unmount();
    // Its day has passed: now it counts.
    renderWith(
      <PerformanceFacts
        data={performance({
          quality: { ...quality, scarsDue: 1, responseRate: 0, score: 38 },
        })}
      />,
    );
    expect(tile()).toContain("0%");
    expect(tile()).toContain("quality:scorecard.ofRequests");
  });

  it("leaves the variance out when prices are withheld", () => {
    renderWith(<PerformanceFacts data={performance({ prices: null })} />);
    expect(
      screen.queryByText("purchasing:suppliers.performance.priceVariance"),
    ).toBeNull();
    expect(screen.getByText("quality:scorecard.onTime")).toBeTruthy();
  });
});
