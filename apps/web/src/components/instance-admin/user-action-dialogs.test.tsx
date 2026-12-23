import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InstanceUser } from "@/types/instance-admin";
import { BanUserDialog } from "./user-action-dialogs";

const m = vi.hoisted(() => ({
  detail: {} as {
    isLoading: boolean;
    data?: { workspaces: { name: string; onlyOwner: boolean }[] };
  },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { workspaces?: string }) =>
      values?.workspaces ? `${key}:${values.workspaces}` : key,
    i18n: { resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/queries/instance-admin/use-instance-admin", () => ({
  useInstanceUser: () => m.detail,
}));

const KEY = "accountSecurity:platform.users";

function open() {
  render(
    <BanUserDialog
      user={{ id: "u1", name: "Dana" } as InstanceUser}
      onClose={vi.fn()}
      onConfirm={vi.fn()}
    />,
  );
  return screen.getByRole<HTMLButtonElement>("button", { name: `${KEY}.ban` });
}

afterEach(cleanup);

describe("banning someone", () => {
  it("names the workspaces that would be left without an owner", () => {
    m.detail = {
      isLoading: false,
      data: {
        workspaces: [
          { name: "Plant", onlyOwner: true },
          { name: "Shared", onlyOwner: false },
          { name: "Yard", onlyOwner: true },
        ],
      },
    };
    expect(open().disabled).toBe(false);
    expect(
      screen.getByText(`${KEY}.banOnlyOwnerTitle:Plant and Yard`),
    ).toBeTruthy();
  });

  it("waits for the answer, and warns of nothing when there is no reason to", () => {
    m.detail = { isLoading: true };
    expect(open().disabled).toBe(true);
    cleanup();
    m.detail = {
      isLoading: false,
      data: { workspaces: [{ name: "Shared", onlyOwner: false }] },
    };
    expect(open().disabled).toBe(false);
    expect(screen.queryByText(/banOnlyOwnerTitle/)).toBeNull();
  });
});
