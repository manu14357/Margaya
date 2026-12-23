import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OverShipmentRow } from "./over-shipment-row";

const m = vi.hoisted(() => ({
  apps: { inventory: true } as Record<string, boolean>,
  settings: {
    data: { overShipmentTolerancePct: "0" },
    isError: false,
  } as { data?: { overShipmentTolerancePct: string }; isError: boolean },
  asked: [] as string[],
  mutate: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ isEnabled: (key: string) => !!m.apps[key] }),
}));
vi.mock("@/hooks/queries/inventory/use-documents", () => ({
  useInventorySettings: (workspaceId: string) => {
    m.asked.push(workspaceId);
    return m.settings;
  },
}));
vi.mock("@/hooks/mutations/inventory/use-document-mutations", () => ({
  useInventorySettingsActions: () => ({
    update: { mutate: m.mutate, isPending: false },
  }),
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/version-display", () => ({ APP_VERSION: "1.0.0" }));

beforeEach(() => {
  m.apps = { inventory: true };
  m.settings = { data: { overShipmentTolerancePct: "0" }, isError: false };
  m.asked = [];
  m.mutate.mockReset();
});
afterEach(cleanup);

describe("the over-shipment tolerance in Sales settings", () => {
  it("shows and saves the one Inventory value", () => {
    render(<OverShipmentRow workspaceId="ws" />);
    expect(screen.getByText("sales:settings.orders.overShipment")).toBeTruthy();
    const input = screen.getByRole("textbox") as HTMLInputElement;
    expect(input.value).toBe("0");
    fireEvent.change(input, { target: { value: "2,5" } });
    fireEvent.blur(input);
    expect(m.mutate).toHaveBeenCalledWith(
      { overShipmentTolerancePct: "2.5" },
      expect.anything(),
    );
  });

  it("refuses more than 100 percent", () => {
    render(<OverShipmentRow workspaceId="ws" />);
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "150" } });
    fireEvent.blur(input);
    expect(m.mutate).not.toHaveBeenCalled();
  });

  it("stays away while Inventory is off, and asks nothing", () => {
    m.apps = { inventory: false };
    const { container } = render(<OverShipmentRow workspaceId="ws" />);
    expect(container.textContent).toBe("");
    expect(m.asked.every((id) => id === "")).toBe(true);
  });
});
