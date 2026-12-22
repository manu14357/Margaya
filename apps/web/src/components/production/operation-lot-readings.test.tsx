import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FloorOperation } from "@/fetchers/production/floor";
import type { OperationActions } from "@/hooks/mutations/production/use-floor-mutations";
import type { FloorPosting } from "./floor-ui";
import { OperationSteps } from "./operation-steps";

// The inspection lot of an operation: readings go in at the operation, on
// a shared device too, and deciding it is office work.

const m = vi.hoisted(() => ({
  onDevice: false,
  record: true,
  decide: true,
  grid: vi.fn(),
  lot: { id: "l1", status: "pending" } as { id: string; status: string },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: ReactNode }) => (
    <a href="/lot">{children}</a>
  ),
  useNavigate: () => vi.fn(),
}));
vi.mock("@/lib/shared-device", () => ({
  useSharedDeviceMode: () => m.onDevice,
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canCreateQualityIssues: () => m.record,
    canReadInspectionPlans: () => m.record,
    canUpdateQualityIssues: () => m.decide,
    canInProject: () => true,
    canReportWorkOrders: () => true,
  }),
}));
vi.mock("@/hooks/queries/quality/use-inspection", () => ({
  useInspectionLot: () => ({ data: m.lot, isError: false }),
}));
vi.mock("@/components/quality/inspection/lot-page", () => ({
  ReadingsGrid: (props: { floor?: boolean; editable: boolean }) => {
    m.grid(props);
    return <p>readings grid</p>;
  },
}));
vi.mock("@/hooks/mutations/inspection/use-inspection-mutations", () => ({
  useCreateInspection: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/mutations/record-file/use-record-service-mutations", () => ({
  useUploadRecordFile: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

const operation = {
  id: "op1",
  steps: [],
  inspection: null,
  inspectionLot: {
    id: "l1",
    number: "IL-1",
    status: "pending",
    sampleSize: 3,
  },
} as unknown as FloorOperation;

const show = (lot: Partial<FloorOperation["inspectionLot"]> = {}) =>
  render(
    <OperationSteps
      workspaceId="w1"
      operation={{
        ...operation,
        inspectionLot: {
          ...(operation.inspectionLot as NonNullable<
            FloorOperation["inspectionLot"]
          >),
          ...lot,
        },
      }}
      actions={{} as OperationActions}
      posting={{} as FloorPosting}
      enabled
      lotId={null}
      choice={null}
    />,
  );

beforeEach(() => {
  vi.clearAllMocks();
  m.onDevice = false;
  m.record = true;
  m.decide = true;
});
afterEach(cleanup);

describe("an operation's inspection lot", () => {
  it("takes readings at the operation, without the office's gauges or drawing", () => {
    show();
    fireEvent.click(
      screen.getByRole("button", {
        name: "production:floor.inspectionLot.record",
      }),
    );
    expect(screen.getByText("readings grid")).toBeInTheDocument();
    expect(m.grid).toHaveBeenLastCalledWith(
      expect.objectContaining({ floor: true, editable: true }),
    );
    // Someone who may decide also gets the lot's page.
    expect(
      screen.getByText("production:floor.inspectionLot.decide"),
    ).toBeInTheDocument();
  });

  it("never offers deciding on a shared device", () => {
    m.onDevice = true;
    show();
    expect(
      screen.getByRole("button", {
        name: "production:floor.inspectionLot.record",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("production:floor.inspectionLot.decide"),
    ).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("only shows how it is to who can't record, or once decided", () => {
    m.record = false;
    m.decide = false;
    show();
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    m.record = true;
    show({ status: "accepted" });
    expect(
      screen.queryByRole("button", {
        name: "production:floor.inspectionLot.record",
      }),
    ).toBeNull();
    expect(
      screen.getByText("production:floor.inspection.view"),
    ).toBeInTheDocument();
  });
});
