import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type Task from "@/types/task";
import TaskApprovalChip from "./task-approval-chip";

const state = vi.hoisted(() => ({
  summary: new Map<
    string,
    {
      taskId: string;
      state: "pending" | "approved" | "rejected" | "changes_requested";
      changedSinceApproval: boolean;
      awaitingMe: boolean;
    }
  >(),
  columns: [] as {
    id: string;
    slug: string;
    name: string;
    group: string;
    position: number;
    requiresApproval: boolean;
    locksTasks: boolean;
  }[],
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@/hooks/queries/task-approval/use-task-approvals", () => ({
  useProjectApprovalSummary: () => ({ data: state.summary }),
  useApprovalSettings: () => ({ data: { columns: state.columns } }),
}));

afterEach(() => {
  cleanup();
  state.summary = new Map();
  state.columns = [];
});

const task = { id: "t1", status: "done", projectId: "p1" } as Task;

function renderChip() {
  return render(
    <TaskApprovalChip task={task} projectId="p1" workspaceId="w1" />,
  );
}

describe("TaskApprovalChip", () => {
  it("shows nothing for a task without approvals or a lock", () => {
    const { container } = renderChip();
    expect(container).toBeEmptyDOMElement();
  });

  it("tells the approver the task waits on them", () => {
    state.summary.set("t1", {
      taskId: "t1",
      state: "pending",
      changedSinceApproval: false,
      awaitingMe: true,
    });
    renderChip();
    expect(screen.getByText("approvals:badge.awaitingYou")).toBeInTheDocument();
  });

  it("warns when an approved task changed since", () => {
    state.summary.set("t1", {
      taskId: "t1",
      state: "approved",
      changedSinceApproval: true,
      awaitingMe: false,
    });
    renderChip();
    expect(screen.getByText("approvals:badge.changed")).toBeInTheDocument();
    expect(screen.queryByText("approvals:badge.approved")).toBeNull();
  });

  it("marks tasks in a closed column that locks them", () => {
    state.columns = [
      {
        id: "c1",
        slug: "done",
        name: "Done",
        group: "completed",
        position: 3,
        requiresApproval: false,
        locksTasks: true,
      },
    ];
    renderChip();
    expect(screen.getByText("approvals:badge.locked")).toBeInTheDocument();
  });
});
