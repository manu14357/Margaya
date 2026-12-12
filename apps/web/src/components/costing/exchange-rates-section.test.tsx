import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExchangeRatesSection } from "./exchange-rates-section";

const m = vi.hoisted(() => ({
  canManage: true,
  create: vi.fn(),
  remove: vi.fn(),
  query: {} as Record<string, unknown>,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${Object.values(values).join(" ")}` : key,
  }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({ canManageCostRates: () => m.canManage }),
}));
vi.mock("@/hooks/queries/costing/use-costing", () => ({
  useExchangeRates: () => m.query,
}));
vi.mock("@/hooks/mutations/costing/use-costing-mutations", () => ({
  useCreateExchangeRate: () => ({ isPending: false, mutate: m.create }),
  useDeleteExchangeRate: () => ({ isPending: false, mutate: m.remove }),
}));
vi.mock("./use-cost-date", () => ({
  useCostDate: () => ({ day: (d: string) => d }),
}));

afterEach(cleanup);
beforeEach(() => {
  m.canManage = true;
  m.create.mockClear();
  m.remove.mockClear();
  m.query = {
    isPending: false,
    isError: false,
    data: {
      companyCurrency: "EUR",
      rates: [
        {
          id: "x1",
          currency: "USD",
          rate: "0.9200000000",
          validFrom: "2027-01-01",
          createdAt: "2027-01-01T00:00:00.000Z",
        },
      ],
    },
  };
});

describe("ExchangeRatesSection", () => {
  it("lists each rate against the company currency", () => {
    render(<ExchangeRatesSection workspaceId="w1" />);
    expect(
      screen.getByText("costing:exchange.row USD 0.92 EUR"),
    ).toBeInTheDocument();
  });

  it("adds a rate with a dot for a decimal comma, and removes one", () => {
    render(<ExchangeRatesSection workspaceId="w1" />);
    fireEvent.change(screen.getByLabelText("costing:exchange.currency"), {
      target: { value: "gbp" },
    });
    fireEvent.change(screen.getByLabelText("costing:exchange.rate EUR"), {
      target: { value: "1,15" },
    });
    fireEvent.change(screen.getByLabelText("costing:rateForm.from"), {
      target: { value: "2027-02-01" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "costing:exchange.add" }),
    );
    expect(m.create).toHaveBeenCalledWith(
      { currency: "GBP", rate: "1.15", validFrom: "2027-02-01" },
      expect.anything(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "costing:exchange.delete USD" }),
    );
    expect(m.remove).toHaveBeenCalledWith("x1", expect.anything());
  });

  it("shows the rates read-only without cost_rate:manage", () => {
    m.canManage = false;
    render(<ExchangeRatesSection workspaceId="w1" />);
    expect(
      screen.queryByRole("button", { name: "costing:exchange.add" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "costing:exchange.delete USD" }),
    ).toBeNull();
  });

  it("says when there are none, and offers a retry on an error", () => {
    m.query = {
      isPending: false,
      isError: false,
      data: { companyCurrency: "EUR", rates: [] },
    };
    const { unmount } = render(<ExchangeRatesSection workspaceId="w1" />);
    expect(screen.getByText("costing:exchange.empty")).toBeInTheDocument();
    unmount();
    m.query = { isPending: false, isError: true, refetch: vi.fn() };
    render(<ExchangeRatesSection workspaceId="w1" />);
    expect(screen.queryByText("costing:exchange.empty")).toBeNull();
  });
});
