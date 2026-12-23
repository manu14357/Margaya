import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanDetail } from "@/fetchers/quality/inspection";
import InspectionPlanPage from "./plan-page";

const m = vi.hoisted(() => ({
  plan: null as unknown,
  update: vi.fn(),
  step: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("@/components/ai-plant/characteristic-proposals", () => ({
  CharacteristicProposals: () => null,
}));
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/x">{children}</a>,
  useNavigate: () => vi.fn(),
}));
vi.mock("@/components/common/workspace-layout", () => ({
  default: (props: { headerActions: ReactNode; children: ReactNode }) => (
    <>
      {props.headerActions}
      {props.children}
    </>
  ),
}));
vi.mock("@/components/workspace-apps/app-gate", () => ({
  AppGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/components/app-record/record-history", () => ({
  default: () => null,
}));
vi.mock("./open-lot-dialog", () => ({ OpenLotDialog: () => null }));
vi.mock("./plan-target-fields", () => ({
  PlanTargetFields: () => null,
  targetProblem: () => null,
}));
vi.mock("@/hooks/queries/quality/use-quality", () => ({
  useGauges: () => ({ data: { gauges: [] } }),
}));
vi.mock("@/hooks/queries/quality/use-gauge-types", () => ({
  useGaugeTypes: () => ({ data: { types: [] } }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canUpdateInspectionPlans: () => true,
    canCreateQualityIssues: () => true,
    isCheckingPermissions: false,
  }),
}));
vi.mock("@/hooks/queries/quality/use-inspection", () => ({
  useInspectionPlan: () => ({ data: m.plan, isPending: false }),
  useUpdateInspectionPlan: () => ({ mutateAsync: m.update, isPending: false }),
  usePlanStep: () => ({ mutate: m.step, isPending: false }),
  useDeleteInspectionPlan: () => ({ mutate: m.remove, isPending: false }),
  useSamplingPreview: () => ({ data: undefined }),
}));

const plan = (values: Partial<PlanDetail> = {}) =>
  ({
    id: "p1",
    number: "QP-1",
    name: "Incoming check",
    description: null,
    parameters: [],
    status: "draft",
    revision: 1,
    usage: "receiving",
    item: null,
    operation: null,
    supplier: null,
    samplingRule: "percent",
    sampleCount: null,
    samplePercent: 10,
    aqlLevel: null,
    aqlValue: null,
    reviewRequired: false,
    lotCount: 0,
    revisions: [],
    characteristics: [
      {
        key: "width",
        name: "Width",
        kind: "pass_fail",
        nominal: null,
        lowerLimit: null,
        upperLimit: null,
        unit: null,
        choices: [],
        acceptedChoices: [],
        method: null,
        gaugeKind: null,
        gauge: null,
        frequency: "every_lot",
        frequencyN: null,
        critical: false,
        reactionPlan: null,
      },
    ],
    createdAt: "2026-12-01T08:00:00.000Z",
    updatedAt: "2026-12-01T08:00:00.000Z",
    ...values,
  }) as unknown as PlanDetail;

const page = () => <InspectionPlanPage workspaceId="w" planId="p1" />;
const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const button = (name: string) => screen.getByRole("button", { name });
const NAME = "quality:plans.fields.name";
const PERCENT = "quality:plans.fields.samplePercent";
const SAVED_LATER = "2026-12-01T09:00:00.000Z";

beforeEach(() => {
  m.plan = plan();
  m.update.mockReset();
  m.step.mockReset();
  m.remove.mockReset();
});
afterEach(cleanup);

describe("draft inspection plan", () => {
  it("saves and then activates when the saved plan comes back first", async () => {
    const view = render(page());
    let finish = () => {};
    m.update.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    fireEvent.change(field(NAME), { target: { value: "Receiving check" } });
    fireEvent.click(button("quality:plans.activate"));
    expect(m.update.mock.calls[0]?.[0]).toMatchObject({
      name: "Receiving check",
    });
    expect(m.step).not.toHaveBeenCalled();
    // The cache holds the saved plan before the save itself resolves.
    m.plan = plan({ name: "Receiving check", updatedAt: SAVED_LATER });
    view.rerender(page());
    await act(async () => finish());
    expect(m.step).toHaveBeenCalledTimes(1);
    expect(m.step.mock.calls[0]?.[0]).toBe("activate");
  });

  it("keeps typed text when a colleague saves, and follows it when untouched", () => {
    const view = render(page());
    m.plan = plan({ name: "Renamed by Asha", updatedAt: SAVED_LATER });
    view.rerender(page());
    expect(field(NAME).value).toBe("Renamed by Asha");
    fireEvent.change(field(NAME), { target: { value: "Mine" } });
    m.plan = plan({ name: "Renamed again", updatedAt: "2026-12-01T10:00:00Z" });
    view.rerender(page());
    expect(field(NAME).value).toBe("Mine");
  });

  it("keeps what was typed while it was saving, and doesn't activate yet", async () => {
    render(page());
    let finish = () => {};
    m.update.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    fireEvent.change(field(NAME), { target: { value: "One" } });
    fireEvent.click(button("quality:plans.activate"));
    fireEvent.change(field(NAME), { target: { value: "One and two" } });
    await act(async () => finish());
    expect(field(NAME).value).toBe("One and two");
    expect(m.step).not.toHaveBeenCalled();
  });

  it("takes a share typed with a decimal comma", async () => {
    m.update.mockResolvedValue({});
    render(page());
    fireEvent.change(field(PERCENT), { target: { value: "2,5" } });
    await act(async () => {
      fireEvent.click(button("quality:plans.save"));
    });
    expect(m.update.mock.calls[0]?.[0]).toMatchObject({ samplePercent: 2.5 });
  });

  it("asks before it deletes a draft", () => {
    render(page());
    fireEvent.click(button("quality:plans.delete"));
    expect(m.remove).not.toHaveBeenCalled();
    expect(screen.getByText("quality:plans.deleteDescription")).toBeTruthy();
    fireEvent.click(button("maintenance:common.delete"));
    expect(m.remove.mock.calls[0]?.[0]).toBe("p1");
  });
});
