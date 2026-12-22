import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListView } from "@/fetchers/list-view/list-view";
import { BulkUpdateDialog } from "./bulk-update-dialog";
import {
  ListToolkitMenus,
  SelectionBar,
  useListToolkit,
  useRowSelection,
} from "./list-toolkit";

const m = vi.hoisted(() => ({
  listListViews: vi.fn(),
  createListView: vi.fn(),
  updateListView: vi.fn(),
  deleteListView: vi.fn(),
  bulkUpdateListRows: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/fetchers/list-view/list-view", () => ({
  listListViews: m.listListViews,
  createListView: m.createListView,
  updateListView: m.updateListView,
  deleteListView: m.deleteListView,
  bulkUpdateListRows: m.bulkUpdateListRows,
}));
vi.mock(
  "@/hooks/queries/workspace-users/use-get-active-workspace-users",
  () => ({
    useGetActiveWorkspaceUsers: () => ({
      data: { members: [{ userId: "u2", user: { name: "Ada" } }] },
    }),
  }),
);
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));

const KEYS = ["q", "status", "sort"];

function view(values: Partial<ListView>): ListView {
  return {
    id: "v1",
    list: "purchase-orders",
    name: "Late",
    filters: { status: "late" },
    hiddenColumns: ["total"],
    shared: false,
    mine: true,
    canEdit: true,
    ownerName: "Me",
    updatedAt: new Date().toISOString(),
    ...values,
  } as ListView;
}

function Harness({
  initial = {},
  onApply = vi.fn(),
}: {
  initial?: Record<string, string>;
  onApply?: (patch: Record<string, string>) => void;
}) {
  const [address, setAddress] = useState<Record<string, string>>(initial);
  const toolkit = useListToolkit({
    workspaceId: "w1",
    list: "purchase-orders",
    keys: KEYS,
    address,
    onApply: (patch) => {
      onApply(patch);
      setAddress((current) => ({ ...current, ...patch }));
    },
    columns: [
      { id: "total", label: "Total" },
      { id: "status", label: "Status" },
    ],
  });
  const selection = useRowSelection(["a", "b"], JSON.stringify(address));
  return (
    <>
      <ListToolkitMenus toolkit={toolkit} />
      <SelectionBar selection={selection} rowCount={2} onBulk={vi.fn()} />
      <button type="button" onClick={() => selection.toggle("a", true)}>
        choose a
      </button>
      <ul>
        {toolkit.visible("total") && <li>total-cell</li>}
        {toolkit.visible("status") && <li>status-cell</li>}
      </ul>
    </>
  );
}

function renderWith(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  for (const fn of Object.values(m))
    if (typeof fn === "function") fn.mockReset();
  m.toast.success.mockReset();
  m.toast.error.mockReset();
});
afterEach(cleanup);

describe("the column chooser", () => {
  it("hides a column and remembers it for the next visit", async () => {
    const first = renderWith(<Harness />);
    expect(screen.getByText("total-cell")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "records:listTools.columns" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", { name: "Total" }),
    );
    await waitFor(() => expect(screen.queryByText("total-cell")).toBeNull());
    expect(screen.getByText("status-cell")).toBeTruthy();
    first.unmount();

    renderWith(<Harness />);
    expect(screen.queryByText("total-cell")).toBeNull();
  });
});

describe("saved views", () => {
  it("loads nothing until the menu opens, then applies a view to the address", async () => {
    m.listListViews.mockResolvedValue({
      views: [view({})],
      canShare: false,
    });
    const onApply = vi.fn();
    renderWith(<Harness initial={{ q: "bolt" }} onApply={onApply} />);
    expect(m.listListViews).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "records:listTools.views" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: /Late/ }));
    expect(m.listListViews).toHaveBeenCalledWith("w1", "purchase-orders");
    expect(onApply).toHaveBeenCalledWith({ q: "", status: "late", sort: "" });
    // The view's columns come with it.
    await waitFor(() => expect(screen.queryByText("total-cell")).toBeNull());
  });

  it("saves the current filters and columns, sharing only when allowed", async () => {
    m.listListViews.mockResolvedValue({ views: [], canShare: false });
    m.createListView.mockResolvedValue(view({ name: "Mine" }));
    renderWith(<Harness initial={{ status: "open", sort: "due", q: "" }} />);
    fireEvent.click(
      screen.getByRole("button", { name: "records:listTools.views" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "records:listTools.saveView",
      }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).queryByText("records:listTools.shareWithWorkspace"),
    ).toBeNull();
    fireEvent.change(within(dialog).getByRole("textbox"), {
      target: { value: "Mine" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "records:listTools.save" }),
    );
    await waitFor(() =>
      expect(m.createListView).toHaveBeenCalledWith("w1", {
        list: "purchase-orders",
        name: "Mine",
        filters: { status: "open", sort: "due" },
        hiddenColumns: [],
        shared: false,
      }),
    );
  });
});

describe("selection", () => {
  it("counts the chosen rows and selects all", async () => {
    renderWith(<Harness />);
    expect(screen.getByText("records:listTools.shown")).toBeTruthy();
    fireEvent.click(screen.getByText("choose a"));
    expect(screen.getByText("records:listTools.selected")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /records:listTools.changeField/ }),
    ).toBeTruthy();
  });
});

describe("the bulk change", () => {
  const rows = [
    { id: "o1", label: "PO-1" },
    { id: "o2", label: "PO-2" },
  ];

  it("lists the rows that did not change, with the reason", async () => {
    m.bulkUpdateListRows.mockResolvedValue({
      updated: 1,
      failed: 1,
      results: [
        { id: "o1", ok: true },
        { id: "o2", ok: false, status: 409, message: "The order is closed" },
      ],
    });
    const onDone = vi.fn();
    renderWith(
      <BulkUpdateDialog
        workspaceId="w1"
        list="purchase-orders"
        fields={[
          { name: "requiredDate", label: "Needed by", kind: "day" },
          { name: "buyerId", label: "Buyer", kind: "member", clearable: true },
        ]}
        rows={rows}
        invalidate={["purchasing", "w1"]}
        onOpenChange={vi.fn()}
        onDone={onDone}
      />,
    );
    const apply = screen.getByRole("button", {
      name: "records:listTools.bulkApply",
    }) as HTMLButtonElement;
    // A day field needs a day.
    expect(apply.disabled).toBe(true);
    const dialog = screen.getByRole("dialog");
    const input = dialog.querySelector(
      'input[type="date"]',
    ) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "2031-03-04" } });
    fireEvent.click(apply);
    await waitFor(() =>
      expect(m.bulkUpdateListRows).toHaveBeenCalledWith("w1", {
        list: "purchase-orders",
        field: "requiredDate",
        value: "2031-03-04",
        ids: ["o1", "o2"],
      }),
    );
    expect(await screen.findByText("PO-2")).toBeTruthy();
    expect(screen.getByText("The order is closed")).toBeTruthy();
    expect(screen.queryByText("PO-1")).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("closes with a message when every row changed", async () => {
    m.bulkUpdateListRows.mockResolvedValue({
      updated: 2,
      failed: 0,
      results: rows.map((row) => ({ id: row.id, ok: true })),
    });
    const onOpenChange = vi.fn();
    const onDone = vi.fn();
    renderWith(
      <BulkUpdateDialog
        workspaceId="w1"
        list="purchase-orders"
        fields={[
          { name: "buyerId", label: "Buyer", kind: "member", clearable: true },
        ]}
        rows={rows}
        invalidate={["purchasing", "w1"]}
        onOpenChange={onOpenChange}
        onDone={onDone}
      />,
    );
    // Clearing a clearable field is a choice of its own.
    fireEvent.click(
      screen.getByRole("button", { name: "records:listTools.bulkApply" }),
    );
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(m.bulkUpdateListRows).toHaveBeenCalledWith("w1", {
      list: "purchase-orders",
      field: "buyerId",
      value: null,
      ids: ["o1", "o2"],
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(m.toast.success).toHaveBeenCalled();
  });
});
