import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FloorOperatorsSection } from "./floor-operators-section";

const { state, resetPin, setActive, remove } = vi.hoisted(() => ({
  state: {
    canManage: true,
    checking: false,
    query: {} as { data?: unknown; isLoading: boolean; isError: boolean },
  },
  resetPin: vi.fn(),
  setActive: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canManageTeam: () => state.canManage,
    isCheckingPermissions: state.checking,
    role: "owner",
  }),
}));
vi.mock("@/hooks/queries/floor-operator/use-floor-operators", () => ({
  useFloorOperators: () => state.query,
}));
vi.mock("@/hooks/mutations/floor-operator/use-floor-operator-mutations", () => {
  const mutation = (fn: (input: unknown) => unknown) => ({
    mutateAsync: fn,
    isPending: false,
  });
  return {
    useResetFloorOperatorPin: () => mutation(resetPin),
    useSetFloorOperatorActive: () => mutation(setActive),
    useRemoveFloorOperator: () => mutation(remove),
    useCreateFloorOperator: () => mutation(vi.fn()),
    useUpdateFloorOperator: () => mutation(vi.fn()),
  };
});
vi.mock("@/hooks/queries/workspace/use-grantable-roles", () => ({
  default: () => ({ roles: ["viewer", "member", "admin"], isLoading: false }),
}));
vi.mock("@/lib/format", () => ({
  formatDateMedium: (date: Date) => date.toISOString().slice(0, 10),
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const otto = {
  id: "op1",
  name: "Otto Operator",
  role: "member",
  active: true,
  hasPin: true,
  hasBadge: false,
  createdAt: "2026-12-01T08:00:00.000Z",
  deactivatedAt: null,
  pinUpdatedAt: "2026-12-01T08:00:00.000Z",
};

describe("FloorOperatorsSection", () => {
  afterEach(() => {
    cleanup();
    resetPin.mockReset();
    setActive.mockReset();
    remove.mockReset();
    state.canManage = true;
    state.checking = false;
  });

  it("shows nothing to someone who can't manage members", () => {
    state.canManage = false;
    state.query = { isLoading: false, isError: false };
    const { container } = render(
      <FloorOperatorsSection workspaceId="w1" devicesEnabled />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("has loading, error and empty states", () => {
    state.query = { isLoading: true, isError: false };
    const { rerender } = render(
      <FloorOperatorsSection workspaceId="w1" devicesEnabled />,
    );
    expect(document.querySelector("[aria-busy='true']")).not.toBeNull();

    state.query = { isLoading: false, isError: true };
    rerender(<FloorOperatorsSection workspaceId="w1" devicesEnabled />);
    expect(screen.getByText("floorOperators:list.loadError")).toBeTruthy();

    state.query = {
      isLoading: false,
      isError: false,
      data: { operators: [] },
    };
    rerender(<FloorOperatorsSection workspaceId="w1" devicesEnabled />);
    expect(screen.getByText("floorOperators:list.emptyTitle")).toBeTruthy();
  });

  it("lists operators with their state and deactivates one", async () => {
    state.query = {
      isLoading: false,
      isError: false,
      data: { operators: [otto] },
    };
    setActive.mockResolvedValue({ ...otto, active: false });
    render(<FloorOperatorsSection workspaceId="w1" devicesEnabled={false} />);
    expect(screen.getByText("Otto Operator")).toBeTruthy();
    expect(screen.getByText("floorOperators:status.active")).toBeTruthy();
    expect(screen.getByText("floorOperators:list.offNote")).toBeTruthy();

    // Edit, deactivate and remove sit in the row's "…" menu.
    fireEvent.click(
      screen.getByRole("button", { name: "settings:table.actionsFor" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "floorOperators:actions.deactivate",
      }),
    );
    expect(setActive).toHaveBeenCalledWith({
      workspaceId: "w1",
      userId: "op1",
      active: false,
    });
  });

  it("shows a reactivate action for a deactivated operator", async () => {
    state.query = {
      isLoading: false,
      isError: false,
      data: {
        operators: [
          { ...otto, active: false, deactivatedAt: "2026-12-02T08:00:00Z" },
        ],
      },
    };
    render(<FloorOperatorsSection workspaceId="w1" devicesEnabled />);
    expect(screen.getByText("floorOperators:status.deactivated")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "settings:table.actionsFor" }),
    );
    expect(
      await screen.findByRole("menuitem", {
        name: "floorOperators:actions.reactivate",
      }),
    ).toBeTruthy();
  });
});
