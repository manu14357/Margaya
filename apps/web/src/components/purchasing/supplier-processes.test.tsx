import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SupplierProcessesSection } from "./supplier-processes-section";

const m = vi.hoisted(() => ({ save: vi.fn(), remove: vi.fn(), prices: true }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canUpdatePurchaseOrders: () => m.prices,
    canReadCosts: () => false,
  }),
}));
vi.mock("@/hooks/queries/item-method/use-item-methods", () => ({
  useItemMethodOptions: () => ({ data: { processes: [] } }),
}));
vi.mock("@/hooks/queries/production/use-extras", () => ({
  useSupplierProcesses: () => ({
    data: {
      processes: [
        {
          id: "sp1",
          processId: "p1",
          processName: "Plating",
          unitPrice: "2.500000",
          minimumPrice: "40.000000",
          currency: "USD",
          leadDays: 5,
        },
      ],
    },
  }),
}));
vi.mock("@/hooks/mutations/production/use-extras-mutations", () => ({
  useSetSupplierProcess: () => ({ mutate: m.save, isPending: false }),
  useRemoveSupplierProcess: () => ({ mutate: m.remove, isPending: false }),
}));

const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
const field = (name: string) =>
  screen.getByLabelText(
    `purchasing:supplierProcesses.${name}`,
  ) as HTMLInputElement;
const type = (name: string, value: string) =>
  fireEvent.change(field(name), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  m.prices = true;
  render(<SupplierProcessesSection workspaceId="w1" supplierId="s1" canEdit />);
});
afterEach(cleanup);

describe("a supplier's outside process", () => {
  it("saves emptied prices and days as none", () => {
    press(/supplierProcesses.edit /);
    expect(field("unitPrice").value).toBe("2.5");
    for (const name of ["unitPrice", "minimumPrice", "leadDays"])
      type(name, "");
    press("purchasing:supplierProcesses.save");
    expect(m.save.mock.calls[0]?.[0]).toEqual({
      processId: "p1",
      unitPrice: "0",
      minimumPrice: "0",
      leadDays: 0,
    });
  });

  it("takes a decimal comma", () => {
    press(/supplierProcesses.edit /);
    type("unitPrice", "3,75");
    press("purchasing:supplierProcesses.save");
    expect(m.save.mock.calls[0]?.[0]).toMatchObject({
      unitPrice: "3.75",
      minimumPrice: "40",
      leadDays: 5,
    });
  });

  it("asks before removing", () => {
    press(/supplierProcesses.remove /);
    expect(m.remove).not.toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "purchasing:supplierProcesses.removeAction",
      }),
    );
    expect(m.remove.mock.calls[0]?.[0]).toBe("p1");
  });
});

it("sends no price for someone who may not see prices", () => {
  cleanup();
  m.prices = false;
  render(<SupplierProcessesSection workspaceId="w1" supplierId="s1" canEdit />);
  press(/supplierProcesses.edit /);
  type("leadDays", "7");
  press("purchasing:supplierProcesses.save");
  expect(m.save.mock.calls[0]?.[0]).toEqual({ processId: "p1", leadDays: 7 });
});
