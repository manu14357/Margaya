import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountCodesSection } from "./account-codes-section";

const m = vi.hoisted(() => ({ mutate: vi.fn() }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/mutations/costing/use-costing-mutations", () => ({
  useUpdateCostingSettings: () => ({ mutate: m.mutate, isPending: false }),
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

beforeEach(() => m.mutate.mockReset());
afterEach(cleanup);

const show = (canManage = true) =>
  render(
    <AccountCodesSection
      workspaceId="ws"
      canManage={canManage}
      codes={{ labour: "5100", material: "5000" }}
    />,
  );

describe("AccountCodesSection", () => {
  it("shows each kind's code and saves only after a change", () => {
    show();
    const labour = screen.getByLabelText(
      "costing:accountCodes.kinds.labour",
    ) as HTMLInputElement;
    expect(labour.value).toBe("5100");
    expect(
      screen.queryByRole("button", { name: "costing:settings.save" }),
    ).toBeNull();

    fireEvent.change(labour, { target: { value: "5110" } });
    fireEvent.change(
      screen.getByLabelText("costing:accountCodes.kinds.material"),
      {
        target: { value: "" },
      },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "costing:settings.save" }),
    );
    expect(m.mutate).toHaveBeenCalledWith(
      {
        accountCodes: {
          labour: "5110",
          machine: null,
          overhead: null,
          expense: null,
          material: null,
        },
      },
      expect.anything(),
    );
  });

  it("is read-only without the right to manage settings", () => {
    show(false);
    expect(
      (
        screen.getByLabelText(
          "costing:accountCodes.kinds.labour",
        ) as HTMLInputElement
      ).disabled,
    ).toBe(true);
  });
});
