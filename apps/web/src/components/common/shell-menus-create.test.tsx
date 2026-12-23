import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CreateMenu } from "./shell-menus";

const state = vi.hoisted(() => ({ canCreateTasks: true }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/components/version-display", () => ({
  APP_VERSION: "1.0.0",
  CHANGELOG_URL: "https://example.com/changelog",
}));
vi.mock("@/hooks/queries/config/use-get-config", () => ({
  default: () => ({ data: { disableWorkspaceCreation: true } }),
}));
vi.mock("@/hooks/queries/workspace/use-active-workspace", () => ({
  default: () => ({ data: { id: "w1" } }),
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { role: "user" } } }) },
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canCreateProjects: () => false,
    canCreateTasks: () => state.canCreateTasks,
  }),
}));

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  state.canCreateTasks = true;
});

async function openCreate() {
  render(<CreateMenu trigger={<button type="button">create</button>} />);
  fireEvent.click(screen.getByRole("button", { name: "create" }));
  return screen.findByRole("menuitem", {
    name: "navigation:commandPalette.newSticky",
  });
}

describe("CreateMenu", () => {
  it("offers a new task to people who can create tasks", async () => {
    await openCreate();
    expect(
      screen.getByRole("menuitem", { name: /navigation:shell\.newTask/ }),
    ).toBeInTheDocument();
  });

  it("leaves the task out for a viewer, whose task dialog would open to nothing", async () => {
    state.canCreateTasks = false;
    await openCreate();
    expect(
      screen.queryByRole("menuitem", { name: /navigation:shell\.newTask/ }),
    ).toBeNull();
  });
});
