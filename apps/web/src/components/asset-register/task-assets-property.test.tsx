import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TaskAssetsProperty, { TaskAssetOptions } from "./task-assets-property";

const state = vi.hoisted(() => ({
  items: [] as Record<string, unknown>[],
  isLoading: false,
  isError: false,
  canEdit: true,
}));

vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canReadAssets: () => true,
    canUpdateAssets: () => state.canEdit,
    canUpdateTasks: () => state.canEdit,
  }),
}));
vi.mock("@/hooks/mutations/asset-register/use-asset-mutations", () => ({
  useSetTaskAssets: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options?.name ? `${key}:${options.name}` : key,
  }),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...props }: { children: ReactNode }) => (
    <a
      href="/asset"
      aria-label={(props as { "aria-label"?: string })["aria-label"]}
    >
      {children}
    </a>
  ),
}));

vi.mock("@/hooks/queries/asset-register/use-assets", () => ({
  useAssets: () => ({
    data: { items: state.items, truncated: false },
    isLoading: state.isLoading,
    isError: state.isError,
  }),
  useTaskAssets: () => ({ data: [] }),
}));

const item = (
  id: string,
  code: string,
  name: string,
  extra: Record<string, unknown> = {},
) => ({
  id,
  code,
  name,
  kind: "asset",
  status: "in_service",
  parentId: null,
  ...extra,
});

afterEach(() => {
  cleanup();
  state.items = [];
  state.isLoading = false;
  state.isError = false;
  state.canEdit = true;
});

describe("TaskAssetsProperty", () => {
  const task = { id: "t1", projectId: "p1" } as Parameters<
    typeof TaskAssetsProperty
  >[0]["task"];

  it("offers to add an asset to someone who may", () => {
    render(
      <TaskAssetsProperty
        task={task}
        layout="stack"
        workspaceId="w1"
        projectId="p1"
      />,
    );
    expect(screen.getByText("assets:picker.add")).toBeInTheDocument();
  });

  it("shows None, not an offer, to a reader who can't link assets", () => {
    state.canEdit = false;
    render(
      <TaskAssetsProperty
        task={task}
        layout="stack"
        workspaceId="w1"
        projectId="p1"
      />,
    );
    expect(screen.getByText("assets:picker.noneLinked")).toBeInTheDocument();
    expect(screen.queryByText("assets:picker.add")).toBeNull();
  });
});

describe("TaskAssetOptions", () => {
  it("lists linked items apart, hides retired ones and links on click", () => {
    state.items = [
      item("a1", "PR-04", "Press 4"),
      item("a2", "FL-07", "Forklift 7"),
      item("a3", "OLD-1", "Old press", { status: "retired" }),
    ];
    const onToggle = vi.fn();
    render(
      <TaskAssetOptions
        workspaceId="w1"
        projectId="p1"
        linked={[
          {
            id: "a1",
            code: "PR-04",
            name: "Press 4",
            kind: "asset",
            status: "in_service",
            parentId: null,
          },
        ]}
        pending={false}
        onToggle={onToggle}
      />,
    );

    expect(screen.getByText("assets:picker.linked")).toBeInTheDocument();
    expect(screen.queryByText("Old press")).not.toBeInTheDocument();
    // The linked press shows once, under "Linked".
    expect(screen.getAllByText("Press 4")).toHaveLength(1);

    fireEvent.click(screen.getByText("Forklift 7"));
    expect(onToggle).toHaveBeenCalledWith(
      expect.objectContaining({ id: "a2", code: "FL-07" }),
      true,
    );

    fireEvent.click(screen.getByTitle("assets:picker.unlink:Press 4"));
    expect(onToggle).toHaveBeenCalledWith(
      expect.objectContaining({ id: "a1" }),
      false,
    );
  });

  it("filters by code or name", () => {
    state.items = [
      item("a1", "PR-04", "Press 4"),
      item("a2", "FL-07", "Forklift 7"),
    ];
    render(
      <TaskAssetOptions
        workspaceId="w1"
        projectId="p1"
        linked={[]}
        pending={false}
        onToggle={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("assets:picker.search"), {
      target: { value: "fl-0" },
    });
    expect(screen.getByText("Forklift 7")).toBeInTheDocument();
    expect(screen.queryByText("Press 4")).not.toBeInTheDocument();
  });

  it("stops adding at the per-task limit", () => {
    state.items = [item("new", "NEW", "New one")];
    const linked = Array.from({ length: 20 }, (_, index) => ({
      id: `l${index}`,
      code: `L${index}`,
      name: `Linked ${index}`,
      kind: "asset" as const,
      status: "in_service" as const,
      parentId: null,
    }));
    render(
      <TaskAssetOptions
        workspaceId="w1"
        projectId="p1"
        linked={linked}
        pending={false}
        onToggle={vi.fn()}
      />,
    );
    expect(screen.getByText("New one").closest("button")).toBeDisabled();
    expect(screen.getByText("assets:picker.full")).toBeInTheDocument();
  });

  it("says when the register could not load", () => {
    state.isError = true;
    render(
      <TaskAssetOptions
        workspaceId="w1"
        projectId="p1"
        linked={[]}
        pending={false}
        onToggle={vi.fn()}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "assets:picker.loadError",
    );
  });
});
