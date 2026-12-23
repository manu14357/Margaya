import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MaintenancePlan } from "@/fetchers/maintenance/maintenance";
import { PlanFormDialog } from "./plan-form-dialog";

// The plan form sends the usage count next to the calendar, and clears it.

const m = vi.hoisted(() => ({
  update: vi.fn(async (input: { id: string }) => ({ id: input.id })),
}));

vi.mock("@/hooks/mutations/maintenance/use-maintenance-mutations", () => ({
  useCreatePlan: () => ({ mutateAsync: vi.fn() }),
  useUpdatePlan: () => ({ mutateAsync: m.update }),
}));
vi.mock("@/hooks/queries/inspection/use-inspections", () => ({
  useInspectionChecklists: () => ({ data: [] }),
}));
vi.mock("@/hooks/queries/project/use-get-projects", () => ({
  default: () => ({ data: [{ id: "p1", name: "Upkeep", archivedAt: null }] }),
}));
vi.mock(
  "@/hooks/queries/workspace-users/use-get-active-workspace-users",
  () => ({ useGetActiveWorkspaceUsers: () => ({ data: { members: [] } }) }),
);
vi.mock("@/hooks/use-project-features", () => ({
  useWorkspaceProjectFeatures: () => () => false,
}));
vi.mock("./maintenance-pickers", () => ({
  AssetOptions: () => null,
  WorkCenterOptions: () => null,
}));
vi.mock("./maintenance-common", () => ({
  errorText: (_: unknown, fallback: string) => fallback,
  useMaintenanceLabels: () => ({ priority: {}, frequency: {} }),
  OptionSelect: ({
    id,
    value,
    onChange,
    options,
  }: {
    id: string;
    value: string | null;
    onChange: (value: string | null) => void;
    options: { value: string; label: string }[];
  }) => (
    <select
      id={id}
      value={value ?? ""}
      onChange={(event) => onChange(event.target.value || null)}
    >
      <option value="">none</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/components/ui/dialog", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    Dialog: Pass,
    DialogContent: Pass,
    DialogDescription: Pass,
    DialogFooter: Pass,
    DialogHeader: Pass,
    DialogPanel: Pass,
    DialogTitle: Pass,
  };
});
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));

const plan = {
  id: "plan1",
  name: "Change the oil",
  description: null,
  project: { id: "p1", name: "Upkeep" },
  workCenter: { id: "wc1", name: "Press" },
  asset: null,
  checklistId: null,
  assigneeId: null,
  frequency: "yearly",
  interval: 1,
  weekdays: [],
  skipNonWorkingDays: false,
  priority: "medium",
  estimatedMinutes: null,
  takesOffline: false,
  leadDays: 0,
  parts: null,
  nextDueDate: "2027-06-01",
  usage: {
    meter: "run_hours",
    every: 500,
    since: "2026-12-01T00:00:00.000Z",
    used: 12.5,
    due: false,
  },
} as unknown as MaintenancePlan;

function open(value: MaintenancePlan) {
  render(
    <PlanFormDialog
      workspaceId="ws1"
      plan={value}
      open
      onOpenChange={() => {}}
    />,
  );
}

const save = () =>
  fireEvent.submit(
    screen
      .getByLabelText("maintenance:planForm.name")
      .closest("form") as HTMLFormElement,
  );

afterEach(() => {
  cleanup();
  m.update.mockClear();
});

describe("usage on a plan", () => {
  it("sends the hours it counts, and a new step", async () => {
    open(plan);
    const every = screen.getByLabelText(
      "maintenance:planForm.usage.everyHours",
    );
    expect(every).toHaveValue(500);
    fireEvent.change(every, { target: { value: "250" } });
    save();
    await waitFor(() => expect(m.update).toHaveBeenCalled());
    expect(m.update.mock.calls[0]?.[0]).toMatchObject({
      id: "plan1",
      json: { usage: { meter: "run_hours", every: 250 } },
    });
  });

  it("turns it off, and asks for a step before saving one", async () => {
    open(plan);
    const meter = screen.getByLabelText("maintenance:planForm.usage.label");
    fireEvent.change(meter, { target: { value: "pieces" } });
    fireEvent.change(
      screen.getByLabelText("maintenance:planForm.usage.everyPieces"),
      { target: { value: "" } },
    );
    save();
    expect(
      await screen.findByText("maintenance:planForm.usage.needsEvery"),
    ).toBeInTheDocument();
    expect(m.update).not.toHaveBeenCalled();
    fireEvent.change(meter, { target: { value: "" } });
    expect(
      screen.queryByLabelText("maintenance:planForm.usage.everyPieces"),
    ).toBeNull();
    save();
    await waitFor(() => expect(m.update).toHaveBeenCalled());
    expect(m.update.mock.calls[0]?.[0]).toMatchObject({
      json: { usage: null },
    });
  });
});
