import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http-error";
import { OperationBatchCard } from "./operation-batch";

// The batch an operation runs in, at the operation: started there, then
// reported and finished for all its orders. Who may only look sees how it is.

const m = vi.hoisted(() => ({
  report: true,
  start: vi.fn(),
  dialog: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({ canReportWorkOrders: () => m.report }),
}));
vi.mock("@/hooks/mutations/production/use-extras-mutations", () => ({
  useStartBatch: () => ({ mutate: m.start, isPending: false }),
}));
vi.mock("@/hooks/queries/production/use-extras", () => ({
  useOperationBatches: () => ({
    isPending: false,
    data: {
      batches: [
        {
          id: "b1",
          number: "B-1",
          status: "running",
          members: [
            { operationId: "op1", workOrderNumber: "WO-1" },
            { operationId: "op2", workOrderNumber: "WO-2" },
          ],
        },
      ],
    },
  }),
}));
vi.mock("./explain-posting", () => ({
  useExplainPosting: () => () => "Saw is down",
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("./batches-tab", () => ({
  aboutMember: () => () => undefined,
  warningCodes: (caught: unknown) =>
    caught instanceof HttpError ? ["work_center_down"] : [],
  FinishBatchDialog: ({ batch }: { batch: { number: string } | null }) => {
    m.dialog(batch);
    return batch ? <p>finishing {batch.number}</p> : null;
  },
}));

const show = (status: string) =>
  render(
    <OperationBatchCard
      workspaceId="w1"
      batch={{ id: "b1", number: "B-1", status }}
    />,
  );

beforeEach(() => {
  vi.clearAllMocks();
  m.report = true;
});
afterEach(cleanup);

describe("the batch at an operation", () => {
  it("starts a planned batch, and asks again after a warning", () => {
    m.start.mockImplementation(
      (_: unknown, { onError }: { onError: (e: unknown) => void }) =>
        onError(new HttpError(409, "{}")),
    );
    show("planned");
    fireEvent.click(
      screen.getByRole("button", { name: "production:batches.startBatch" }),
    );
    expect(m.start).toHaveBeenLastCalledWith(
      { batchId: "b1", acknowledgedWarnings: [] },
      expect.anything(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "production:batches.startAnyway" }),
    );
    expect(m.start).toHaveBeenLastCalledWith(
      { batchId: "b1", acknowledgedWarnings: ["work_center_down"] },
      expect.anything(),
    );
  });

  it("finishes a running batch with all its orders", () => {
    show("running");
    expect(screen.getByText(/WO-1, WO-2/)).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "production:batches.finishBatch" }),
    );
    expect(screen.getByText("finishing B-1")).toBeInTheDocument();
  });

  it("only shows the batch to someone who can't report, or once it is done", () => {
    m.report = false;
    show("running");
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    m.report = true;
    show("done");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("production:batches.status.done")).toBeVisible();
  });
});
