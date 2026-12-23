import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { TFunction } from "i18next";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSettingsCatalog } from "./settings-catalog";

const m = vi.hoisted(() => ({ navigate: vi.fn(), manage: true }));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => (
    <a href={to}>{children}</a>
  ),
  useNavigate: () => m.navigate,
  useLocation: () => "/dashboard/settings",
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canManageWebhooks: () => m.manage,
    isCheckingPermissions: false,
  }),
}));
vi.mock("@/components/common/customize-sidebar-dialog", () => ({
  useCustomizeSidebarDialog: () => vi.fn(),
}));
vi.mock("./use-settings-catalog", () => ({
  useSettingsCatalog: () => ({
    isLoading: false,
    groups: buildSettingsCatalog(
      {
        workspaceId: "w1",
        isGuest: false,
        isInstanceAdmin: false,
        canManageSettings: true,
        canDeleteWorkspace: true,
        canReadAuditLog: true,
        hasProjects: true,
        billingEnabled: false,
        aiManage: false,
        aiUse: false,
        enabledApps: ["inventory"],
        modules: { inventory: { read: true, edit: false } },
      },
      ((key: string) =>
        key === "settings:hub.keywords.inventory"
          ? "tolerance"
          : key) as unknown as TFunction,
    ),
  }),
}));

import { SettingsOverview } from "./settings-overview";

afterEach(() => {
  cleanup();
  m.navigate.mockClear();
});

describe("the settings overview", () => {
  it("shows one card per group with its pages", () => {
    render(<SettingsOverview />);
    const headings = screen
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent);
    expect(headings).toEqual([
      "settings:hub.groups.workspace",
      "settings:hub.groups.work",
      "settings:hub.groups.manufacturing",
      "settings:hub.groups.security",
      "settings:hub.groups.integrations",
      "settings:hub.groups.account",
    ]);
    const card = screen
      .getByText("settings:hub.groups.manufacturing")
      .closest("section") as HTMLElement;
    expect(
      within(card).getByRole("link", { name: /apps:inventory.name/ }),
    ).toHaveAttribute("href", "/dashboard/settings/workspace/inventory");
    // An admin can turn apps on from the card.
    expect(
      within(card).getByRole("button", {
        name: "settings:hub.overview.manageApps",
      }),
    ).toBeInTheDocument();
  });

  it("searches every page and opens the first with Enter", () => {
    render(<SettingsOverview />);
    const box = screen.getByRole("searchbox", {
      name: "settings:hub.search.label",
    });
    fireEvent.change(box, { target: { value: "tolerance" } });
    const found = screen.getByRole("region", {
      name: "settings:hub.search.results",
    });
    expect(within(found).getAllByRole("link")).toHaveLength(1);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(m.navigate).toHaveBeenCalledWith({
      to: "/dashboard/settings/workspace/inventory",
    });
    fireEvent.change(box, { target: { value: "nothing like this" } });
    expect(screen.getByText("settings:hub.search.empty")).toBeInTheDocument();
    fireEvent.keyDown(box, { key: "Escape" });
    expect(box).toHaveValue("");
  });
});
