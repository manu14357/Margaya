import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import WorkspaceMemberEmailsSetting from "./workspace-member-emails-setting";

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  settings: { memberEmailVisibility: "everyone" } as
    | { memberEmailVisibility: "everyone" | "admins" }
    | undefined,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/hooks/queries/workspace/use-workspace-settings", () => ({
  default: () => ({ data: mocks.settings }),
}));
vi.mock("@/hooks/mutations/workspace/use-update-workspace-settings", () => ({
  default: () => ({ mutate: mocks.mutate, isPending: false }),
}));

const show = (canEdit = true) =>
  render(<WorkspaceMemberEmailsSetting workspaceId="w1" canEdit={canEdit} />);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.settings = { memberEmailVisibility: "everyone" };
});

describe("WorkspaceMemberEmailsSetting", () => {
  it("shows emails to everyone by default and limits them to admins when switched on", () => {
    show();
    const toggle = screen.getByRole("switch", {
      name: "settings:workspaceMemberEmails.label",
    });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(mocks.mutate).toHaveBeenCalledWith(
      { workspaceId: "w1", memberEmailVisibility: "admins" },
      expect.anything(),
    );
  });

  it("switches back to everyone", () => {
    mocks.settings = { memberEmailVisibility: "admins" };
    show();
    const toggle = screen.getByRole("switch", {
      name: "settings:workspaceMemberEmails.label",
    });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(mocks.mutate).toHaveBeenCalledWith(
      { workspaceId: "w1", memberEmailVisibility: "everyone" },
      expect.anything(),
    );
  });

  it("can't be changed without the settings permission or before it loads", () => {
    show(false);
    expect(
      screen
        .getByRole("switch", { name: "settings:workspaceMemberEmails.label" })
        .hasAttribute("disabled"),
    ).toBe(true);
    cleanup();
    mocks.settings = undefined;
    show();
    expect(
      screen
        .getByRole("switch", { name: "settings:workspaceMemberEmails.label" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });
});
