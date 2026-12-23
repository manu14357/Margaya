import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import RecordTasksPanel from "./record-tasks-panel";

const { state } = vi.hoisted(() => ({
  state: {
    query: {} as {
      data?: unknown;
      isLoading: boolean;
      isError: boolean;
      refetch?: () => void;
    },
  },
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    className,
  }: {
    children: ReactNode;
    className?: string;
  }) => (
    <a href="/task" className={className}>
      {children}
    </a>
  ),
}));
vi.mock("@/hooks/queries/app-record/use-app-record", () => ({
  useRecordTasks: () => state.query,
}));
vi.mock("@/hooks/mutations/app-record/use-app-record-mutations", () => ({
  useUnlinkRecordTask: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canUpdateTasks: () => true,
    canCreateTasks: () => true,
    isCheckingPermissions: false,
  }),
}));
vi.mock("./create-task-from-record-dialog", () => ({ default: () => null }));
vi.mock("./record-task-link-picker", () => ({ default: () => null }));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const linked = {
  taskId: "t2",
  key: "BL-7",
  title: "Check the fixture",
  status: "to-do",
  statusName: "To do",
  group: "unstarted",
  dueDate: null,
  archived: false,
  projectId: "p1",
  projectName: "Bracket Line",
  role: "related",
  linkedAt: "2026-12-09T09:00:00.000Z",
};

const own = {
  id: "t1",
  projectId: "p1",
  key: "BL-1",
  title: "Bore diameter out of tolerance",
  status: "in-progress",
};

const ref = { workspaceId: "w1", recordType: "quality_issue", recordId: "r1" };

describe("RecordTasksPanel", () => {
  afterEach(cleanup);

  it("lists the record's own task instead of saying nothing is linked", () => {
    state.query = { isLoading: false, isError: false, data: { tasks: [] } };
    render(<RecordTasksPanel {...ref} ownTask={own} />);
    expect(screen.queryByText("records:tasks.empty")).toBeNull();
    expect(screen.getByText("Bore diameter out of tolerance")).toBeTruthy();
    expect(screen.getByText("records:tasks.ownTask")).toBeTruthy();
    // The own task is not a link, so it has no unlink button.
    expect(
      screen.queryByRole("button", { name: "records:tasks.unlink" }),
    ).toBeNull();
  });

  it("shows the own task once when it is linked as well", () => {
    state.query = {
      isLoading: false,
      isError: false,
      data: { tasks: [{ ...linked, taskId: "t1" }, linked] },
    };
    render(<RecordTasksPanel {...ref} ownTask={own} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("offers link, create and unlink on an open record", () => {
    state.query = {
      isLoading: false,
      isError: false,
      data: { tasks: [linked] },
    };
    render(<RecordTasksPanel {...ref} />);
    expect(screen.getByText("records:tasks.link")).toBeTruthy();
    expect(screen.getByText("records:tasks.create")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "records:tasks.unlink" }),
    ).toBeTruthy();
  });

  it("hides link, create and unlink on a closed record", () => {
    state.query = {
      isLoading: false,
      isError: false,
      data: { tasks: [linked] },
    };
    render(<RecordTasksPanel {...ref} closed />);
    expect(screen.queryByText("records:tasks.link")).toBeNull();
    expect(screen.queryByText("records:tasks.create")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "records:tasks.unlink" }),
    ).toBeNull();
    expect(screen.getByText("Check the fixture")).toBeTruthy();
  });

  it("drops the link hint from the empty state of a closed record", () => {
    state.query = { isLoading: false, isError: false, data: { tasks: [] } };
    render(<RecordTasksPanel {...ref} closed />);
    expect(screen.getByText("records:tasks.empty")).toBeTruthy();
    expect(screen.queryByText("records:tasks.emptyHint")).toBeNull();
  });
});
