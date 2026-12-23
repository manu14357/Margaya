import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import InventoryPage from "./inventory-page";

// Who lands where in the module: the tabs, the Scan page, or nothing.

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  checking: false,
}));

vi.mock("@tanstack/react-router", () => ({
  Navigate: ({ to }: { to: string }) => <p>goes to {to}</p>,
  useNavigate: () => vi.fn(),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () =>
    new Proxy(
      { isCheckingPermissions: m.checking },
      {
        get: (target, key: string) =>
          key in target ? target[key as keyof typeof target] : () => m.can[key],
      },
    ),
}));
vi.mock("@/lib/shared-device", () => ({ useSharedDeviceMode: () => false }));
vi.mock("@/components/workspace-apps/app-gate", () => ({
  AppGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/components/common/layout", () => {
  const Layout = ({ children }: { children: ReactNode }) => (
    <main>{children}</main>
  );
  Layout.TopBar = () => null;
  return { default: Layout };
});
vi.mock("@/components/common/view-tabs", () => ({
  ViewTabs: ({ tabs }: { tabs: { value: string }[] }) => (
    <nav>{tabs.map((tab) => tab.value).join(" ")}</nav>
  ),
}));
vi.mock("@/components/module-help/module-intro-card", () => ({
  ModuleIntroCard: () => <p>intro</p>,
}));
vi.mock("./stock-tab", () => ({ StockTab: () => <p>stock tab</p> }));
vi.mock("./counts-tab", () => ({ CountsTab: () => <p>counts tab</p> }));
vi.mock("./documents-tab", () => ({ DocumentsTab: () => null }));
vi.mock("./movements-tab", () => ({ MovementsTab: () => null }));
vi.mock("./locations-tab", () => ({ LocationsTab: () => null }));
vi.mock("./kanban-tab", () => ({ KanbanTab: () => null }));
vi.mock("./settings-tab", () => ({ SettingsTab: () => null }));

const show = (tab?: "stock" | "counts") =>
  render(<InventoryPage workspaceId="w1" tab={tab} search={{}} />);
const scan = "goes to /dashboard/workspace/$workspaceId/inventory/scan";

beforeEach(() => {
  m.can = {};
  m.checking = false;
});
afterEach(cleanup);

describe("the Inventory page", () => {
  it("opens on Stock, with the intro, for people who may read stock", () => {
    m.can = { canReadStock: true };
    show();
    expect(screen.getByText("stock tab")).toBeInTheDocument();
    expect(screen.getByText("intro")).toBeInTheDocument();
  });

  it("opens on Counts alone for people who only count", () => {
    m.can = { canCountStock: true };
    show("stock");
    expect(screen.getByText("counts tab")).toBeInTheDocument();
    expect(screen.getByRole("navigation")).toHaveTextContent(/^counts$/);
    expect(screen.queryByText("intro")).toBeNull();
  });

  it("sends people who only move stock to the Scan page", () => {
    m.can = { canMoveStock: true };
    show();
    expect(screen.getByText(scan)).toBeInTheDocument();
  });

  it("waits for the permissions, and says so when there is nothing to open", () => {
    m.checking = true;
    show();
    expect(screen.queryByText(scan)).toBeNull();
    expect(screen.queryByText("inventory:noAccess.title")).toBeNull();
    cleanup();
    m.checking = false;
    show();
    expect(screen.getByText("inventory:noAccess.title")).toBeInTheDocument();
  });
});
