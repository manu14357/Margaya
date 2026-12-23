import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CostingPage from "./costing-page";

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  expensesAdding: vi.fn(),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/components/common/layout", () => {
  const Layout = ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  );
  Layout.TopBar = ({ actions }: { actions?: ReactNode }) => (
    <header>{actions}</header>
  );
  return { default: Layout };
});
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/components/workspace-apps/app-gate", () => ({
  AppGate: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canReadCosts: () => Boolean(m.can.readCosts),
    canReadCostRates: () => Boolean(m.can.readRates),
    canManageCostRates: () => Boolean(m.can.manageRates),
    canCreateExpenses: () => Boolean(m.can.createExpenses),
    canReadExpenses: () => false,
    canApproveExpenses: () => false,
    canManageWebhooks: () => Boolean(m.can.manageSettings),
    canCreateSalesInvoices: () => Boolean(m.can.invoice),
    canReadSalesPrices: () => Boolean(m.can.salesPrices),
    isCheckingPermissions: false,
  }),
}));
vi.mock("@/components/module-help/module-intro-card", () => ({
  ModuleIntroCard: () => null,
}));
vi.mock("./costing-projects-tab", () => ({ CostingProjectsTab: () => null }));
vi.mock("./costing-exports-tab", () => ({ CostingExportsTab: () => null }));
vi.mock("./costing-settings-section", () => ({
  CostingSettingsSection: () => <p>settings section</p>,
}));
vi.mock("./costing-rates-tab", () => ({ CostingRatesTab: () => null }));
vi.mock("./billing-tab", () => ({ BillingTab: () => <p>billing tab</p> }));
vi.mock("./expenses-tab", () => ({
  ExpensesTab: ({ adding }: { adding: boolean }) => {
    m.expensesAdding(adding);
    return null;
  },
}));

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  m.can = {};
});

describe("CostingPage", () => {
  it("shows only the tabs the role grants", () => {
    m.can = { createExpenses: true };
    render(<CostingPage workspaceId="w1" />);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "costing:tabs.expenses",
    ]);
  });

  it("adds Settings for people who manage workspace settings", () => {
    m.can = { readCosts: true, manageSettings: true };
    render(<CostingPage workspaceId="w1" tab="settings" />);
    expect(
      screen.getByRole("tab", { name: "costing:tabs.settings" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("settings section")).toBeInTheDocument();
  });

  it("adds Billing only with costs, invoices and sales prices", () => {
    m.can = { readCosts: true, invoice: true };
    const { unmount } = render(<CostingPage workspaceId="w1" />);
    expect(
      screen.queryByRole("tab", { name: "costing:tabs.billing" }),
    ).not.toBeInTheDocument();
    unmount();
    m.can = { readCosts: true, invoice: true, salesPrices: true };
    render(<CostingPage workspaceId="w1" tab="billing" />);
    expect(
      screen.getByRole("tab", { name: "costing:tabs.billing" }),
    ).toBeInTheDocument();
    expect(screen.getByText("billing tab")).toBeInTheDocument();
  });

  it("puts the tab's create action in the top bar", () => {
    m.can = { createExpenses: true };
    render(<CostingPage workspaceId="w1" tab="expenses" />);
    fireEvent.click(
      screen.getByRole("button", { name: "costing:expenses.add" }),
    );
    expect(m.expensesAdding).toHaveBeenLastCalledWith(true);
  });

  it("says so when the role grants no costing at all", () => {
    render(<CostingPage workspaceId="w1" />);
    expect(screen.getByText("costing:noAccess.title")).toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  });
});
