import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OrderExpediteDialog } from "./order-expedite-dialog";

const m = vi.hoisted(() => ({
  ask: vi.fn(),
  reset: vi.fn(),
  update: vi.fn(),
  plan: {
    data: undefined as unknown,
    isPending: false,
    isError: false,
    error: null as unknown,
  },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/mutations/scheduling/use-schedule-mutations", () => ({
  usePlanMutations: () => ({
    whatIf: { ...m.plan, mutate: m.ask, reset: m.reset },
  }),
}));
vi.mock("@/hooks/mutations/production/use-work-order-mutations", () => ({
  useWorkOrderMutations: () => ({
    update: { mutate: m.update, isPending: false },
  }),
}));
vi.mock("@/components/scheduling/what-if", () => ({
  WhatIfResult: ({ result }: { result: { finish: string } }) => (
    <p>finish {result.finish}</p>
  ),
}));
vi.mock("./order-ui", () => ({ useOrderError: () => () => "failed" }));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn() } }));

const order = { id: "wo1", number: "WO-1", project: { id: "p1" } } as never;

function show() {
  render(
    <OrderExpediteDialog
      workspaceId="w1"
      order={order}
      open
      onOpenChange={() => {}}
    />,
  );
}

const submit = () =>
  screen.getByRole("button", { name: "production:orders.expedite.submit" });

beforeEach(() => {
  m.ask.mockReset();
  m.update.mockReset();
  m.plan = { data: undefined, isPending: true, isError: false, error: null };
});
afterEach(cleanup);

describe("expediting a work order", () => {
  it("asks the schedule first and waits for its answer", () => {
    show();
    expect(m.ask).toHaveBeenCalledWith("wo1");
    expect(submit().hasAttribute("disabled")).toBe(true);
    expect(m.update).not.toHaveBeenCalled();
  });

  it("makes the order urgent only when confirmed", () => {
    m.plan = {
      data: { finish: "2027-01-05T10:00:00Z", displaced: [] },
      isPending: false,
      isError: false,
      error: null,
    };
    show();
    expect(screen.getByText(/finish 2027-01-05/)).toBeTruthy();
    expect(m.update).not.toHaveBeenCalled();
    fireEvent.click(submit());
    expect(m.update).toHaveBeenCalledWith(
      { priority: "urgent" },
      expect.anything(),
    );
  });
});
