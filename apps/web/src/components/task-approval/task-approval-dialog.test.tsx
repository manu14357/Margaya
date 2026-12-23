import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TaskApprovals } from "@/fetchers/task-approval";
import TaskApprovalDialog from "./task-approval-dialog";

const state = vi.hoisted(() => ({
  data: null as unknown,
  decide: vi.fn(),
  request: vi.fn(),
  reopen: vi.fn(),
  cancel: vi.fn(),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options && "column" in options ? `${key}:${options.column}` : key,
  }),
}));

vi.mock("@/components/providers/auth-provider/hooks/use-auth", () => ({
  default: () => ({ user: { id: "me" } }),
}));

vi.mock("@/components/ai/agents/use-agent-ids", () => ({
  useActiveWorkspaceAgentIds: () => new Set(["agent"]),
}));

vi.mock("@/hooks/queries/column/use-get-columns", () => ({
  useGetColumns: () => ({
    data: [
      {
        id: "c1",
        slug: "to-do",
        name: "To do",
        group: "unstarted",
        position: 0,
      },
      { id: "c2", slug: "done", name: "Done", group: "completed", position: 1 },
    ],
  }),
}));

vi.mock("@/hooks/queries/task-approval/use-task-approvals", () => ({
  useTaskApprovals: () => ({ data: state.data, isLoading: false }),
  // The API lists only people who may approve (task:update in the project).
  useApprovalCandidates: () => ({
    data: [
      { id: "me", name: "Me", image: null },
      { id: "ana", name: "Ana", image: null },
      { id: "agent", name: "Helper bot", image: null },
    ],
    isLoading: false,
  }),
}));

vi.mock("@/hooks/mutations/task-approval/use-task-approval-mutations", () => ({
  useDecideTaskApproval: () => ({ mutate: state.decide, isPending: false }),
  useRequestTaskApproval: () => ({ mutate: state.request, isPending: false }),
  useReopenLockedTask: () => ({ mutate: state.reopen, isPending: false }),
  useCancelTaskApproval: () => ({ mutate: state.cancel, isPending: false }),
}));

afterEach(() => {
  cleanup();
  state.data = null;
  for (const fn of [state.decide, state.request, state.reopen, state.cancel])
    fn.mockReset();
});

const can = {
  request: true,
  requestSelf: false,
  decide: true,
  cancel: false,
  reopen: false,
};

function approvals(overrides: Partial<TaskApprovals> = {}): TaskApprovals {
  return {
    taskId: "t1",
    state: "none",
    changedSinceApproval: [],
    fingerprint: "fp-shown",
    current: null,
    requests: [],
    locked: false,
    lockedColumnName: null,
    can,
    ...overrides,
  };
}

function pendingRequest(isMyTurn: boolean) {
  return {
    id: "r1",
    taskId: "t1",
    status: "pending" as const,
    reason: "Check the torque values",
    requiredCount: 2,
    ordered: true,
    requestedBy: { id: "lead", name: "Lead", image: null },
    cancelledBy: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    resolvedAt: null,
    approvedCount: 0,
    changedSinceApproval: [],
    approvers: [
      {
        id: "a1",
        userId: isMyTurn ? "me" : "ana",
        name: isMyTurn ? "Me" : "Ana",
        image: null,
        position: 0,
        decision: null,
        comment: null,
        decidedAt: null,
        statusName: null,
        isTurn: true,
        changedSinceDecision: [],
      },
      {
        id: "a2",
        userId: isMyTurn ? "ana" : "me",
        name: isMyTurn ? "Ana" : "Me",
        image: null,
        position: 1,
        decision: null,
        comment: null,
        decidedAt: null,
        statusName: null,
        isTurn: false,
        changedSinceDecision: [],
      },
    ],
  };
}

function renderDialog() {
  return render(
    <TaskApprovalDialog
      open
      onOpenChange={() => {}}
      taskId="t1"
      projectId="p1"
    />,
  );
}

describe("TaskApprovalDialog", () => {
  it("offers the request form without the requester or agents", () => {
    state.data = approvals();
    renderDialog();
    expect(screen.getByText("Ana")).toBeInTheDocument();
    expect(screen.queryByText("Me")).toBeNull();
    expect(screen.queryByText("Helper bot")).toBeNull();
    expect(
      screen.getByRole("button", { name: "approvals:request.submit" }),
    ).toBeDisabled();
  });

  it("lets the approver whose turn it is decide, with a comment", () => {
    const request = pendingRequest(true);
    state.data = approvals({
      state: "pending",
      current: request,
      requests: [request],
    });
    renderDialog();
    fireEvent.change(screen.getByLabelText("approvals:decide.comment"), {
      target: { value: "Values match the sheet" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "approvals:decide.approve" }),
    );
    expect(state.decide).toHaveBeenCalledWith(
      {
        requestId: "r1",
        decision: "approved",
        comment: "Values match the sheet",
        // The version on screen, so a change in between is refused.
        expectedFingerprint: "fp-shown",
      },
      expect.anything(),
    );
    // One request at a time: no second request form while one is pending.
    expect(
      screen.queryByRole("button", { name: "approvals:request.submit" }),
    ).toBeNull();
  });

  it("does not let a later approver decide out of order", () => {
    const request = pendingRequest(false);
    state.data = approvals({
      state: "pending",
      current: request,
      requests: [request],
    });
    renderDialog();
    expect(
      screen.queryByRole("button", { name: "approvals:decide.approve" }),
    ).toBeNull();
    expect(screen.getByText("approvals:record.notYet")).toBeInTheDocument();
  });

  it("shows the lock and asks for a reason to reopen", () => {
    state.data = approvals({
      locked: true,
      lockedColumnName: "Done",
      can: { ...can, request: false, reopen: true },
    });
    renderDialog();
    expect(screen.getByText("approvals:lock.title:Done")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "approvals:lock.reopen" }),
    );
    const submit = screen.getByRole("button", {
      name: "approvals:reopen.submit",
    });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText("approvals:reopen.reason"), {
      target: { value: "Wrong batch recorded" },
    });
    fireEvent.click(submit);
    expect(state.reopen).toHaveBeenCalledWith(
      { status: "to-do", reason: "Wrong batch recorded" },
      expect.anything(),
    );
  });

  it("lets the reopen form be cancelled", () => {
    state.data = approvals({
      locked: true,
      lockedColumnName: "Done",
      can: { ...can, request: false, reopen: true },
    });
    renderDialog();
    fireEvent.click(
      screen.getByRole("button", { name: "approvals:lock.reopen" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "common:actions.cancel" }),
    );
    expect(
      screen.queryByRole("button", { name: "approvals:reopen.submit" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "approvals:lock.reopen" }),
    ).toBeInTheDocument();
    expect(state.reopen).not.toHaveBeenCalled();
  });

  it("explains who may reopen when the viewer may not", () => {
    state.data = approvals({
      locked: true,
      lockedColumnName: "Done",
      can: { ...can, request: false, reopen: false },
    });
    renderDialog();
    expect(screen.getByText("approvals:lock.noPermission")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "approvals:lock.reopen" }),
    ).toBeNull();
  });
});
