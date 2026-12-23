import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrderCost } from "@/fetchers/production/costs";
import { OrderCostSection } from "./order-cost-section";

const m = vi.hoisted(() => ({
  read: true,
  update: true,
  data: undefined as unknown,
  asked: vi.fn(),
  add: vi.fn(),
  remove: vi.fn(),
  price: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${Object.values(values).join(" ")}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canReadCosts: () => m.read,
    canUpdateWorkOrders: () => m.update,
  }),
}));
vi.mock("@/hooks/queries/production/use-costs", () => ({
  useOrderCost: () => {
    m.asked();
    return { isPending: false, isError: false, data: m.data };
  },
  useCostMutations: () => ({
    add: { mutate: m.add, isPending: false },
    remove: { mutate: m.remove, isPending: false },
    price: { mutate: m.price, isPending: false },
  }),
}));

const cost = (values: Partial<OrderCost> = {}): OrderCost => ({
  currency: "USD",
  timePricing: "on",
  ratesCurrency: null,
  totals: {
    labour: "60",
    machine: "0",
    overhead: "12",
    material: "100",
    other: "40.5",
    outside: "0",
    charged: "212.5",
    received: "85",
    variance: "0",
    writtenOff: "0",
    inProgress: "127.5",
  },
  unitCost: "21.25",
  estimate: {
    quantity: "10",
    labour: "75",
    machine: "0",
    overhead: "12",
    material: "90",
    total: "177",
    incomplete: false,
    createdAt: "2026-12-01T08:00:00.000Z",
  },
  operations: [
    {
      id: "cut",
      name: "Cut",
      status: "done",
      plannedMinutes: "25",
      plannedAmount: "87",
      labourSeconds: 3600,
      machineSeconds: 0,
      unpricedSeconds: 0,
      amount: "72",
    },
  ],
  materials: [
    {
      itemId: "steel",
      number: "ST",
      revision: "A",
      name: "Steel",
      unit: "KG",
      plannedQuantity: "18",
      plannedAmount: "90",
      quantity: "20",
      unpricedQuantity: "0",
      amount: "100",
    },
  ],
  manual: [
    {
      id: "m1",
      entryDate: "2026-12-02",
      amount: "40.5",
      note: "Plating",
      createdByName: "Asha",
      createdAt: "2026-12-02T08:00:00.000Z",
    },
  ],
  unpriced: { seconds: 0, items: [] },
  ...values,
});

const show = (status = "in_progress") =>
  render(<OrderCostSection workspaceId="ws" order={{ id: "order", status }} />);
const button = (name: string | RegExp) =>
  screen.queryByRole("button", { name });

beforeEach(() => {
  Object.assign(m, { read: true, update: true, data: cost() });
  for (const spy of [m.asked, m.add, m.remove, m.price]) spy.mockReset();
});
afterEach(cleanup);

describe("OrderCostSection", () => {
  it("neither shows nor asks for costs without cost:read", () => {
    m.read = false;
    const { container } = show();
    expect(container.textContent).toBe("");
    expect(m.asked).not.toHaveBeenCalled();
  });

  it("shows outside work once a supplier's receipt charged it", () => {
    m.data = cost({ totals: { ...cost().totals, outside: "33" } });
    show();
    expect(
      screen.getByRole("row", { name: /kinds\.outside/ }).textContent,
    ).toContain("$33.00");
  });

  it("sets the estimate beside what happened", () => {
    show();
    const row = (name: RegExp) =>
      screen.getByRole("row", { name }).textContent ?? "";
    expect(row(/kinds\.labour/)).toContain("$75.00$60.00−$15.00");
    expect(row(/kinds\.material/)).toContain("$90.00$100.00+$10.00");
    expect(row(/kinds\.other/)).toContain("$40.50");
    // No supplier sent work back: no outside row.
    expect(screen.queryByRole("row", { name: /kinds\.outside/ })).toBeNull();
    expect(row(/costs:total|costs\.total/)).toContain("$177.00$212.50+$35.50");
    expect(screen.getByText("$127.50")).toBeTruthy();
    // Nothing varied or was written off: those figures stay away.
    expect(screen.queryByText("production:costs.variance")).toBeNull();
    expect(screen.getByText("production:costs.projectNote")).toBeTruthy();
  });

  it("says why time has no cost, and adds what is missing", () => {
    m.data = cost({
      timePricing: "other_currency",
      ratesCurrency: "EUR",
      unpriced: {
        seconds: 5400,
        items: [{ id: "steel", number: "ST", revision: "A", name: "Steel" }],
      },
    });
    show();
    expect(
      screen.getByText("production:costs.otherCurrency EUR USD"),
    ).toBeTruthy();
    expect(screen.getByText(/unpricedItems 1 ST A/)).toBeTruthy();
    fireEvent.click(button("production:costs.price") as HTMLElement);
    expect(m.price).toHaveBeenCalledOnce();
  });

  it("never shows a zero for what was used but has no cost", () => {
    const base = cost();
    const [steel] = base.materials;
    if (!steel) throw new Error("No material");
    m.data = cost({
      totals: { ...base.totals, material: "0" },
      materials: [
        { ...steel, unpricedQuantity: "20", amount: "0" },
        {
          ...steel,
          itemId: "bolt",
          name: "Bolt",
          quantity: "8",
          unpricedQuantity: "3",
          amount: "25",
        },
        { ...steel, itemId: "seal", name: "Seal", quantity: "0", amount: "0" },
      ],
      unpriced: {
        seconds: 0,
        items: [{ id: "steel", number: "ST", revision: "A", name: "Steel" }],
      },
    });
    show();
    const line = (name: string) =>
      screen.getByText(name).closest("li")?.textContent ?? "";
    expect(line("Steel")).toMatch(/costs\.used 20/);
    expect(line("Steel")).toContain("production:costs.noCost");
    expect(line("Steel")).not.toContain("$0.00");
    // Partly priced: the amount, and how much of it is left out.
    expect(line("Bolt")).toMatch(/costs\.used 8.*costs\.partUnpriced 3/);
    expect(line("Bolt")).toContain("$25.00");
    expect(line("Seal")).toContain("$0.00");
    const row = (name: RegExp) =>
      screen.getByRole("row", { name }).textContent ?? "";
    expect(row(/kinds\.material/)).toContain("$90.00production:costs.noCost");
    expect(row(/costs\.totalSoFar/)).toContain("$212.50");
    expect(screen.getByText(/unpricedItems 1 ST A/)).toBeTruthy();
  });

  it("offers no button where pressing it would change nothing", () => {
    m.data = cost({
      timePricing: "costing_off",
      unpriced: { seconds: 60, items: [] },
    });
    show();
    expect(screen.getByText("production:costs.costingOff")).toBeTruthy();
    expect(button("production:costs.price")).toBeNull();
  });

  it("adds a cost by hand, a credit too, and refuses a wrong amount", () => {
    show();
    fireEvent.click(button("production:costs.add") as HTMLElement);
    const amount = screen.getByLabelText("production:costs.amount");
    fireEvent.change(screen.getByLabelText("production:costs.note"), {
      target: { value: " Scrap sold " },
    });
    const form = amount.closest("form") as HTMLFormElement;
    for (const wrong of ["0", "1.23456", "ten"]) {
      fireEvent.change(amount, { target: { value: wrong } });
      fireEvent.submit(form);
      expect(screen.getByRole("alert").textContent).toBe(
        "production:costs.amountError",
      );
    }
    expect(m.add).not.toHaveBeenCalled();
    fireEvent.change(amount, { target: { value: "-2,5" } });
    fireEvent.submit(form);
    expect(m.add.mock.calls[0]?.[0]).toMatchObject({
      amount: "-2.5",
      note: "Scrap sold",
      idempotencyKey: expect.any(String),
    });
  });

  it("takes a cost back only after asking, and never once settled", () => {
    show();
    fireEvent.click(button("production:costs.remove Plating") as HTMLElement);
    expect(m.remove).not.toHaveBeenCalled();
    fireEvent.click(button("production:costs.removeConfirm") as HTMLElement);
    expect(m.remove.mock.calls[0]?.[0]).toBe("m1");
    cleanup();
    show("closed");
    expect(button("production:costs.add")).toBeNull();
    expect(button("production:costs.remove Plating")).toBeNull();
  });
});
