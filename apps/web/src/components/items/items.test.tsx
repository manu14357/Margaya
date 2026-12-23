import { QueryClient } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  destinationPath,
  resolveDestination,
} from "@/components/common/shell-destinations";
import { ModulePanel } from "@/components/context-panel/module-panel";
import { SidebarProvider } from "@/components/ui/sidebar";
import type { ItemDetail, ItemSummary } from "@/fetchers/item/item";
import { handleWorkspaceUserMessage } from "@/lib/workspace-realtime";
import { useOfferedTrackings } from "./item-labels";
import { itemPath, itemQrLabels } from "./item-labels-dialog";
import { useDescribeItemProblem } from "./item-problems";
import {
  ItemDescription,
  ItemPropertiesPanel,
  ItemTitle,
} from "./item-properties-panel";
import { ItemsList } from "./items-list";
import {
  type ItemListFilters,
  readItemListFilters,
} from "./items-list-filters";

const m = vi.hoisted(() => ({
  pathname: "/dashboard/workspace/w1/items",
  search: {} as Record<string, unknown>,
  can: {} as Record<string, boolean>,
  navigate: vi.fn(),
  items: {
    data: undefined as
      | { items: unknown[]; nextCursor: string | null }
      | undefined,
    isPending: false,
    isError: false,
    isPlaceholderData: false,
    isFetching: false,
    refetch: vi.fn(),
  },
  lastQuery: undefined as unknown,
  update: vi.fn(),
  apps: [] as string[],
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => m.navigate,
  useLocation: ({ select }: { select: (location: object) => unknown }) =>
    select({ pathname: m.pathname, search: m.search }),
  Link: ({
    children,
    className,
    "data-slot": slot,
  }: {
    children?: ReactNode;
    className?: string;
    "data-slot"?: string;
  }) => (
    <a href="#item" className={className} data-slot={slot}>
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
          key in target ? target[key as keyof typeof target] : () => m.can[key],
      },
    ),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    isEnabled: (key: string) => m.apps.includes(key),
  }),
}));
vi.mock("@/components/common/customize-sidebar-dialog", () => ({
  useCustomizeSidebarDialog: (
    select: (state: { setOpen: () => void }) => unknown,
  ) => select({ setOpen: vi.fn() }),
}));
vi.mock("@/lib/shared-device", () => ({ useSharedDeviceMode: () => false }));
vi.mock("@/hooks/queries/item/use-items", () => ({
  itemKeys: { all: (workspaceId: string) => ["items", workspaceId] },
  useItems: (_workspaceId: string, query: unknown) => {
    m.lastQuery = query;
    return m.items;
  },
  useItemCategories: () => ({
    data: { categories: [{ id: "c1", name: "Brackets" }] },
  }),
}));
vi.mock("@/hooks/queries/unit/use-units", () => ({
  useUnits: () => ({ data: { units: [] } }),
}));
vi.mock("@/hooks/mutations/item/use-item-mutations", () => ({
  useUpdateItem: () => ({
    isPending: false,
    variables: undefined,
    mutateAsync: m.update,
  }),
}));
vi.mock("@/components/app-record/export-csv-button", () => ({
  default: () => <button type="button">export</button>,
}));
vi.mock("./bulk-update-dialog", () => ({ BulkUpdateDialog: () => null }));
vi.mock("./item-labels-dialog", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ItemLabelsDialog: () => null,
}));

const summary = (over: Partial<ItemSummary> = {}): ItemSummary =>
  ({
    id: "i1",
    number: "IT-00001",
    revision: "",
    isCurrentRevision: true,
    kind: "part",
    name: "Bracket",
    supply: "make",
    tracking: "none",
    active: true,
    revisionStatus: "released",
    thumbnailFileId: null,
    picture: null,
    fromChange: false,
    superseded: false,
    unit: { id: "u1", code: "EA", name: "Each" },
    category: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...over,
  }) as ItemSummary;

/** The list with its filters in state, as the address holds them. */
function List({
  initial = {},
  onCreate,
}: {
  initial?: ItemListFilters;
  onCreate?: () => void;
}) {
  const [filters, setFilters] = useState<ItemListFilters>(initial);
  return (
    <ItemsList
      workspaceId="w1"
      filters={filters}
      onFiltersChange={setFilters}
      onCreate={onCreate}
      canBulkEdit
    />
  );
}

beforeEach(() => {
  m.update.mockResolvedValue({});
  m.pathname = "/dashboard/workspace/w1/items";
  m.search = {};
  m.can = { canReadItems: true, canReadChangeRequests: false };
  m.items = {
    data: { items: [], nextCursor: null },
    isPending: false,
    isError: false,
    isPlaceholderData: false,
    isFetching: false,
    refetch: vi.fn(),
  };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Items in the shell", () => {
  it("is a destination of its own", () => {
    expect(resolveDestination("/dashboard/workspace/w1/items")).toBe("items");
    expect(resolveDestination("/dashboard/workspace/w1/items/item/i1")).toBe(
      "items",
    );
    expect(destinationPath("items", "w1")).toBe(
      "/dashboard/workspace/w1/items",
    );
  });

  it("lists the sections the role allows, and marks an item's section", () => {
    m.pathname = "/dashboard/workspace/w1/items/item/i1";
    render(
      <SidebarProvider>
        <ModulePanel module="items" workspaceId="w1" />
      </SidebarProvider>,
    );
    const labels = screen.getAllByRole("button").map((b) => b.textContent);
    expect(labels).toContain("items:tabs.items");
    expect(labels).toContain("items:tabs.categories");
    // Changes needs change_request:read; Settings needs item_settings:manage.
    expect(labels).not.toContain("items:tabs.changes");
    expect(labels).not.toContain("items:tabs.settings");
    expect(document.querySelector("[data-active='true']")?.textContent).toBe(
      "items:tabs.items",
    );
  });

  it("refreshes every Items query on the ITEMS_CHANGED hint", () => {
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const handled = handleWorkspaceUserMessage(
      queryClient,
      { type: "ITEMS_CHANGED", workspaceId: "w1" },
      {
        currentUserId: "u1",
        refresh: { session: vi.fn(), workspaces: vi.fn() },
      },
    );
    expect(handled).toBe(true);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["items", "w1"] });
  });
});

describe("the item list", () => {
  it("shows the empty state with a first action", () => {
    const create = vi.fn();
    render(<List onCreate={create} />);
    expect(screen.getByText("items:list.emptyTitle")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /items:list.new/ }));
    expect(create).toHaveBeenCalled();
  });

  it("offers Clear filters when a search finds nothing", async () => {
    vi.useFakeTimers();
    render(<List />);
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "nothing" },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    vi.useRealTimers();
    expect(m.lastQuery).toEqual({ q: "nothing" });
    expect(screen.getByText("items:list.emptyFilteredTitle")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "items:list.clearFilters" }),
    );
    expect(screen.getByText("items:list.emptyTitle")).toBeTruthy();
  });

  it("shows each item's picture once one has any", () => {
    const rows = [summary(), summary({ id: "i2", number: "IT-00002" })];
    const pictures = () => [
      ...document.querySelectorAll("[data-slot=item-row-picture]"),
    ];
    m.items = { ...m.items, data: { items: rows, nextCursor: null } };
    const { unmount } = render(<List />);
    expect(pictures()).toHaveLength(0);
    unmount();

    m.items = {
      ...m.items,
      data: {
        items: [
          summary({ picture: { fileId: "f1", source: "model" } }),
          summary({ id: "i2", picture: { fileId: "f2", source: "thumbnail" } }),
          summary({ id: "i3" }),
        ],
        nextCursor: null,
      },
    };
    render(<List />);
    expect(pictures()).toHaveLength(3);
    const images = [...document.querySelectorAll("img")];
    expect(images.map((image) => image.getAttribute("src"))).toEqual([
      expect.stringMatching(/\/record-files\/f1\/poster$/),
      expect.stringMatching(/\/record-files\/f2$/),
    ]);
    // A picture that can't be loaded gives way to the blank one.
    fireEvent.error(images[0] as HTMLImageElement);
    expect(document.querySelectorAll("img")).toHaveLength(1);
    expect(pictures()).toHaveLength(3);
  });

  it("starts from the filters in the address", () => {
    render(<List initial={{ q: "brack", category: "c1", active: "all" }} />);
    expect(m.lastQuery).toEqual({
      q: "brack",
      categoryId: "c1",
      active: "all",
    });
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe(
      "brack",
    );
  });

  it("reads only filters it knows from an address", () => {
    expect(
      readItemListFilters({
        q: 1042,
        kind: "part",
        supply: "steal",
        status: "released",
        active: "active",
        category: "",
      }),
    ).toEqual({
      q: "1042",
      kind: "part",
      category: undefined,
      supply: undefined,
      status: "released",
      active: undefined,
    });
  });

  it("shows a skeleton while loading and a retry after an error", () => {
    m.items = { ...m.items, data: undefined, isPending: true };
    const { unmount } = render(<List />);
    expect(screen.getByRole("status")).toBeTruthy();
    unmount();
    m.items = { ...m.items, isPending: false, isError: true };
    render(<List />);
    fireEvent.click(screen.getByRole("button", { name: "items:states.retry" }));
    expect(m.items.refetch).toHaveBeenCalled();
  });

  it("lists rows with their status and offers bulk actions for a selection", () => {
    m.items = {
      ...m.items,
      data: {
        items: [
          summary(),
          summary({
            id: "i2",
            number: "IT-00002",
            revision: "B",
            name: "Plate",
            active: false,
          }),
        ],
        nextCursor: null,
      },
    };
    render(<List />);
    expect(screen.getByText("Bracket", { selector: "span" })).toBeTruthy();
    expect(screen.getAllByText("items:status.released")).toHaveLength(2);
    expect(screen.getByText("items:flags.inactive")).toBeTruthy();
    expect(screen.queryByText("items:bulk.open")).toBeNull();
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: 'items:list.selectItem {"number":"IT-00002"}',
      }),
    );
    expect(screen.getByText("items:bulk.open")).toBeTruthy();
    expect(screen.getByText("items:labels.open")).toBeTruthy();
  });
});

describe("an item's details", () => {
  const item = (over: Partial<ItemDetail> = {}) =>
    ({
      ...summary(),
      description: null,
      externalRef: "DWG-7",
      externalUrl: null,
      createdBy: null,
      releasedAt: null,
      releasedBy: null,
      engineeringLocked: false,
      ...over,
    }) as ItemDetail;
  const change = (field: string) =>
    new RegExp(
      `items:item.changeValue ${JSON.stringify({ label: field }).replace(/[{}]/g, "\\$&")}`,
    );

  it("saves a text when Enter is pressed, and only when it changed", () => {
    render(<ItemTitle workspaceId="w1" item={item()} />);
    const open = () =>
      fireEvent.click(
        screen.getByRole("button", { name: change("items:fields.name") }),
      );
    open();
    const field = () =>
      screen.getByRole("textbox", { name: "items:fields.name" });
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(m.update).not.toHaveBeenCalled();
    open();
    fireEvent.change(field(), { target: { value: " Bracket, left " } });
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(m.update).toHaveBeenCalledTimes(1);
    expect(m.update.mock.calls[0]?.[0]).toEqual({
      name: "Bracket, left",
      acknowledgedWarnings: [],
    });
  });

  it("gives up on Escape, never saves an empty name, and clears a reference", () => {
    render(
      <>
        <ItemTitle workspaceId="w1" item={item()} />
        <ItemPropertiesPanel workspaceId="w1" item={item()} canEdit />
      </>,
    );
    const edit = (field: string, value: string, key: string) => {
      fireEvent.click(screen.getByRole("button", { name: change(field) }));
      const input = screen.getByRole("textbox", { name: field });
      fireEvent.change(input, { target: { value } });
      fireEvent.keyDown(input, { key });
    };
    edit("items:fields.name", "Other", "Escape");
    edit("items:fields.name", "  ", "Enter");
    expect(m.update).not.toHaveBeenCalled();
    edit("items:fields.externalRef", "", "Enter");
    expect(m.update.mock.calls[0]?.[0]).toMatchObject({ externalRef: null });
  });

  it("asks for a web link and keeps the field open until it is one", () => {
    render(<ItemPropertiesPanel workspaceId="w1" item={item()} canEdit />);
    fireEvent.click(
      screen.getByRole("button", { name: change("items:fields.externalUrl") }),
    );
    const input = screen.getByRole("textbox", {
      name: "items:fields.externalUrl",
    });
    fireEvent.change(input, { target: { value: "javascript:alert(1)" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("alert").textContent).toBe(
      "items:item.linkInvalid",
    );
    expect(m.update).not.toHaveBeenCalled();
  });

  it("locks unit, supply and tracking of a released revision with a reason", () => {
    render(
      <ItemPropertiesPanel
        workspaceId="w1"
        item={item({ engineeringLocked: true })}
        canEdit
      />,
    );
    expect(
      screen.getAllByRole("img", { name: "items:item.locked" }),
    ).toHaveLength(3);
    expect(screen.getByText("items:item.engineeringLocked")).toBeTruthy();
    // Category is descriptive: it stays open to change.
    expect(screen.getAllByRole("combobox")).toHaveLength(1);
  });

  it("offers batches and serial numbers only while Lots is on", () => {
    const offered = () => {
      const { result } = renderHook(() => useOfferedTrackings("w1"));
      return result.current;
    };
    expect(offered()).toEqual(["none", "quantity"]);
    m.apps = ["lots"];
    expect(offered()).toContain("batch");
    expect(offered()).toContain("serial");
    m.apps = [];
  });

  it("waits with Active for the change request that made the part", () => {
    render(
      <ItemPropertiesPanel
        workspaceId="w1"
        item={item({
          fromChange: true,
          active: false,
          revisionStatus: "draft",
        })}
        canEdit
      />,
    );
    expect(screen.getByText("items:item.activeWithChange")).toBeTruthy();
  });

  it("only shows values to people who can't edit", () => {
    render(
      <>
        <ItemPropertiesPanel
          workspaceId="w1"
          item={item({ externalUrl: "https://example.test/part" })}
          canEdit={false}
        />
        <ItemDescription workspaceId="w1" item={item()} canEdit={false} />
      </>,
    );
    expect(screen.queryAllByRole("combobox")).toHaveLength(0);
    expect(screen.queryAllByRole("switch")).toHaveLength(0);
    expect(screen.queryByText("items:fields.description")).toBeNull();
    expect(screen.getByText("DWG-7")).toBeTruthy();
  });
});

describe("item helpers", () => {
  it("prints labels that open the item's page", () => {
    const [label] = itemQrLabels(
      "w 1",
      [{ id: "i1", number: "IT-1", revision: "B", name: "Bracket" }],
      (revision) => `rev ${revision}`,
    );
    expect(itemPath("w 1", "i1")).toBe(
      "/dashboard/workspace/w%201/items/item/i1",
    );
    expect(label).toMatchObject({
      id: "i1",
      title: "Bracket",
      subtitle: "IT-1 · rev B",
    });
    expect(
      label?.url.endsWith("/dashboard/workspace/w%201/items/item/i1"),
    ).toBe(true);
  });

  it("describes the link guard's problems in the app's own words", () => {
    let describe: ReturnType<typeof useDescribeItemProblem> | undefined;
    function Probe() {
      describe = useDescribeItemProblem();
      return null;
    }
    render(<Probe />);
    expect(
      describe?.({
        code: "item_unreleased_new",
        severity: "block",
        message: "x",
        values: { number: "IT-1", revision: "" },
      }),
    ).toBe('items:problems.unreleasedNew {"name":"IT-1"}');
    expect(
      describe?.({
        code: "item_superseded",
        severity: "warn",
        message: "x",
        values: { number: "IT-1", successor: "IT-2" },
      }),
    ).toContain("items:problems.supersededBy");
    expect(
      describe?.({
        code: "item_boms_will_change",
        severity: "warn",
        message: "x",
        values: {
          number: "IT-1",
          revision: "B",
          lines: 3,
          parents: 2,
          skipped: 1,
        },
      }),
    ).toContain('"lines":"3","parents":"2","skipped":"1"');
    // Problems of other apps keep the API's text.
    expect(
      describe?.({ code: "task_locked", severity: "block", message: "x" }),
    ).toBeNull();
  });
});
