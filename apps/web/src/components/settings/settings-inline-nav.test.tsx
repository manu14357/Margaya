import { cleanup, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  pathname: "/dashboard/settings/account/preferences",
  role: "user" as string,
  projects: [] as Array<{ id: string; name: string; icon: string }> | undefined,
  fetching: false,
  apps: [] as string[],
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...props }: { to: string; children: ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  useLocation: ({
    select,
  }: {
    select: (location: { pathname: string }) => string;
  }) => select({ pathname: m.pathname }),
  useNavigate: () => vi.fn(),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useSession: () => ({ data: { user: { id: "u1", role: m.role } } }),
  },
}));
vi.mock("@/hooks/queries/workspace/use-active-workspace", () => ({
  default: () => ({ data: { id: "w1", name: "Studio" } }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  // Every can…() right is granted.
  useWorkspacePermission: () =>
    new Proxy(
      { isCheckingPermissions: false, isGuest: false },
      {
        get: (target, key: string) =>
          key in target ? target[key as keyof typeof target] : () => true,
      },
    ),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    enabledKeys: m.apps,
    isEnabled: (key: string) => m.apps.includes(key),
    isPending: false,
  }),
}));
vi.mock("@/hooks/queries/config/use-get-config", () => ({
  default: () => ({ data: { instanceName: "Margaya" } }),
}));
vi.mock("@/hooks/queries/ai/use-ai", () => ({
  useAiAvailability: () => ({
    data: { instanceEnabled: false },
    canManage: false,
    canUse: false,
  }),
}));
vi.mock("@/hooks/queries/project/use-get-projects", () => ({
  default: () => ({ data: m.projects, isFetching: m.fetching }),
}));

import { SettingsInlineNav } from "./settings-nav";

afterEach(cleanup);
beforeEach(() => {
  m.pathname = "/dashboard/settings/account/preferences";
  m.role = "user";
  m.projects = [{ id: "p1", name: "Website", icon: "Folder" }];
  m.fetching = false;
  m.apps = [];
});

function pageTabs() {
  return screen.getByRole("navigation", { name: "settings:nav.pageLabel" });
}

describe("settings navigation with the side panel closed", () => {
  it("shows the area's pages as tabs instead of a menu", () => {
    render(<SettingsInlineNav />);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    const links = within(pageTabs()).getAllByRole("link");
    expect(links.length).toBeGreaterThan(2);
    const current = within(pageTabs()).getByRole("link", {
      current: "page",
    });
    expect(current).toHaveAttribute(
      "href",
      "/dashboard/settings/account/preferences",
    );
  });

  it("splits the instance pages into their groups", () => {
    m.role = "admin";
    m.pathname = "/dashboard/settings/instance/integrations";
    render(<SettingsInlineNav />);
    const row = pageTabs();
    expect(within(row).getByRole("link", { current: "page" })).toHaveAttribute(
      "href",
      "/dashboard/settings/instance/integrations",
    );
    // One divider between the Instance and Server groups.
    expect(row.querySelectorAll("span[aria-hidden]")).toHaveLength(1);
  });

  it("groups the workspace pages, with Manufacturing only while an app is on", () => {
    m.pathname = "/dashboard/settings/workspace/general";
    render(<SettingsInlineNav />);
    let hrefs = within(pageTabs())
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));
    expect(hrefs).toContain("/dashboard/settings/workspace/roles");
    expect(hrefs).not.toContain("/dashboard/settings/workspace/sites");
    expect(hrefs).not.toContain("/dashboard/settings/workspace/production");
    cleanup();

    m.apps = ["items", "production"];
    render(<SettingsInlineNav />);
    hrefs = within(pageTabs())
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));
    expect(hrefs).toEqual(
      expect.arrayContaining([
        "/dashboard/settings/workspace/sites",
        "/dashboard/settings/workspace/items",
        "/dashboard/settings/workspace/production",
      ]),
    );
    expect(hrefs).not.toContain("/dashboard/settings/workspace/inventory");
  });

  it("starts the areas with the overview of all settings", () => {
    m.pathname = "/dashboard/settings";
    render(<SettingsInlineNav />);
    const areas = screen.getByRole("navigation", {
      name: "settings:nav.areas",
    });
    const first = within(areas).getAllByRole("link")[0];
    expect(first).toHaveAttribute("href", "/dashboard/settings");
    expect(first).toHaveAttribute("aria-current", "page");
    // The overview has no page tabs of its own.
    expect(
      screen.queryByRole("navigation", { name: "settings:nav.pageLabel" }),
    ).toBeNull();
  });

  it("keeps the project picker for project settings", () => {
    m.pathname = "/dashboard/settings/projects/p1/integrations";
    render(<SettingsInlineNav />);
    expect(
      screen.getByRole("combobox", {
        name: "navigation:projectSettings.projectLabel",
      }),
    ).toBeInTheDocument();
    expect(
      within(pageTabs()).getByRole("link", { current: "page" }),
    ).toHaveAttribute("href", "/dashboard/settings/projects/p1/integrations");
  });

  it("keeps showing the project while the list reloads", () => {
    m.pathname = "/dashboard/settings/projects/p1/general";
    m.projects = [{ id: "p1", name: "Line 2", icon: "Folder" }];
    const { rerender } = render(<SettingsInlineNav />);
    const picker = () =>
      screen.getByRole("combobox", {
        name: "navigation:projectSettings.projectLabel",
      });
    expect(picker()).toHaveTextContent("Line 2");

    m.projects = undefined;
    m.fetching = true;
    rerender(<SettingsInlineNav />);
    expect(picker()).toHaveTextContent("Line 2");
    expect(picker()).not.toHaveTextContent(
      "settings:projectSwitcher.selectProject",
    );

    // Once loaded without it (deleted), the picker stops showing it.
    m.projects = [{ id: "p2", name: "Line 3", icon: "Folder" }];
    m.fetching = false;
    rerender(<SettingsInlineNav />);
    expect(picker()).toHaveTextContent(
      "settings:projectSwitcher.selectProject",
    );
  });
});
