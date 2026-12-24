import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSharedDeviceMode } from "@/lib/shared-device";
import { useRailDestinations } from "./app-rail";

const m = vi.hoisted(() => ({
  projects: [] as Array<{ id: string; whiteboardsEnabled?: boolean }>,
  workspaceIds: [] as string[],
  can: { analytics: true, whiteboards: true },
  cannot: { projects: false, tasks: false },
  checking: false,
  guest: false,
  layout: null as Record<string, unknown> | null,
  modules: new Set<string>(),
}));

// The rail's menus and switcher pull in the whole shell; the hook needs none.
vi.mock("@/components/common/shell-menus", () => ({}));
vi.mock("@/components/workspace-switcher", () => ({}));
vi.mock("@/components/common/use-shell-badges", () => ({}));
vi.mock("@/components/desktop/desktop-title-bar", () => ({}));

vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canReadAnalytics: () => m.can.analytics,
    canReadWhiteboards: () => m.can.whiteboards,
    cannotReadProjects: () => m.cannot.projects,
    cannotReadTasks: () => m.cannot.tasks,
    isCheckingPermissions: m.checking,
    isGuest: m.guest,
  }),
}));
vi.mock("@/hooks/use-navigable-modules", () => ({
  useNavigableModules: () => m.modules,
}));
vi.mock("@/hooks/queries/workspace/use-active-workspace", () => ({
  default: () => ({ data: { id: "w1" } }),
}));
vi.mock("@/hooks/queries/project/use-get-projects", () => ({
  default: ({ workspaceId }: { workspaceId: string }) => {
    m.workspaceIds.push(workspaceId);
    return { data: m.projects };
  },
}));
vi.mock("@/store/user-preferences", () => ({
  useUserPreferencesStore: (
    select: (state: { sidebarLayout: unknown }) => unknown,
  ) => select({ sidebarLayout: m.layout }),
}));

const rail = () => renderHook(() => useRailDestinations()).result.current;

beforeEach(() => {
  m.projects = [{ id: "p1", whiteboardsEnabled: true }];
  m.workspaceIds = [];
  m.can = { analytics: true, whiteboards: true };
  m.cannot = { projects: false, tasks: false };
  m.checking = false;
  m.guest = false;
  m.layout = null;
  m.modules = new Set();
});

afterEach(() => {
  cleanup();
  setSharedDeviceMode(false);
});

describe("useRailDestinations", () => {
  it("leaves out Your work and Projects for a role that can't read them", () => {
    m.cannot = { projects: false, tasks: true };
    expect(rail()).not.toContain("my-work");
    expect(rail()).toContain("projects");
    m.cannot = { projects: true, tasks: true };
    expect(rail()).not.toContain("projects");
  });

  it("places Whiteboards right after Pages", () => {
    expect(rail()).toEqual([
      "home",
      "inbox",
      "my-work",
      "projects",
      "pages",
      "whiteboards",
      "analytics",
    ]);
    expect(m.workspaceIds).toContain("w1");
  });

  it("hides Whiteboards until a project has them on", () => {
    m.projects = [{ id: "p1", whiteboardsEnabled: false }];
    expect(rail()).not.toContain("whiteboards");
    m.projects = [];
    expect(rail()).not.toContain("whiteboards");
  });

  it("hides Whiteboards without whiteboard:read or while checking", () => {
    m.can.whiteboards = false;
    expect(rail()).not.toContain("whiteboards");
    m.can.whiteboards = true;
    m.checking = true;
    expect(rail()).not.toContain("whiteboards");
    expect(rail()).not.toContain("analytics");
  });

  it("keeps guests to their own destinations", () => {
    m.guest = true;
    expect(rail()).toEqual(["inbox", "my-work", "projects"]);
  });

  it("respects a user who hid Whiteboards", () => {
    m.layout = { railHidden: ["whiteboards"] };
    expect(rail()).not.toContain("whiteboards");
    expect(rail()).toContain("pages");
  });

  it("shows a module only while it is on and readable, in the saved order", () => {
    expect(rail()).not.toContain("quality");
    m.modules = new Set(["quality", "costing"]);
    // Costing sits with the work tools; the plant groups follow them.
    expect(rail().slice(-2)).toEqual(["costing", "quality"]);
    m.layout = {
      railOrder: ["costing", "home"],
      railHidden: ["quality"],
    };
    const shown = rail();
    expect(shown[0]).toBe("costing");
    expect(shown).not.toContain("quality");
    expect(shown).not.toContain("maintenance");
  });

  it("keeps modules off a guest's rail", () => {
    m.guest = true;
    m.modules = new Set(["quality"]);
    expect(rail()).toEqual(["inbox", "my-work", "projects"]);
  });

  it("shows only Projects on a shared device", () => {
    setSharedDeviceMode(true);
    expect(rail()).toEqual(["projects"]);
  });

  it("adds Maintenance on a shared device, and no other module", () => {
    setSharedDeviceMode(true);
    m.modules = new Set(["quality", "costing", "maintenance"]);
    expect(rail()).toEqual(["projects", "maintenance"]);
  });

  it("adds the shop floor of Production on a shared device", () => {
    setSharedDeviceMode(true);
    m.modules = new Set(["purchasing", "production"]);
    expect(rail()).toEqual(["projects", "production"]);
  });
});
