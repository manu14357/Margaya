import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type Task from "@/types/task";
import TaskFloorActions from "./task-floor-actions";

const state = vi.hoisted(() => ({
  canUpdate: true,
  canAssign: true,
  updateAssignees: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      values?.status ? `${key}:${values.status}` : key,
  }),
}));

vi.mock("@/components/providers/auth-provider/hooks/use-auth", () => ({
  default: () => ({ user: { id: "me" } }),
}));

vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canUpdateTasks: () => state.canUpdate,
    canAssignTasks: () => state.canAssign,
  }),
}));

vi.mock("@/hooks/queries/column/use-get-columns", () => ({
  useGetColumns: () => ({
    data: [{ id: "c1", slug: "to-do", name: "Ready", icon: null }],
    isLoading: false,
    isError: false,
  }),
}));

vi.mock("@/hooks/mutations/task/use-update-task-status", () => ({
  useUpdateTaskStatus: () => ({ mutateAsync: vi.fn() }),
}));

vi.mock("@/hooks/mutations/task/use-update-task-assignees", () => ({
  useUpdateTaskAssignees: () => ({
    mutateAsync: state.updateAssignees,
    isPending: false,
  }),
}));

vi.mock("@/hooks/use-numbered-shortcuts", () => ({
  useNumberedShortcuts: vi.fn(),
}));

const task: Task = {
  id: "task-1",
  title: "Jammed conveyor",
  number: 4,
  description: null,
  status: "to-do",
  priority: null,
  startDate: null,
  dueDate: null,
  position: 1,
  createdAt: "2026-12-01T00:00:00.000Z",
  userId: null,
  assigneeId: null,
  assigneeName: null,
  projectId: "project-1",
};

function renderActions(overrides: Partial<Task> = {}) {
  const onComment = vi.fn();
  const onPhotos = vi.fn();
  render(
    <TaskFloorActions
      task={{ ...task, ...overrides }}
      workspaceId="ws-1"
      onComment={onComment}
      onPhotos={onPhotos}
    />,
  );
  return { onComment, onPhotos };
}

beforeEach(() => {
  state.canUpdate = true;
  state.canAssign = true;
  state.updateAssignees.mockReset().mockResolvedValue({});
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("TaskFloorActions", () => {
  it("shows the four quick actions as large visible buttons", () => {
    renderActions();
    for (const name of [
      "tasks:floorActions.status:Ready",
      "tasks:floorActions.assignToMe",
      "tasks:floorActions.comment",
      "tasks:floorActions.photo",
    ]) {
      const button = screen.getByRole("button", { name });
      expect(button).toBeVisible();
      expect(button.className).toContain("h-12");
    }
  });

  it("opens the status picker", async () => {
    renderActions();
    fireEvent.click(
      screen.getByRole("button", { name: "tasks:floorActions.status:Ready" }),
    );
    expect(await screen.findByRole("button", { name: /^Ready/ })).toBeVisible();
  });

  it("assigns the task to the signed-in person", () => {
    renderActions();
    fireEvent.click(
      screen.getByRole("button", { name: "tasks:floorActions.assignToMe" }),
    );
    expect(state.updateAssignees).toHaveBeenCalledWith({
      taskId: "task-1",
      projectId: "project-1",
      workspaceId: "ws-1",
      add: ["me"],
    });
  });

  it("says when the task is already yours", () => {
    renderActions({ assigneeIds: ["me"] } as Partial<Task>);
    expect(
      screen.getByRole("button", { name: "tasks:floorActions.assignedToYou" }),
    ).toBeDisabled();
  });

  it("focuses the comment and passes camera photos to the attachments", () => {
    const { onComment, onPhotos } = renderActions();
    fireEvent.click(
      screen.getByRole("button", { name: "tasks:floorActions.comment" }),
    );
    expect(onComment).toHaveBeenCalledOnce();

    const input = screen.getByTestId("floor-photo-input") as HTMLInputElement;
    expect(input.accept).toBe("image/*");
    expect(input.getAttribute("capture")).toBe("environment");
    const photo = new File(["x"], "line-3.jpg", { type: "image/jpeg" });
    fireEvent.change(input, { target: { files: [photo] } });
    expect(onPhotos).toHaveBeenCalledWith([photo]);
  });

  it("offers only what the person may do", () => {
    state.canUpdate = false;
    renderActions();
    expect(
      screen.getByRole("button", { name: "tasks:floorActions.assignToMe" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "tasks:floorActions.comment" }),
    ).toBeNull();
    expect(screen.queryByTestId("floor-photo-input")).toBeNull();

    cleanup();
    state.canAssign = false;
    renderActions();
    expect(screen.queryByRole("region")).toBeNull();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});
