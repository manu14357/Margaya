import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import MobileTabBar from "@/components/common/mobile-tab-bar";
import FavoriteButton from "@/components/favorite/favorite-button";
import { setSharedDeviceMode } from "@/lib/shared-device";

// On a shared device the shell shows task work only: no Home, Inbox, Your
// work or Create, and no favorites (the API refuses them there).

const { destinations, favoriteToggle, noTasks } = vi.hoisted(() => ({
  noTasks: vi.fn(() => false),
  destinations: vi.fn(() => ["projects"]),
  favoriteToggle: vi.fn(() => ({
    isFavorite: false,
    label: "favorite",
    toggle: vi.fn(),
  })),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/common/shell-context", () => ({
  useShell: () => ({ destination: "projects", selectDestination: vi.fn() }),
}));
vi.mock("@/components/common/shell-menus", () => ({
  CreateMenu: ({ trigger }: { trigger: React.ReactNode }) => trigger,
}));
vi.mock("@/components/common/use-shell-badges", () => ({
  useInboxBadge: () => ({ count: 0, label: "" }),
}));
vi.mock("@/components/app-rail", () => ({
  RailBadge: () => null,
  useRailDestinations: destinations,
}));
vi.mock("@/components/ui/sidebar", () => ({
  useSidebar: () => ({ openMobile: false, setOpenMobile: vi.fn() }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({ cannotReadTasks: noTasks }),
}));
vi.mock("@/hooks/use-favorite-toggle", () => ({
  useFavoriteToggle: favoriteToggle,
}));

afterEach(() => {
  cleanup();
  setSharedDeviceMode(false);
  favoriteToggle.mockClear();
});

function tabNames() {
  const buttons = Array.from(
    screen.getByRole("navigation").querySelectorAll("button"),
  );
  return buttons.map(
    (button) => button.getAttribute("aria-label") ?? button.textContent,
  );
}

describe("shared device mode", () => {
  it("keeps the full tab bar for a normal session", () => {
    render(<MobileTabBar />);
    expect(tabNames()).toEqual([
      "navigation:shell.home",
      "navigation:shell.myWork",
      "navigation:shell.create",
      "navigation:shell.inbox",
      "navigation:shell.menu",
    ]);
  });

  it("leaves Your work out for a role without task Read", () => {
    noTasks.mockReturnValueOnce(true);
    render(<MobileTabBar />);
    expect(tabNames()).toEqual([
      "navigation:shell.home",
      "navigation:shell.create",
      "navigation:shell.inbox",
      "navigation:shell.menu",
    ]);
  });

  it("shows only Projects and the menu on a device", () => {
    setSharedDeviceMode(true);
    render(<MobileTabBar />);
    expect(tabNames()).toEqual([
      "navigation:shell.projects",
      "navigation:shell.menu",
    ]);
  });

  it("adds Maintenance on a device when the rail offers it", () => {
    destinations.mockReturnValueOnce(["projects", "maintenance"]);
    setSharedDeviceMode(true);
    render(<MobileTabBar />);
    expect(tabNames()).toEqual([
      "navigation:shell.projects",
      "navigation:shell.maintenance",
      "navigation:shell.menu",
    ]);
  });

  it("adds Inventory on a device when the rail offers it", () => {
    destinations.mockReturnValueOnce(["projects", "maintenance", "inventory"]);
    setSharedDeviceMode(true);
    render(<MobileTabBar />);
    expect(tabNames()).toEqual([
      "navigation:shell.projects",
      "navigation:shell.maintenance",
      "apps:inventory.name",
      "navigation:shell.menu",
    ]);
  });

  it("hides favorites on a device without asking the API", () => {
    const props = {
      workspaceId: "w1",
      entityType: "project",
      entityId: "p1",
    } as const;
    const { container, unmount } = render(<FavoriteButton {...props} />);
    expect(container).not.toBeEmptyDOMElement();
    expect(favoriteToggle).toHaveBeenCalled();
    unmount();

    favoriteToggle.mockClear();
    setSharedDeviceMode(true);
    const onDevice = render(<FavoriteButton {...props} />);
    expect(onDevice.container).toBeEmptyDOMElement();
    expect(favoriteToggle).not.toHaveBeenCalled();
  });
});
