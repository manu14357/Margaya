import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_USER_PREFERENCES,
  useUserPreferencesStore,
} from "@/store/user-preferences";
import {
  CustomizeSidebarDialog,
  useCustomizeSidebarDialog,
} from "./customize-sidebar-dialog";

const m = vi.hoisted(() => ({
  analytics: true,
  whiteboards: true,
  guest: false,
  modules: new Set<string>(),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canReadAnalytics: () => m.analytics,
    canReadWhiteboards: () => m.whiteboards,
    cannotReadProjects: () => false,
    cannotReadTasks: () => false,
    isCheckingPermissions: false,
    isGuest: m.guest,
  }),
}));
vi.mock("@/hooks/queries/workspace/use-active-workspace", () => ({
  default: () => ({ data: { id: "ws-1" } }),
}));
vi.mock("@/hooks/use-navigable-modules", () => ({
  useNavigableModules: () => m.modules,
}));
vi.mock("@/lib/shared-device", () => ({ useSharedDeviceMode: () => false }));
vi.mock("@/components/workspace-apps/customize-modules-section", () => ({
  CustomizeModulesSection: () => null,
}));

const listed = () =>
  screen
    .getAllByRole("listitem")
    .map((row) => row.textContent ?? "")
    .filter(Boolean);

afterEach(cleanup);
beforeEach(() => {
  m.analytics = true;
  m.whiteboards = true;
  m.guest = false;
  m.modules = new Set(["quality"]);
  useUserPreferencesStore.setState({ ...DEFAULT_USER_PREFERENCES });
  useCustomizeSidebarDialog.setState({ open: true });
});

describe("CustomizeSidebarDialog", () => {
  it("offers Analytics and Whiteboards to people who can read them", () => {
    render(<CustomizeSidebarDialog />);
    const rows = listed();
    expect(rows).toContain("navigation:shell.analytics");
    expect(rows).toContain("navigation:shell.whiteboards");
    expect(rows).toContain("apps:quality.name");
  });

  it("leaves out what the rail never shows me: Analytics, Whiteboards, modules I can't open", () => {
    m.analytics = false;
    m.whiteboards = false;
    m.modules = new Set();
    render(<CustomizeSidebarDialog />);
    const rows = listed();
    expect(rows).not.toContain("navigation:shell.analytics");
    expect(rows).not.toContain("navigation:shell.whiteboards");
    expect(rows).not.toContain("apps:quality.name");
    expect(rows).toContain("navigation:shell.home");
    expect(rows).toContain("navigation:shell.myWork");
  });

  it("offers a guest only the guest destinations", () => {
    m.guest = true;
    render(<CustomizeSidebarDialog />);
    const rows = listed();
    expect(rows).toContain("navigation:shell.inbox");
    expect(rows).toContain("navigation:shell.projects");
    expect(rows).not.toContain("navigation:shell.pages");
    expect(rows).not.toContain("navigation:shell.analytics");
    expect(rows).not.toContain("apps:quality.name");
  });
});
