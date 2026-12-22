import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  preview: vi.fn(),
  run: vi.fn(),
  sales: true,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: object) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/components/customers/customer-picker", () => ({
  CustomerPicker: ({ onChange }: { onChange: (id: string | null) => void }) => (
    <button type="button" onClick={() => onChange("cu1")}>
      pick customer
    </button>
  ),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    isLoading: false,
    isEnabled: (key: string) => key !== "sales" || m.sales,
  }),
}));
vi.mock("@/hooks/queries/costing/use-costing", () => ({
  useCostingProjects: () => ({
    isPending: false,
    isError: false,
    data: {
      currency: "USD",
      projects: [
        { projectId: "p1", name: "Pump" },
        { projectId: "p2", name: "Valve" },
      ],
    },
  }),
  useBillingPreview: (_: string, query: unknown) => m.preview(query),
}));
vi.mock("@/hooks/mutations/costing/use-costing-mutations", () => ({
  useRunBilling: () => ({ mutate: m.run, isPending: false }),
}));

const { BillingTab } = await import("./billing-tab");

const preview = {
  currency: "USD",
  invoiceDate: "2026-12-22",
  projects: [
    {
      id: "p1",
      name: "Pump",
      lines: [
        {
          kind: "time",
          description: "Pump: time of Ada",
          quantity: "1.50",
          unitPrice: "90",
          amount: "135.00",
        },
      ],
      total: "135.00",
      rows: 2,
    },
  ],
  total: "135.00",
  rows: 2,
};

beforeEach(() => {
  vi.clearAllMocks();
  m.sales = true;
  m.preview.mockImplementation((query: unknown) =>
    query
      ? { isPending: false, isError: false, isFetching: false, data: preview }
      : { isPending: true, isError: false, isFetching: false },
  );
});
afterEach(cleanup);

describe("the billing tab", () => {
  it("previews the chosen projects and drafts them", async () => {
    render(<BillingTab workspaceId="w1" />);
    const previewButton = screen.getByRole("button", {
      name: "costing:billing.preview",
    }) as HTMLButtonElement;
    expect(previewButton.disabled).toBe(true);
    fireEvent.click(screen.getByText("pick customer"));
    fireEvent.click(screen.getByRole("checkbox", { name: "Pump" }));
    fireEvent.click(previewButton);
    expect(m.preview).toHaveBeenLastCalledWith(
      expect.objectContaining({ customerId: "cu1", projectIds: "p1" }),
    );
    expect(await screen.findByText("Pump: time of Ada")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", {
        name: 'costing:billing.draft {"count":1}',
      }),
    );
    await waitFor(() => expect(m.run).toHaveBeenCalled());
    const [call] = m.run.mock.calls[0] as [
      {
        input: { split: string; projectIds: string[] };
        idempotencyKey: string;
      },
    ];
    expect(call.input).toMatchObject({ split: "customer", projectIds: ["p1"] });
    expect(call.idempotencyKey).toMatch(/^billing-/);
  });

  it("asks for the Sales app when it is off", () => {
    m.sales = false;
    render(<BillingTab workspaceId="w1" />);
    expect(screen.getByText("costing:billing.salesOffTitle")).toBeTruthy();
  });
});
