import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModuleDestination } from "@/components/common/shell-destinations";
import { SidebarProvider } from "@/components/ui/sidebar";
import { ModulePanel } from "./module-panel";

const m = vi.hoisted(() => ({
  pathname: "/dashboard/workspace/w1/quality",
  search: {} as Record<string, unknown>,
  can: {} as Record<string, boolean>,
  checking: false,
  onDevice: false,
  navigate: vi.fn(),
  openCustomize: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => m.navigate,
  useLocation: ({ select }: { select: (location: object) => unknown }) =>
    select({ pathname: m.pathname, search: m.search }),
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
vi.mock("@/components/common/customize-sidebar-dialog", () => ({
  useCustomizeSidebarDialog: (
    select: (state: { setOpen: () => void }) => unknown,
  ) => select({ setOpen: m.openCustomize }),
}));
vi.mock("@/lib/shared-device", () => ({
  useSharedDeviceMode: () => m.onDevice,
}));

function renderPanel(module: ModuleDestination) {
  render(
    <SidebarProvider>
      <ModulePanel module={module} workspaceId="w1" />
    </SidebarProvider>,
  );
}

function rowLabels() {
  return screen
    .getAllByRole("button")
    .map((button) => button.textContent)
    .filter((text) => text !== "navigation:customize.open");
}

function activeLabel() {
  return document.querySelector("[data-active='true']")?.textContent;
}

beforeEach(() => {
  m.pathname = "/dashboard/workspace/w1/quality";
  m.search = {};
  m.checking = false;
  m.onDevice = false;
  m.can = {
    canReadQualityIssues: true,
    canReadGauges: true,
    canManageWorkspace: true,
  };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ModulePanel", () => {
  it("lists the module's sections and marks the first one by default", () => {
    renderPanel("quality");
    expect(rowLabels()).toEqual([
      "quality:tabs.issues",
      "quality:tabs.actions",
      "quality:tabs.gauges",
      "quality:tabs.dashboard",
      "quality:tabs.settings",
    ]);
    expect(activeLabel()).toBe("quality:tabs.issues");
    expect(screen.getByText("apps:quality.description")).toBeInTheDocument();
    expect(screen.getByText("navigation:customize.open")).toBeInTheDocument();
  });

  it("marks the tab in the search and opens a section on the module home", () => {
    m.search = { tab: "gauges" };
    renderPanel("quality");
    expect(activeLabel()).toBe("quality:tabs.gauges");

    fireEvent.click(screen.getByText("quality:tabs.dashboard"));
    expect(m.navigate).toHaveBeenCalledWith({
      to: "/dashboard/workspace/$workspaceId/quality",
      params: { workspaceId: "w1" },
      search: { tab: "dashboard" },
    });
  });

  it("maps a detail route to its section", () => {
    m.pathname = "/dashboard/workspace/w1/quality/issues/i1";
    renderPanel("quality");
    expect(activeLabel()).toBe("quality:tabs.issues");

    cleanup();
    m.can = { canReadMaintenance: true, canReadWorkCenters: true };
    m.pathname = "/dashboard/workspace/w1/maintenance/work-centers/wc1";
    renderPanel("maintenance");
    expect(activeLabel()).toBe("maintenance:tabs.workCenters");

    cleanup();
    m.can = { canReadCosts: true };
    m.pathname = "/dashboard/workspace/w1/costing/project/p1";
    renderPanel("costing");
    expect(activeLabel()).toBe("costing:tabs.projects");
  });

  it("hides the sections the role does not grant", () => {
    m.can = { canReadGauges: true };
    m.search = { tab: "issues" };
    renderPanel("quality");
    expect(rowLabels()).toEqual(["quality:tabs.gauges"]);
    // The page falls back to its first visible tab, and so does the panel.
    expect(activeLabel()).toBe("quality:tabs.gauges");
  });

  it("leads people who only count or only move stock to what they may open", () => {
    m.can = { canCountStock: true };
    m.pathname = "/dashboard/workspace/w1/inventory";
    renderPanel("inventory");
    expect(rowLabels()).toEqual([
      "inventory:tabs.counts",
      "inventory:pages.scan",
    ]);

    cleanup();
    m.can = { canMoveStock: true };
    renderPanel("inventory");
    expect(rowLabels()).toEqual(["inventory:pages.scan"]);
  });

  it("shows Maintenance's extra pages only when the More menu does", () => {
    m.can = { canReadMaintenance: true };
    m.pathname = "/dashboard/workspace/w1/maintenance/scoreboard";
    renderPanel("maintenance");
    expect(screen.getByText("navigation:sidebar.more")).toBeInTheDocument();
    expect(
      screen.getByText("maintenance:actions.scoreboard"),
    ).toBeInTheDocument();
    expect(screen.queryByText("maintenance:actions.report")).toBeNull();
    expect(activeLabel()).toBe("maintenance:actions.scoreboard");
    expect(screen.queryByText("maintenance:tabs.workCenters")).toBeNull();

    fireEvent.click(screen.getByText("maintenance:actions.scoreboard"));
    expect(m.navigate).toHaveBeenCalledWith({
      to: "/dashboard/workspace/$workspaceId/maintenance/scoreboard",
      params: { workspaceId: "w1" },
    });

    cleanup();
    m.can = { canCreateMaintenance: true };
    renderPanel("maintenance");
    expect(rowLabels()).toEqual(["maintenance:actions.report"]);
  });

  it("shows no sections while permissions load", () => {
    m.checking = true;
    m.can = { canReadMaintenance: true, canCreateMaintenance: true };
    renderPanel("maintenance");
    expect(rowLabels()).toEqual([]);
    expect(screen.queryByText("navigation:sidebar.more")).toBeNull();
    expect(
      screen.getByText("apps:maintenance.description"),
    ).toBeInTheDocument();
  });

  it("leaves out Customize sidebar on a shared device", () => {
    m.onDevice = true;
    renderPanel("costing");
    expect(screen.queryByText("navigation:customize.open")).toBeNull();
  });
});
