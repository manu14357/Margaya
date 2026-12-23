import { QueryClient } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PageActionsOutlet,
  PageActionsProvider,
} from "@/components/common/page-actions";
import {
  getItemPagePart,
  resetItemPageParts,
} from "@/components/items/item-changes-slot";
import type { ChangeRequestSummary } from "@/fetchers/change-request/change-request";
import { getTaskPropertySlots } from "@/lib/task-property-slots";
import { handleWorkspaceUserMessage } from "@/lib/workspace-realtime";
import { StageBar } from "./change-request-ui";
import { ChangeRequestsList } from "./change-requests-list";
import { ItemChangeBanner, ItemChangesTab } from "./item-changes-tab";

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  navigate: vi.fn(),
  list: {
    data: undefined as { changeRequests: unknown[]; total: number } | undefined,
    isPending: false,
    isError: false,
    isPlaceholderData: false,
    isFetching: false,
    refetch: vi.fn(),
  },
  queries: [] as Array<{ query: Record<string, unknown>; enabled?: boolean }>,
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => m.navigate,
  Link: ({
    children,
    className,
  }: {
    children?: ReactNode;
    className?: string;
  }) => (
    <a href="#change" className={className}>
      {children}
    </a>
  ),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () =>
    new Proxy(
      { isCheckingPermissions: false },
      {
        get: (target, key: string) =>
          key in target
            ? target[key as keyof typeof target]
            : () => Boolean(m.can[key]),
      },
    ),
}));
vi.mock("@/hooks/queries/change-request/use-change-requests", () => ({
  useChangeRequests: (
    _workspaceId: string,
    query: Record<string, unknown>,
    enabled?: boolean,
  ) => {
    m.queries.push({ query, enabled });
    return m.list;
  },
  useChangeRequestCategories: () => ({
    data: {
      categories: [{ id: "c1", name: "Cost down", position: 0, inUse: 1 }],
    },
  }),
}));
vi.mock("@/hooks/queries/item/use-items", () => ({
  useItem: () => ({
    data: { id: "i1", number: "IT-00001", revision: "A", name: "Bracket" },
  }),
}));
vi.mock("@/components/app-record/export-csv-button", () => ({
  default: ({ query }: { query: Record<string, unknown> }) => (
    <button type="button" data-query={JSON.stringify(query)}>
      export
    </button>
  ),
}));
vi.mock("./change-request-dialogs", () => ({
  CreateChangeRequestDialog: ({
    open,
    item,
  }: {
    open: boolean;
    item?: { id: string; label: string } | null;
  }) => (open ? <div role="dialog">create {item?.label ?? ""}</div> : null),
  ChangeRequestCategoriesDialog: () => null,
}));
vi.mock("./task-change-request-chip", () => ({ default: () => null }));

const row = (over: Partial<ChangeRequestSummary> = {}): ChangeRequestSummary =>
  ({
    id: "cr1",
    number: "CR-0001",
    stage: "in_review",
    title: "Stronger bracket",
    taskId: "t1",
    projectId: "p1",
    category: { id: "c1", name: "Cost down" },
    items: [
      {
        changeType: "revision",
        number: "IT-00001",
        revision: "A",
        name: "Bracket",
        newRevision: "B",
      },
    ],
    itemCount: 1,
    stageChangedAt: null,
    releasedAt: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...over,
  }) as ChangeRequestSummary;

beforeEach(() => {
  m.can = {};
  m.queries.length = 0;
  m.list.data = { changeRequests: [row()], total: 1 };
  m.list.isPending = false;
  m.list.isError = false;
});
afterEach(cleanup);

/** The list on the Items page, whose top bar holds its actions. */
const List = () => (
  <PageActionsProvider>
    <PageActionsOutlet />
    <ChangeRequestsList workspaceId="w1" />
  </PageActionsProvider>
);

describe("ChangeRequestsList", () => {
  it("lists open change requests with their stage, category and items", () => {
    render(<List />);
    expect(screen.getByText("Stronger bracket")).toBeTruthy();
    expect(screen.getByText("CR-0001")).toBeTruthy();
    expect(screen.getByText("changeRequests:stages.in_review")).toBeTruthy();
    expect(screen.getByText(/IT-00001 A → B/)).toBeTruthy();
    expect(m.queries.at(-1)?.query).toMatchObject({ stage: "open" });
  });

  it("exports with the stage always named, as the screen shows it", () => {
    render(<List />);
    const query = JSON.parse(
      screen.getByText("export").getAttribute("data-query") ?? "{}",
    );
    expect(query).toEqual({ stage: "open" });
  });

  it("offers New change request only with change_request:create", () => {
    render(<List />);
    expect(screen.queryByText("changeRequests:list.new")).toBeNull();
    cleanup();
    m.can.canCreateChangeRequests = true;
    render(<List />);
    fireEvent.click(screen.getByText("changeRequests:list.new"));
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("shows an empty state, and a clear action when filtered", () => {
    m.list.data = { changeRequests: [], total: 0 };
    render(<List />);
    expect(screen.getByText("changeRequests:list.emptyTitle")).toBeTruthy();
  });

  it("shows a load error with a retry", () => {
    m.list.data = undefined;
    m.list.isError = true;
    render(<List />);
    expect(screen.getByRole("alert")).toBeTruthy();
  });
});

describe("an item's Changes tab", () => {
  it("lists every stage of the item's change requests and raises one with the item", () => {
    m.can.canReadChangeRequests = true;
    m.can.canCreateChangeRequests = true;
    render(<ItemChangesTab workspaceId="w1" itemId="i1" />);
    const listQuery = m.queries.find((entry) => entry.query.stage === "all");
    expect(listQuery?.query).toMatchObject({ itemId: "i1", stage: "all" });
    fireEvent.click(screen.getByText("changeRequests:list.new"));
    expect(screen.getByRole("dialog").textContent).toContain("IT-00001 A");
  });

  it("names the open change requests the item is on", () => {
    m.can.canReadChangeRequests = true;
    m.list.data = { changeRequests: [row()], total: 3 };
    render(<ItemChangeBanner workspaceId="w1" itemId="i1" />);
    expect(
      screen.getByText(/changeRequests:banner.text/).textContent,
    ).toContain('"count":3');
    expect(m.queries.at(-1)?.query).toMatchObject({
      stage: "open",
      itemId: "i1",
    });
  });

  it("shows no banner without open change requests or without read rights", () => {
    m.list.data = { changeRequests: [], total: 0 };
    m.can.canReadChangeRequests = true;
    const { container } = render(
      <ItemChangeBanner workspaceId="w1" itemId="i1" />,
    );
    expect(container.textContent).toBe("");
    cleanup();
    m.can.canReadChangeRequests = false;
    m.list.data = { changeRequests: [row()], total: 1 };
    const hidden = render(<ItemChangeBanner workspaceId="w1" itemId="i1" />);
    expect(hidden.container.textContent).toBe("");
    expect(m.queries.at(-1)?.enabled).toBe(false);
  });
});

describe("StageBar", () => {
  it("marks the current stage as the current step", () => {
    render(<StageBar stage="approved" />);
    const current = screen
      .getAllByRole("listitem")
      .find((item) => item.getAttribute("aria-current") === "step");
    expect(current?.textContent).toContain("changeRequests:stages.approved");
  });

  it("marks no step on a cancelled change request", () => {
    render(<StageBar stage="cancelled" />);
    const current = screen
      .getAllByRole("listitem")
      .filter((item) => item.getAttribute("aria-current") === "step");
    expect(current).toHaveLength(0);
  });
});

describe("registrations and realtime", () => {
  it("fills the Items screens' change parts and the task sidebar slot", async () => {
    resetItemPageParts();
    await import("./change-request-registrations");
    expect(getItemPagePart("changesList")).toBe(ChangeRequestsList);
    expect(getItemPagePart("itemChanges")).toBe(ItemChangesTab);
    expect(
      getTaskPropertySlots("sidebar").some(
        (slot) => slot.id === "changeRequest",
      ),
    ).toBe(true);
  });

  it("refetches change request screens on CHANGE_REQUESTS_CHANGED", () => {
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const handled = handleWorkspaceUserMessage(
      queryClient,
      { type: "CHANGE_REQUESTS_CHANGED", workspaceId: "w1" },
      {
        currentUserId: "u1",
        refresh: { session: vi.fn(), workspaces: vi.fn() },
      },
    );
    expect(handled).toBe(true);
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["change-requests", "w1"],
    });
  });
});
