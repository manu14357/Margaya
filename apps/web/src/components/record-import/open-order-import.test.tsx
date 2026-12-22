import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ImportOpenOrdersButton } from "./open-order-import";

const state = vi.hoisted(() => ({
  canCreate: true,
  send: vi.fn(),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canCreateSalesOrders: () => state.canCreate,
    canCreatePurchaseOrders: () => state.canCreate,
    canCreateWorkOrders: () => state.canCreate,
  }),
}));
vi.mock("@/hooks/mutations/record-import/use-open-order-import", () => ({
  useOpenOrderImport: () => ({ mutateAsync: state.send, isPending: false }),
}));

afterEach(() => {
  cleanup();
  state.canCreate = true;
  state.send.mockReset();
});

const report = {
  dryRun: true,
  committed: false,
  total: 3,
  create: 2,
  update: 0,
  skip: 1,
  created: 0,
  updated: 0,
  ignoredColumns: [],
  problems: [],
  orderCounts: { create: 1, skip: 1 },
  orders: [
    { row: 2, source: "10234", number: "SO-0042", lines: 2, action: "create" },
    { row: 4, source: "10235", number: "SO-0007", lines: 0, action: "skip" },
  ],
};

describe("ImportOpenOrdersButton", () => {
  it("is not there for people who can't create the orders", () => {
    state.canCreate = false;
    render(<ImportOpenOrdersButton workspaceId="w1" kind="sales" />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("checks a file and shows each order's number, counting orders", async () => {
    state.send.mockResolvedValue(report);
    render(<ImportOpenOrdersButton workspaceId="w1" kind="sales" />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "setupChecklist:import.orders.button",
      }),
    );
    const input = screen.getByLabelText<HTMLInputElement>(
      "setupChecklist:import.file",
    );
    Object.defineProperty(input, "files", {
      value: [new File(["order,customer\n1,A"], "o.csv", { type: "text/csv" })],
      configurable: true,
    });
    fireEvent.change(input);
    const check = screen.getByRole("button", {
      name: "setupChecklist:import.check",
    });
    await waitFor(() => expect(check).toBeEnabled());
    fireEvent.click(check);
    await screen.findByText(/setupChecklist:import.orders.summary/);
    expect(
      screen.getByText(/setupChecklist:import.orders.summary/).textContent,
    ).toContain('"create":1');
    expect(screen.getByText(/SO-0042/).textContent).toContain(
      "setupChecklist:import.orders.becomes",
    );
    expect(screen.getByText(/SO-0007/).textContent).toContain(
      "setupChecklist:import.orders.importedAs",
    );
    expect(
      screen.getByRole("button", { name: "setupChecklist:import.run" }),
    ).toBeEnabled();
  });
});
