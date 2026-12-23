import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type Task from "@/types/task";
import TaskLabelsPopover from "./task-labels-popover";

const mocks = vi.hoisted(() => ({ canUpdate: false }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("@/hooks/mutations/label/use-attach-label-to-task", () => ({
  default: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@/hooks/mutations/label/use-create-label", () => ({
  default: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@/hooks/mutations/label/use-detach-label-from-task", () => ({
  default: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@/hooks/queries/label/use-get-labels-by-task", () => ({
  default: () => ({ data: [] }),
}));
vi.mock("@/hooks/queries/label/use-get-labels-by-workspace", () => ({
  default: () => ({ data: [] }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canCreateLabels: () => mocks.canUpdate,
    canUpdateLabels: () => mocks.canUpdate,
  }),
}));

const task = { id: "task-1", projectId: "project-1" } as Task;

const renderTrigger = (hideWhenReadOnly?: boolean) =>
  render(
    <TaskLabelsPopover
      task={task}
      workspaceId="ws-1"
      hideWhenReadOnly={hideWhenReadOnly}
    >
      <button type="button" aria-label="Add label" />
    </TaskLabelsPopover>,
  );

afterEach(() => {
  cleanup();
});

describe("TaskLabelsPopover", () => {
  it("hides an add-only trigger from people who cannot label tasks", () => {
    mocks.canUpdate = false;
    renderTrigger(true);
    expect(screen.queryByRole("button", { name: "Add label" })).toBeNull();
  });

  it("still shows a trigger that carries the task's labels to read-only people", () => {
    mocks.canUpdate = false;
    renderTrigger();
    expect(
      screen.getByRole("button", { name: "Add label" }),
    ).toBeInTheDocument();
  });

  it("keeps the add trigger for people who can label tasks", () => {
    mocks.canUpdate = true;
    renderTrigger(true);
    expect(
      screen.getByRole("button", { name: "Add label" }),
    ).toBeInTheDocument();
  });
});
