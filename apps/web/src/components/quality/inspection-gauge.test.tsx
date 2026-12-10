import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InspectionAnswer } from "@/fetchers/inspection/inspection";
import { HttpError } from "@/lib/http-error";
import { InspectionGauge } from "./inspection-gauge";

const { state } = vi.hoisted(() => ({
  state: { on: true, gauges: [] as unknown[] },
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ isEnabled: () => state.on }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({ canReadGauges: () => true }),
}));
vi.mock("@/hooks/queries/quality/use-quality", () => ({
  useGauges: (_workspaceId: string, filters: { retired?: string }) => ({
    isSuccess: true,
    data: { gauges: filters.retired ? [] : state.gauges },
  }),
}));

const gauge = (id: string, name: string, status: string) => ({
  registerItemId: id,
  number: id.toUpperCase(),
  code: `${id}-code`,
  name,
  status,
});
const answer = (values: Partial<InspectionAnswer>) =>
  ({ gaugeId: null, gaugeStatus: null, ...values }) as InspectionAnswer;

function setup(props: Partial<Parameters<typeof InspectionGauge>[0]> = {}) {
  const onPick = vi.fn().mockResolvedValue({});
  render(
    <InspectionGauge
      workspaceId="w1"
      answer={answer({})}
      editable
      onPick={onPick}
      {...props}
    />,
  );
  return onPick;
}

const openPicker = () =>
  fireEvent.click(
    screen.getByRole("button", { name: /^inspections:run\.gauge:/ }),
  );

beforeEach(() => {
  state.on = true;
  state.gauges = [
    gauge("ga-1", "Micrometer", "in_calibration"),
    gauge("ga-2", "Caliper", "overdue"),
  ];
});
afterEach(cleanup);

describe("InspectionGauge", () => {
  it("shows nothing without the Quality app or without gauges", () => {
    state.on = false;
    setup();
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    state.on = true;
    state.gauges = [];
    setup();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("saves the picked gauge", async () => {
    const onPick = setup();
    openPicker();
    fireEvent.click(await screen.findByRole("option", { name: /Micrometer/ }));
    await waitFor(() =>
      expect(onPick).toHaveBeenCalledWith({ gaugeId: "ga-1" }),
    );
  });

  it("sends the acknowledgement only after the warning is accepted", async () => {
    const onPick = vi
      .fn()
      .mockRejectedValueOnce(
        new HttpError(
          409,
          JSON.stringify({
            code: "PREFLIGHT_WARNINGS",
            problems: [
              { code: "gauge_overdue", severity: "warn", message: "Overdue" },
            ],
          }),
        ),
      )
      .mockResolvedValue({});
    setup({ onPick });
    openPicker();
    fireEvent.click(await screen.findByRole("option", { name: /Caliper/ }));
    expect(
      await screen.findByText("inspections:run.gaugeOverdue"),
    ).toBeTruthy();
    expect(onPick).toHaveBeenCalledTimes(1);
    const buttons = screen.getAllByRole("button");
    const goAhead = buttons.find((button) =>
      /acknowledge|goAhead|continue|proceed/i.test(button.textContent ?? ""),
    );
    fireEvent.click(goAhead as HTMLElement);
    await waitFor(() =>
      expect(onPick).toHaveBeenLastCalledWith({
        gaugeId: "ga-2",
        acknowledgedWarnings: ["gauge_overdue"],
      }),
    );
  });

  it("shows the gauge and its status at the time on a finished answer", () => {
    setup({
      editable: false,
      answer: answer({ gaugeId: "ga-1", gaugeStatus: "overdue" }),
    });
    expect(screen.getByText(/GA-1 · Micrometer/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("does not name a gauge the reader can't see", () => {
    setup({
      editable: false,
      answer: answer({ gaugeId: "gone", gaugeStatus: "in_calibration" }),
    });
    expect(screen.getByText(/inspections:run\.gaugeUnknown/)).toBeTruthy();
  });
});
