import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InspectionRun } from "@/fetchers/inspection/inspection";
import { InspectionNcr } from "./inspection-ncr";

const m = vi.hoisted(() => ({
  on: true,
  mayCreate: true,
  create: vi.fn(),
  navigate: vi.fn(),
  success: vi.fn(),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => m.navigate }));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ isEnabled: () => m.on }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canCreateQualityIssues: () => m.mayCreate,
  }),
}));
vi.mock("@/hooks/mutations/quality/use-quality-mutations", () => ({
  useCreateIssueFromInspection: () => ({
    mutateAsync: m.create,
    isPending: false,
  }),
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: m.success, error: vi.fn() },
}));

const show = (run: Partial<InspectionRun> = {}) =>
  render(
    <InspectionNcr
      workspaceId="w1"
      run={
        {
          id: "run1",
          status: "completed",
          failedCount: 1,
          ...run,
        } as InspectionRun
      }
    />,
  );
const button = () =>
  screen.queryByRole("button", { name: "inspections:run.openNcr" });

beforeEach(() => {
  m.on = true;
  m.mayCreate = true;
  m.create.mockReset();
});
afterEach(cleanup);

describe("InspectionNcr", () => {
  it("is offered on a finished inspection with failed items only", () => {
    show({ failedCount: 0 });
    expect(button()).toBeNull();
    cleanup();
    show({ status: "in_progress" });
    expect(button()).toBeNull();
    cleanup();
    show();
    expect(button()).not.toBeNull();
  });

  it("is not offered without the Quality app or the right to open NCRs", () => {
    m.on = false;
    show();
    expect(button()).toBeNull();
    cleanup();
    m.on = true;
    m.mayCreate = false;
    show();
    expect(button()).toBeNull();
  });

  it("opens the inspection's NCR and says when it already had one", async () => {
    m.create.mockResolvedValue({
      issue: { id: "i1", number: "NCR-1" },
      created: false,
    });
    show();
    fireEvent.click(button() as HTMLElement);
    await waitFor(() => expect(m.navigate).toHaveBeenCalled());
    expect(m.create).toHaveBeenCalledWith({ runId: "run1" });
    expect(m.success).toHaveBeenCalledWith("inspections:run.ncrExisting");
    expect(m.navigate.mock.calls[0]?.[0].params).toEqual({
      workspaceId: "w1",
      issueId: "i1",
    });
  });
});
