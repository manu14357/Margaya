import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ItemCost } from "@/fetchers/item/item-cost";
import { ItemCostSection } from "./item-cost-section";

const m = vi.hoisted(() => ({
  read: true,
  edit: true,
  data: undefined as unknown,
  save: vi.fn(),
  clear: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canReadCosts: () => m.read,
    canRunItemCostRollups: () => m.edit,
  }),
}));
vi.mock("@/hooks/queries/item/use-item-cost", () => ({
  useItemCost: () => ({ isPending: false, isError: false, data: m.data }),
  useSetItemCost: () => ({ mutate: m.save, isPending: false }),
  useClearItemCost: () => ({ mutate: m.clear, isPending: false }),
}));

const saved: ItemCost = {
  currency: "USD",
  unitCode: "EA",
  cost: {
    unitCost: "1.250000",
    currency: "USD",
    locked: true,
    source: "manual",
    order: null,
    workOrder: null,
    updatedByName: "Asha",
    updatedAt: "2026-12-10T08:00:00.000Z",
  },
};

const section = () =>
  render(<ItemCostSection workspaceId="ws" itemId="item" />);
const amount = () => screen.getByLabelText("itemCost:unitCost");

beforeEach(() => {
  Object.assign(m, { read: true, edit: true, data: { ...saved, cost: null } });
  m.save.mockReset();
  m.clear.mockReset();
});
afterEach(cleanup);

describe("ItemCostSection", () => {
  it("shows nothing to someone who can't read costs", () => {
    m.read = false;
    m.data = saved;
    expect(section().container.textContent).toBe("");
  });

  it("offers no change to someone who can only read costs", () => {
    m.edit = false;
    m.data = saved;
    section();
    expect(screen.getByText("itemCost:locked")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("saves the typed cost exactly, with the lock", () => {
    section();
    fireEvent.click(screen.getByRole("button", { name: "itemCost:set" }));
    fireEvent.change(amount(), { target: { value: "0.123456" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "itemCost:save" }));
    expect(m.save).toHaveBeenCalledWith(
      { unitCost: "0.123456", locked: true },
      expect.anything(),
    );
  });

  it("says so when the cost isn't a number, and sends nothing", () => {
    section();
    fireEvent.click(screen.getByRole("button", { name: "itemCost:set" }));
    fireEvent.change(amount(), { target: { value: "-2" } });
    fireEvent.click(screen.getByRole("button", { name: "itemCost:save" }));
    expect(screen.getByRole("alert").textContent).toBe("itemCost:invalid");
    expect(m.save).not.toHaveBeenCalled();
  });

  it("fills in the saved cost and can clear it", () => {
    m.data = saved;
    section();
    fireEvent.click(screen.getByRole("button", { name: "itemCost:edit" }));
    expect((amount() as HTMLInputElement).value).toBe("1.25");
    fireEvent.click(screen.getByRole("button", { name: "itemCost:clear" }));
    expect(m.clear).toHaveBeenCalledTimes(1);
  });
});
