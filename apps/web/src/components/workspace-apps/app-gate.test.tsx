import type { AppKey } from "@margaya/apps";
import { APP_DEFINITIONS } from "@margaya/apps";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppGate } from "./app-gate";

const m = vi.hoisted(() => ({
  rightsFailed: false,
  retryRights: vi.fn(),
  apps: {} as Record<string, unknown>,
  canManage: true,
  mutate: vi.fn(),
  openCustomize: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
}));
vi.mock("@/components/common/customize-sidebar-dialog", () => ({
  useCustomizeSidebarDialog: (
    select: (state: { setOpen: (open: boolean) => void }) => unknown,
  ) => select({ setOpen: m.openCustomize }),
}));
vi.mock("@/components/common/workspace-layout", () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => m.apps,
}));
vi.mock("@/hooks/mutations/workspace-app/use-workspace-app-mutations", () => ({
  useSetWorkspaceApp: () => ({
    mutate: m.mutate,
    isPending: false,
    variables: undefined,
  }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canManageWebhooks: () => m.canManage,
    isCheckingPermissions: false,
    permissionsFailed: m.rightsFailed,
    retryPermissions: m.retryRights,
  }),
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

function setApps(state: "pending" | "error" | AppKey[]) {
  const enabledKeys = Array.isArray(state) ? state : [];
  m.apps = {
    isPending: state === "pending",
    isError: state === "error",
    refetch: vi.fn(),
    enabledKeys,
    isEnabled: (key: AppKey) => enabledKeys.includes(key),
  };
}

function renderGate(appKey: AppKey = "quality") {
  return render(
    <AppGate workspaceId="w1" appKey={appKey}>
      <p>app screen</p>
    </AppGate>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  m.canManage = true;
  m.rightsFailed = false;
});

describe("AppGate", () => {
  it("shows a skeleton while the app list loads", () => {
    setApps("pending");
    renderGate();
    expect(screen.getByLabelText("apps:gate.loading")).toBeTruthy();
    expect(screen.queryByText("app screen")).toBeNull();
  });

  it("offers a retry when the list can't load", () => {
    setApps("error");
    renderGate();
    fireEvent.click(screen.getByRole("button", { name: "apps:gate.retry" }));
    expect(m.apps.refetch).toHaveBeenCalled();
    expect(screen.queryByText("app screen")).toBeNull();
  });

  it("says it didn't load, not that access is missing, when rights are unknown", () => {
    setApps(["quality"]);
    m.rightsFailed = true;
    renderGate();
    expect(screen.queryByText("app screen")).toBeNull();
    expect(screen.getByText("apps:gate.rightsErrorDescription")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "apps:gate.retry" }));
    expect(m.retryRights).toHaveBeenCalled();
  });

  it("renders the app when it is on", () => {
    setApps(["quality"]);
    renderGate();
    expect(screen.getByText("app screen")).toBeTruthy();
  });

  it("keeps the page when a refresh of the list fails", () => {
    setApps(["quality"]);
    m.apps = { ...m.apps, isError: true, data: ["quality"] };
    renderGate();
    expect(screen.getByText("app screen")).toBeTruthy();
  });

  it("previews an off app and lets an admin turn it on", () => {
    setApps([]);
    renderGate();
    expect(screen.queryByText("app screen")).toBeNull();
    expect(screen.getByText("apps:quality.preview.issues")).toBeTruthy();
    expect(screen.getByText("apps:gate.dataKept")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "apps:gate.turnOn" }));
    expect(m.mutate).toHaveBeenCalledWith(
      { appKey: "quality", enabled: true },
      expect.anything(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "navigation:customize.open" }),
    );
    expect(m.openCustomize).toHaveBeenCalledWith(true);
  });

  it("tells everyone else to ask an admin", () => {
    m.canManage = false;
    setApps([]);
    renderGate();
    expect(screen.getByText("apps:gate.askAdmin")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "apps:gate.turnOn" }),
    ).toBeNull();
  });

  it("says an unshipped app isn't available yet", () => {
    const { sales } = APP_DEFINITIONS;
    sales.available = false;
    try {
      setApps([]);
      renderGate("sales");
      expect(screen.getByText("apps:gate.notAvailable")).toBeTruthy();
      expect(
        screen.queryByRole("button", { name: "apps:gate.turnOn" }),
      ).toBeNull();
    } finally {
      sales.available = true;
    }
  });
});
