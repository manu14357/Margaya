import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ImplementationStep } from "@/fetchers/implementation/implementation";
import { StepPlanText } from "./step-plan";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/queries/implementation/use-implementation-hub", () => ({
  usePlanImplementationStep: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/queries/workspace-users/use-get-workspace-users", () => ({
  default: () => ({ data: [] }),
}));

afterEach(cleanup);

const step = (overrides: Partial<ImplementationStep>) =>
  ({
    key: "goLive",
    done: false,
    manual: true,
    checkedAt: null,
    owner: null,
    dueOn: null,
    ...overrides,
  }) as ImplementationStep;

describe("StepPlanText", () => {
  it("shows nothing without an owner or a date", () => {
    const { container } = render(<StepPlanText step={step({})} />);
    expect(container.textContent).toBe("");
  });

  it("shows the owner and the day, and calls a passed day of an open step overdue", () => {
    render(
      <StepPlanText
        step={step({
          owner: { id: "u1", name: "Priya", image: null },
          dueOn: "2020-01-05",
        })}
      />,
    );
    expect(screen.getByText(/Priya/)).toBeTruthy();
    expect(
      screen.getByText(/settings:implementation.plan.overdue/),
    ).toBeTruthy();
  });

  it("never calls a done step overdue", () => {
    render(<StepPlanText step={step({ done: true, dueOn: "2020-01-05" })} />);
    expect(screen.getByText(/settings:implementation.plan.dueOn/)).toBeTruthy();
  });
});
