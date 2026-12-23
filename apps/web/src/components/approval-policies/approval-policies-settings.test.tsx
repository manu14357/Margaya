import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApprovalPolicy } from "@/fetchers/approval-policy/approval-policy";
import { ApprovalPoliciesSettings } from "./approval-policies-settings";

const m = vi.hoisted(() => ({
  query: {} as Record<string, unknown>,
  update: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("@/hooks/queries/approval-policy/use-approval-policies", () => ({
  useApprovalPolicies: () => m.query,
}));
vi.mock(
  "@/hooks/mutations/approval-policy/use-approval-policy-mutations",
  () => ({
    useUpdateApprovalPolicy: () => ({ mutate: m.update, isPending: false }),
    useDeleteApprovalPolicy: () => ({ mutate: m.remove, isPending: false }),
    useCreateApprovalPolicy: () => ({ mutateAsync: vi.fn(), isPending: false }),
  }),
);
vi.mock("./approval-policy-dialog", () => ({
  ApprovalPolicyDialog: ({ policy }: { policy: ApprovalPolicy | null }) => (
    <div role="dialog">{policy ? `edit ${policy.name}` : "new policy"}</div>
  ),
}));
vi.mock("@/lib/format", () => ({
  formatNumber: (value: number) => String(value),
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const policy: ApprovalPolicy = {
  id: "p1",
  recordType: "change_request",
  name: "Engineering releases",
  minAmount: null,
  currency: null,
  approverUsers: [{ id: "u1", name: "Ada Lane", image: null }],
  removedApproverCount: 1,
  approverRoles: ["admin"],
  approverDepartments: [{ id: "d1", name: "P Welding" }],
  approverGroups: [{ id: "g1", name: "Quality leads" }],
  requiredCount: 1,
  ordered: false,
  active: true,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

function setList(policies: ApprovalPolicy[], appEnabled = true) {
  m.query = {
    isPending: false,
    isError: false,
    refetch: vi.fn(),
    data: {
      policies,
      recordTypes: [
        {
          type: "change_request",
          appKey: "items",
          hasAmount: false,
          appEnabled,
        },
      ],
    },
  };
}

function renderSettings(creating = false) {
  return render(
    <ApprovalPoliciesSettings
      workspaceId="w1"
      creating={creating}
      onCreatingChange={vi.fn()}
    />,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ApprovalPoliciesSettings", () => {
  it("shows a skeleton, then an error with retry", () => {
    m.query = { isPending: true };
    renderSettings();
    expect(
      screen.getByRole("status", { name: "approvalPolicies:loading" }),
    ).toBeTruthy();
    cleanup();
    const refetch = vi.fn();
    m.query = { isPending: false, isError: true, refetch };
    renderSettings();
    fireEvent.click(screen.getByText("approvalPolicies:retry"));
    expect(refetch).toHaveBeenCalled();
  });

  it("offers a first policy per record type when there is none", () => {
    setList([], false);
    renderSettings();
    expect(screen.getByText("approvalPolicies:empty.title")).toBeTruthy();
    expect(screen.getByText("approvalPolicies:moduleOff")).toBeTruthy();
    fireEvent.click(screen.getByText("approvalPolicies:newPolicy"));
    expect(screen.getByRole("dialog").textContent).toBe("new policy");
  });

  it("lists a policy's scope, approvers and left members", () => {
    setList([policy]);
    renderSettings();
    const list = screen.getByRole("list", {
      name: "approvalPolicies:recordTypes.change_request",
    });
    expect(within(list).getByText("Engineering releases")).toBeTruthy();
    expect(within(list).getByText("Ada Lane")).toBeTruthy();
    expect(within(list).getByText("team:roles.admin")).toBeTruthy();
    expect(within(list).getByText("P Welding")).toBeTruthy();
    expect(within(list).getByText("Quality leads")).toBeTruthy();
    expect(
      within(list).getByText(
        /approvalPolicies:row.everyRecord · approvalPolicies:row.count/,
      ),
    ).toBeTruthy();
    expect(
      within(list).getByText(/approvalPolicies:row.removedApprovers/),
    ).toBeTruthy();
  });

  it("turns a policy off from its switch", () => {
    setList([policy]);
    renderSettings();
    fireEvent.click(
      screen.getByRole("switch", { name: "approvalPolicies:row.turnOff" }),
    );
    expect(m.update).toHaveBeenCalledWith(
      { policyId: "p1", json: { active: false } },
      expect.anything(),
    );
  });

  it("opens the dialog from the page's New policy button", () => {
    setList([policy]);
    renderSettings(true);
    expect(screen.getByRole("dialog").textContent).toBe("new policy");
  });
});
