import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkOrderSummary } from "@/fetchers/production/work-orders";
import { OrderFinish, OrderMeta, orderFinish } from "./order-ui";

// What the plan says about an order, beside the order's own dates.

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${Object.values(values).join(" ")}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/queries/site/use-sites", () => ({
  useSites: () => ({ data: [] }),
}));

const order = (values: Partial<WorkOrderSummary> = {}) =>
  ({
    id: "o1",
    number: "WO-1",
    status: "released",
    priority: "normal",
    item: {
      id: "i1",
      number: "P-1",
      revision: "",
      name: "Bracket",
      unit: "EA",
    },
    quantity: "10",
    completedQuantity: "0",
    scrappedQuantity: "0",
    receivedQuantity: "0",
    dueDate: "2026-12-16",
    late: false,
    currentOperation: null,
    customerName: null,
    projected: { finish: "2026-12-18T12:00:00.000Z", late: true },
    ...values,
  }) as unknown as WorkOrderSummary;

afterEach(cleanup);

describe("the projected finish of an order", () => {
  it("is only there for open orders the plan has a place for", () => {
    expect(orderFinish(order())).toEqual({
      finish: "2026-12-18T12:00:00.000Z",
      late: true,
    });
    expect(orderFinish(order({ projected: null }))).toBeNull();
    expect(
      orderFinish(order({ projected: { finish: null, late: true } })),
    ).toBeNull();
    for (const status of ["completed", "closed", "cancelled"] as const) {
      expect(orderFinish(order({ status }))).toBeNull();
    }
  });

  it("says late in words, not by colour alone", () => {
    render(<OrderFinish order={order()} />);
    expect(screen.getByText(/scheduling:parts.finishLate/)).toBeTruthy();
    cleanup();
    render(
      <OrderFinish
        order={order({
          projected: { finish: "2026-12-18T12:00:00.000Z", late: false },
        })}
      />,
    );
    expect(screen.getByText(/scheduling:parts.finish Dec/)).toBeTruthy();
  });

  it("keeps a late finish in a narrow row, and an on-time one for wide rows", () => {
    render(<OrderMeta order={order()} wide={false} />);
    expect(screen.getByText(/finishLate/)).toBeTruthy();
    cleanup();
    render(
      <OrderMeta
        order={order({
          projected: { finish: "2026-12-18T12:00:00.000Z", late: false },
        })}
        wide={false}
      />,
    );
    expect(screen.queryByText(/scheduling:parts.finish/)).toBeNull();
    cleanup();
    render(
      <OrderMeta
        order={order({
          projected: { finish: "2026-12-18T12:00:00.000Z", late: false },
        })}
      />,
    );
    const finish = screen.getByText(/scheduling:parts.finish/);
    expect(finish.closest("[data-wide]")).toBeTruthy();
  });
});
