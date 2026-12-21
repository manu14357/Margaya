import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ItemBomNode,
  ItemMethodDetail,
} from "@/fetchers/item-method/item-method";
import { itemMethodKeys } from "@/hooks/queries/item-method/use-item-methods";
import { HttpError } from "@/lib/http-error";
import { handleWorkspaceUserMessage } from "@/lib/workspace-realtime";
import { moveId } from "./bom-lines-section";
import { BomTree, visibleNodes } from "./bom-tree";
import { readRollupDetail } from "./item-cost-rollup-panel";
import { ItemMethodEditor } from "./item-method-editor";
import { ItemMethodSummary } from "./item-method-summary";
import { defaultVersion } from "./item-method-tab";
import { useMethodErrorText } from "./item-method-ui";
import { minutesPerUnit, parseOptions } from "./operations-section";
import { WhereUsedList } from "./where-used-list";

const m = vi.hoisted(() => ({
  canUpdate: true,
  production: false,
  updateLine: vi.fn(),
  getItemMethod: vi.fn(),
  listItemMethods: vi.fn(),
  openMethod: vi.fn(),
  getItemBom: vi.fn(),
  getItemWhereUsed: vi.fn(),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
    i18n: { resolvedLanguage: "en-US" },
  }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canUpdateItemMethods: () => m.canUpdate,
    canReleaseItemMethods: () => m.canUpdate,
    canReadCosts: () => false,
    canRunItemCostRollups: () => false,
    canReadWorkInstructions: () => true,
    isCheckingPermissions: false,
  }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    isEnabled: (app: string) => app === "production" && m.production,
  }),
}));
vi.mock("@/fetchers/item-method/item-method", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/fetchers/item-method/item-method")
  >()),
  getItemMethod: m.getItemMethod,
  updateItemMethodLine: m.updateLine,
  listItemMethods: m.listItemMethods,
  getItemBom: m.getItemBom,
  getItemWhereUsed: m.getItemWhereUsed,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    className,
  }: {
    children: ReactNode;
    className?: string;
  }) => (
    <a href="#task" className={className}>
      {children}
    </a>
  ),
}));

function wrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

function detail(overrides: Partial<ItemMethodDetail> = {}): ItemMethodDetail {
  const now = new Date().toISOString();
  return {
    method: {
      id: "m1",
      itemId: "top",
      version: 2,
      status: "draft",
      note: null,
      activatedAt: null,
      activatedBy: null,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    },
    item: {
      id: "top",
      number: "IT-00001",
      revision: "",
      name: "Pump",
      kind: "part",
      supply: "make",
      revisionStatus: "draft",
    },
    changeRequest: null,
    lock: { editable: true, reason: null, needsAcknowledgement: false },
    lines: [
      {
        id: "l1",
        position: 1,
        component: {
          id: "bolt",
          number: "IT-00002",
          revision: "",
          name: "Hex bolt M8",
          kind: "part",
          supply: "buy",
          unitId: "ea",
          unitCode: "ea",
          active: true,
          revisionStatus: "released",
        },
        componentMethod: null,
        quantity: "4",
        unitId: "ea",
        unitCode: "ea",
        conversionFactor: null,
        scrapPercent: "0",
        lineType: "bought",
        operationId: "o1",
        note: null,
      },
    ],
    operations: [
      {
        id: "o1",
        position: 1,
        name: "Assemble housing",
        type: "assembly",
        process: null,
        workCenter: null,
        workCenterText: "Bench 2",
        setupMinutes: "15",
        runMinutes: "2.5",
        parallel: false,
        instruction: null,
        inspectionChecklist: null,
        steps: [
          {
            id: "s1",
            position: 1,
            kind: "number",
            label: "Torque",
            help: null,
            required: true,
            min: "24",
            max: "26",
            unit: "Nm",
            options: [],
          },
        ],
        tools: [],
        parameters: [
          {
            id: "p1",
            position: 1,
            key: "Temperature",
            value: "180",
            unit: "°C",
          },
        ],
      },
    ],
    ...overrides,
  } as unknown as ItemMethodDetail;
}

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  m.canUpdate = true;
  m.production = false;
});

describe("pure helpers", () => {
  it("moves an id one place for the reorder routes", () => {
    expect(moveId(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moveId(["a", "b", "c"], "b", 1)).toEqual(["a", "c", "b"]);
    expect(moveId(["a", "b"], "a", -1)).toBeNull();
  });

  it("reads list choices one per line without blanks or repeats", () => {
    expect(parseOptions(" ok \n\nrework\nok\r\nscrap")).toEqual([
      "ok",
      "rework",
      "scrap",
    ]);
  });

  it("stores a run time in minutes per unit however it is typed", () => {
    expect(minutesPerUnit("2.5", "minutes")).toBe("2.5");
    expect(minutesPerUnit("2,5", "minutes")).toBe("2.5");
    expect(minutesPerUnit("1,5", "hours")).toBe("90");
    expect(minutesPerUnit("", "minutes")).toBe("0");
    expect(minutesPerUnit("45", "seconds")).toBe("0.75");
    expect(minutesPerUnit("1.5", "hours")).toBe("90");
    expect(minutesPerUnit("240", "per_hour")).toBe("0.25");
    expect(minutesPerUnit("3", "per_minute")).toBe("0.3333");
    expect(minutesPerUnit("0", "per_hour")).toBeNull();
    expect(minutesPerUnit("fast", "minutes")).toBeNull();
  });

  it("opens on the active version, else the newest", () => {
    const v = (id: string, status: string) => ({ id, status }) as never;
    expect(defaultVersion([v("3", "draft"), v("2", "active")])).toMatchObject({
      id: "2",
    });
    expect(defaultVersion([v("3", "draft"), v("1", "archived")])).toMatchObject(
      { id: "3" },
    );
    expect(defaultVersion([])).toBeNull();
  });

  it("hides the subtree under a collapsed node", () => {
    const node = (key: string, parentKey: string | null) =>
      ({ key, parentKey }) as ItemBomNode;
    const nodes = [
      node("a", null),
      node("a/b", "a"),
      node("a/b/c", "a/b"),
      node("d", null),
    ];
    expect(visibleNodes(nodes, new Set(["a"])).map((n) => n.key)).toEqual([
      "a",
      "d",
    ]);
    expect(visibleNodes(nodes, new Set(["a/b"])).map((n) => n.key)).toEqual([
      "a",
      "a/b",
      "d",
    ]);
  });

  it("reads a roll-up's detail defensively", () => {
    expect(readRollupDetail(null)).toMatchObject({
      nodes: [],
      missingCosts: [],
      truncated: false,
    });
  });

  it("turns method refusals into the reader's sentences", () => {
    const { result } = renderHook(() => useMethodErrorText());
    const text = result.current;
    expect(
      text(
        new HttpError(
          409,
          JSON.stringify({ code: "METHOD_LOCKED", reason: "change_frozen" }),
        ),
      ),
    ).toBe("itemMethods:lock.change_frozen");
    expect(text(new HttpError(422, JSON.stringify({ code: "BOM_LOOP" })))).toBe(
      "itemMethods:errors.loop",
    );
    expect(
      text(
        new HttpError(409, JSON.stringify({ code: "METHOD_ALREADY_ACTIVE" })),
      ),
    ).toBe("itemMethods:errors.alreadyActive");
    expect(text(new HttpError(500, "boom"))).toBe("itemMethods:errors.generic");
  });
});

describe("realtime", () => {
  it("refreshes every make-method screen on the Items hint", () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries");
    handleWorkspaceUserMessage(
      client,
      { type: "ITEMS_CHANGED", workspaceId: "w1" },
      {
        currentUserId: "u1",
        refresh: { session: () => undefined, workspaces: () => undefined },
      },
    );
    // The Get started checklist is refreshed as well.
    const prefix =
      spy.mock.calls
        .map(([filters]) => filters?.queryKey ?? [])
        .find(([root]) => root === "items") ?? [];
    expect(prefix).toEqual(["items", "w1"]);
    for (const key of [
      itemMethodKeys.detail("w1", "m1"),
      itemMethodKeys.list("w1", "i1"),
      itemMethodKeys.bom("w1", "i1"),
      itemMethodKeys.usedIn("w1", "i1"),
      itemMethodKeys.rollups("w1", "i1"),
    ]) {
      expect(key.slice(0, prefix.length)).toEqual(prefix);
    }
  });
});

describe("ItemMethodSummary", () => {
  const summary = (supply: string) =>
    render(
      <ItemMethodSummary
        workspaceId="w1"
        itemId="top"
        supply={supply}
        onOpenMethod={m.openMethod}
      />,
      { wrapper: wrapper() },
    );

  it("lists the first materials and operations and opens the method for the rest", async () => {
    const full = detail();
    const [line] = full.lines;
    if (!line) throw new Error("no line");
    full.lines = Array.from({ length: 8 }, (_, index) => ({
      ...line,
      id: `l${index}`,
      component: {
        ...line.component,
        name: `Part ${index}`,
        outdated: index === 0,
      },
    }));
    m.listItemMethods.mockResolvedValue({
      methods: [{ id: "m1", version: 2, status: "active" }],
    });
    m.getItemMethod.mockResolvedValue(full);
    summary("make");
    expect(await screen.findByText("Part 5")).toBeInTheDocument();
    expect(screen.queryByText("Part 6")).toBeNull();
    expect(screen.getAllByText("itemMethods:bom.outdated")).toHaveLength(1);
    expect(screen.getByText("Assemble housing")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", {
        name: 'itemMethods:summary.more {"count":2}',
      }),
    );
    expect(m.openMethod).toHaveBeenCalled();
  });

  it("stays away from a bought item without a method, not from a made one", async () => {
    m.listItemMethods.mockResolvedValue({ methods: [] });
    const { unmount, container } = summary("buy");
    await vi.waitFor(() => expect(container).toBeEmptyDOMElement());
    unmount();
    summary("make");
    expect(
      await screen.findByText("itemMethods:versions.emptyReadOnly"),
    ).toBeInTheDocument();
  });
});

describe("ItemMethodEditor", () => {
  it("shows the BOM grid and the routing with their actions on an editable draft", async () => {
    m.getItemMethod.mockResolvedValue(detail());
    render(<ItemMethodEditor workspaceId="w1" itemId="top" methodId="m1" />, {
      wrapper: wrapper(),
    });
    const bom = await screen.findByRole("list", {
      name: "itemMethods:bom.title",
    });
    expect(within(bom).getByText("Hex bolt M8")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Assemble housing" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Torque")).toBeInTheDocument();
    expect(screen.getByText("Temperature")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /itemMethods:bom.add/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /itemMethods:operations.add/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: 'itemMethods:bom.actionsFor {"name":"Hex bolt M8"}',
      }),
    ).toBeInTheDocument();
  });

  it("lets a line leave stock by itself only where orders are made", async () => {
    m.getItemMethod.mockResolvedValue(detail());
    m.updateLine.mockResolvedValue({});
    const edit = async () => {
      fireEvent.click(
        await screen.findByRole("button", { name: /bom\.actionsFor/ }),
      );
      fireEvent.click(
        await screen.findByRole("menuitem", {
          name: "itemMethods:common.edit",
        }),
      );
      return screen.findByRole("dialog");
    };
    const { unmount } = render(
      <ItemMethodEditor workspaceId="w1" itemId="top" methodId="m1" />,
      { wrapper: wrapper() },
    );
    expect(within(await edit()).queryByRole("switch")).toBeNull();
    unmount();

    m.production = true;
    render(<ItemMethodEditor workspaceId="w1" itemId="top" methodId="m1" />, {
      wrapper: wrapper(),
    });
    const dialog = within(await edit());
    fireEvent.click(dialog.getByRole("switch"));
    fireEvent.click(
      dialog.getByRole("button", { name: "itemMethods:common.save" }),
    );
    await vi.waitFor(() =>
      expect(m.updateLine).toHaveBeenCalledWith(
        "l1",
        expect.objectContaining({ consume: "backflush" }),
      ),
    );
  });

  it("says why a method is locked and hides every edit control", async () => {
    m.getItemMethod.mockResolvedValue(
      detail({
        lock: {
          editable: false,
          reason: "not_draft",
          needsAcknowledgement: false,
        },
      } as Partial<ItemMethodDetail>),
    );
    render(<ItemMethodEditor workspaceId="w1" itemId="top" methodId="m1" />, {
      wrapper: wrapper(),
    });
    expect(await screen.findByRole("note")).toHaveTextContent(
      "itemMethods:lock.not_draft",
    );
    expect(
      screen.queryByRole("button", { name: /itemMethods:bom.add/ }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /actionsFor/ })).toBeNull();
  });

  it("hides edit controls without item_method:update", async () => {
    m.canUpdate = false;
    m.getItemMethod.mockResolvedValue(detail());
    render(<ItemMethodEditor workspaceId="w1" itemId="top" methodId="m1" />, {
      wrapper: wrapper(),
    });
    await screen.findByText("Hex bolt M8");
    expect(
      screen.queryByRole("button", { name: /itemMethods:bom.add/ }),
    ).toBeNull();
  });

  it("offers a retry when the method fails to load", async () => {
    m.getItemMethod.mockRejectedValue(new HttpError(500, "boom"));
    render(<ItemMethodEditor workspaceId="w1" itemId="top" methodId="m1" />, {
      wrapper: wrapper(),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "itemMethods:common.loadError",
    );
  });
});

describe("BomTree and WhereUsedList", () => {
  const node = (
    key: string,
    parentKey: string | null,
    level: number,
    name: string,
    hasChildren = false,
  ) =>
    ({
      key,
      parentKey,
      level,
      lineId: key,
      itemId: key,
      number: key.toUpperCase(),
      revision: "",
      name,
      kind: "part",
      supply: "make",
      lineType: "sub_assembly",
      quantityPer: "1",
      extendedQuantity: "2",
      extendedWithScrap: "2.2",
      scrapPercent: "10",
      unitCode: "ea",
      operationName: null,
      method: null,
      hasChildren,
      cycle: false,
    }) as ItemBomNode;

  it("collapses a sub-assembly's parts", async () => {
    m.getItemBom.mockResolvedValue({
      itemId: "top",
      method: { id: "m1", version: 2, status: "active" },
      nodes: [
        node("a", null, 1, "Housing", true),
        node("a/b", "a", 2, "Gasket"),
      ],
      truncated: false,
      depth: 20,
      maxNodes: 2000,
    });
    render(<BomTree workspaceId="w1" itemId="top" />, { wrapper: wrapper() });
    expect(await screen.findByText("Gasket")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /itemMethods:tree.collapse/ }),
    );
    expect(screen.queryByText("Gasket")).toBeNull();
  });

  it("says when an item has no method", async () => {
    m.getItemBom.mockResolvedValue({
      itemId: "top",
      method: null,
      nodes: [],
      truncated: false,
      depth: 20,
      maxNodes: 2000,
    });
    render(<BomTree workspaceId="w1" itemId="top" />, { wrapper: wrapper() });
    expect(
      await screen.findByText("itemMethods:tree.noMethod"),
    ).toBeInTheDocument();
  });

  it("lists parents and tasks, and an empty state", async () => {
    m.getItemWhereUsed.mockResolvedValueOnce({
      itemId: "bolt",
      parents: [
        {
          lineId: "l1",
          quantity: "4",
          lineType: "bought",
          method: { id: "m1", version: 2, status: "active" },
          item: {
            id: "top",
            number: "IT-00001",
            revision: "",
            name: "Pump",
            revisionStatus: "draft",
          },
          changeRequest: null,
        },
      ],
      tools: [],
      tasks: [
        {
          taskId: "t1",
          key: "MFG-12",
          title: "Build ten pumps",
          status: "to-do",
          statusName: "To do",
          group: "unstarted",
          archived: false,
          projectId: "p1",
          projectName: "Plant",
          role: "material",
        },
      ],
      projects: [{ id: "p1", name: "Plant", taskCount: 1 }],
      inspectionChecklists: [],
      changeRequests: [],
      truncated: false,
    });
    const { unmount } = render(
      <WhereUsedList workspaceId="w1" itemId="bolt" />,
      {
        wrapper: wrapper(),
      },
    );
    expect(await screen.findByText("Pump")).toBeInTheDocument();
    expect(screen.getByText("Build ten pumps")).toBeInTheDocument();
    unmount();

    m.getItemWhereUsed.mockResolvedValueOnce({
      itemId: "x",
      parents: [],
      tools: [],
      tasks: [],
      projects: [],
      inspectionChecklists: [],
      changeRequests: [],
      truncated: false,
    });
    render(<WhereUsedList workspaceId="w1" itemId="x" />, {
      wrapper: wrapper(),
    });
    expect(
      await screen.findByText("itemMethods:usedIn.empty"),
    ).toBeInTheDocument();
  });
});
