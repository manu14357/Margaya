import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  apps: ["production"] as string[],
  rights: {} as Record<string, boolean>,
  checking: false,
  guest: false,
  openCustomize: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () =>
    new Proxy(
      {
        workspace: { id: "w1" },
        isCheckingPermissions: m.checking,
        isGuest: m.guest,
      },
      {
        get: (target, key: string) =>
          key in target
            ? target[key as keyof typeof target]
            : () => m.rights[key] ?? false,
      },
    ),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    isPending: false,
    isError: false,
    isEnabled: (key: string) => m.apps.includes(key),
  }),
}));
vi.mock("@/components/common/customize-sidebar-dialog", () => ({
  useCustomizeSidebarDialog: (
    select: (state: { setOpen: () => void }) => unknown,
  ) => select({ setOpen: m.openCustomize }),
}));
// The module's own Settings tab: one switch, so read-only can be seen.
vi.mock("./module-settings-registry", () => ({
  MODULE_TABS: {
    production: ({ workspaceId }: { workspaceId: string }) => (
      <button type="button">save {workspaceId}</button>
    ),
  },
  hasModuleSettings: (key: string) => key === "production" || key === "items",
}));

import { ModuleSettingsPage } from "./module-settings-page";

afterEach(cleanup);
beforeEach(() => {
  m.apps = ["production"];
  m.rights = {};
  m.checking = false;
  m.guest = false;
});

describe("a module's page in Settings", () => {
  it("mounts the module's own settings, editable with the right", () => {
    m.rights = { canReadWorkOrders: true, canManageWebhooks: true };
    render(<ModuleSettingsPage module="production" />);
    expect(screen.getByRole("button", { name: "save w1" })).toBeEnabled();
    expect(screen.queryByText("settings:hub.readOnly")).toBeNull();
    expect(
      screen.getByRole("link", { name: /settings:hub.module.openApp/ }),
    ).toHaveAttribute("href", "/dashboard/workspace/w1/production");
  });

  it("is read-only for someone who may read but not change it", () => {
    m.rights = { canReadWorkOrders: true };
    render(<ModuleSettingsPage module="production" />);
    expect(screen.getByText("settings:hub.readOnly")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "save w1" })).toBeDisabled();
  });

  it("says so when the person can't read the module", () => {
    render(<ModuleSettingsPage module="production" />);
    expect(
      screen.getByText("settings:hub.module.noAccessTitle"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "save w1" })).toBeNull();
  });

  it("leads an admin to Customize when the app is off", () => {
    m.apps = [];
    m.rights = { canReadWorkOrders: true, canManageWebhooks: true };
    render(<ModuleSettingsPage module="production" />);
    expect(
      screen.getByText("settings:hub.module.offTitle"),
    ).toBeInTheDocument();
    screen.getByRole("button", { name: "navigation:customize.open" }).click();
    expect(m.openCustomize).toHaveBeenCalledWith(true);
  });

  it("tells a member to ask an admin when the app is off", () => {
    m.apps = [];
    render(<ModuleSettingsPage module="production" />);
    expect(screen.getByText("apps:modules.askAdmin")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "navigation:customize.open" }),
    ).toBeNull();
  });

  it("knows no page for something that is not a module", () => {
    render(<ModuleSettingsPage module="nothing" />);
    expect(
      screen.getByText("navigation:page.settingsNotFoundTitle"),
    ).toBeInTheDocument();
  });

  it("shows nothing but a skeleton while rights load", () => {
    m.checking = true;
    render(<ModuleSettingsPage module="production" />);
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
