import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasPlantTiles, PlantDashboard } from "./plant-dashboard";

const mocks = vi.hoisted(() => ({
  query: {} as Record<string, unknown>,
  refetch: vi.fn(),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, values?: { count?: number }) =>
      values?.count === undefined ? key : `${key} ${values.count}`,
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    search,
    className,
    ...rest
  }: {
    children?: ReactNode;
    to: string;
    search?: Record<string, string>;
    className?: string;
  }) => (
    <a
      href={`${to}?${new URLSearchParams(search).toString()}`}
      className={className}
      data-plant-tile={(rest as Record<string, string>)["data-plant-tile"]}
    >
      {children}
    </a>
  ),
}));
vi.mock("@/hooks/queries/home/use-plant-summary", () => ({
  default: () => mocks.query,
}));
vi.mock("@/hooks/queries/task-query/use-my-work-summary", () => ({
  useMyWorkSummary: () => ({
    isLoading: false,
    isUnavailable: false,
    summary: { counts: { assignedOpen: 4, overdue: 1 } },
  }),
}));

const NONE = {
  today: "2026-12-12",
  workOrders: null,
  machinesDown: null,
  stockBelow: null,
  openNcrs: null,
  salesToShip: null,
  deliveriesDue: null,
};

function tiles(container: HTMLElement) {
  return [...container.querySelectorAll("[data-plant-tile]")].map((node) =>
    node.getAttribute("data-plant-tile"),
  );
}

beforeEach(() => {
  mocks.query = { isPending: false, isError: false, data: NONE };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("PlantDashboard", () => {
  it("shows a skeleton while the counts load", () => {
    mocks.query = { isPending: true, isError: false, data: undefined };
    const { container } = render(<PlantDashboard workspaceId="ws-1" />);
    expect(
      container.querySelector('[data-plant-state="loading"]'),
    ).not.toBeNull();
  });

  it("offers a retry when the counts fail", () => {
    mocks.query = {
      isPending: false,
      isError: true,
      data: undefined,
      refetch: mocks.refetch,
    };
    render(<PlantDashboard workspaceId="ws-1" />);
    expect(screen.getByRole("alert").textContent).toContain(
      "home:plant.loadError",
    );
    fireEvent.click(screen.getByText("common:states.error.tryAgain"));
    expect(mocks.refetch).toHaveBeenCalled();
  });

  it("shows only the tiles the summary allows, in plant order", () => {
    mocks.query = {
      isPending: false,
      isError: false,
      data: {
        ...NONE,
        workOrders: { dueToday: 3, late: 2 },
        stockBelow: { count: 0 },
        salesToShip: { dueToday: 1, late: 0 },
      },
    };
    const { container } = render(<PlantDashboard workspaceId="ws-1" />);
    expect(tiles(container)).toEqual([
      "workOrders",
      "stockBelow",
      "salesToShip",
    ]);
    const orders = container.querySelector('[data-plant-tile="workOrders"]');
    expect(orders?.getAttribute("href")).toContain("tab=orders&status=late");
    expect(orders?.textContent).toContain("3");
    expect(orders?.textContent).toContain("home:plant.late 2");
    // Nothing below the reorder point: the calm line, not a zero.
    expect(
      container.querySelector('[data-plant-tile="stockBelow"]')?.textContent,
    ).toContain("home:plant.tiles.stock.calm");
    expect(
      container
        .querySelector('[data-plant-tile="salesToShip"]')
        ?.getAttribute("href"),
    ).toContain("status=to_ship");
  });

  it("adds the person's own work on the manufacturing home", () => {
    mocks.query = {
      isPending: false,
      isError: false,
      data: { ...NONE, openNcrs: { count: 2 } },
    };
    const { container } = render(
      <PlantDashboard workspaceId="ws-1" withMyWork />,
    );
    expect(tiles(container)).toEqual(["openNcrs", "myWork"]);
  });

  it("renders the empty state when no plant tile is allowed", () => {
    const { container, rerender } = render(
      <PlantDashboard workspaceId="ws-1" empty={<p>S empty</p>} />,
    );
    expect(screen.getByText("S empty")).toBeTruthy();
    expect(tiles(container)).toEqual([]);
    rerender(<PlantDashboard workspaceId="ws-1" />);
    expect(container.textContent).toBe("");
  });

  it("knows when a summary has a tile", () => {
    expect(hasPlantTiles(undefined)).toBe(false);
    expect(hasPlantTiles(NONE)).toBe(false);
    expect(hasPlantTiles({ ...NONE, machinesDown: { count: 0 } })).toBe(true);
  });
});
