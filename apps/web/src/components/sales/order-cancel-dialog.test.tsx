import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SalesOrder } from "@/fetchers/sales/orders";
import { openWorkOf, SalesOrderCancelDialog } from "./order-cancel-dialog";

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  apps: ["sales", "production"] as string[],
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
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
            : () => m.can[key] ?? false,
      },
    ),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    isEnabled: (key: string) => m.apps.includes(key),
  }),
}));

type Work = SalesOrder["lines"][number]["work"][number];

const work = (id: string, over: Partial<Work> = {}): Work =>
  ({
    id,
    quantity: "1",
    done: false,
    cancelled: false,
    task: {
      id: `t-${id}`,
      key: `MK-${id}`,
      title: `Task ${id}`,
      projectId: "p1",
      status: "To do",
    },
    workOrder: null,
    ...over,
  }) as Work;

const order = (lines: Work[][]) =>
  ({
    id: "so1",
    number: "SO-1",
    lines: lines.map((rows, index) => ({ id: `l${index}`, work: rows })),
  }) as unknown as SalesOrder;

const madeOrder = order([
  [
    work("a", {
      workOrder: { id: "wo1", number: "WO-1", status: "released" },
    }),
    work("done", { done: true }),
  ],
  [
    work("b"),
    work("gone", { cancelled: true }),
    work("hidden", { task: null }),
  ],
]);

function show(
  over: { order?: SalesOrder; onSubmit?: () => Promise<unknown> } = {},
) {
  const onSubmit = vi.fn(over.onSubmit ?? (() => Promise.resolve()));
  render(
    <SalesOrderCancelDialog
      workspaceId="ws1"
      order={over.order ?? madeOrder}
      open
      onOpenChange={() => {}}
      pending={false}
      onSubmit={onSubmit}
    />,
  );
  return onSubmit;
}

// The checkbox is a span: it says it is shut with aria-disabled.
const shut = (name: RegExp) =>
  screen.getByRole("checkbox", { name }).getAttribute("aria-disabled") ===
  "true";

beforeEach(() => {
  m.can = {};
  m.apps = ["sales", "production"];
});
afterEach(cleanup);

describe("openWorkOf", () => {
  it("keeps only work still going that the reader can see", () => {
    expect(openWorkOf(madeOrder).map((row) => row.id)).toEqual(["a", "b"]);
  });
});

describe("the cancel dialog", () => {
  it("cancels only the order when nothing is linked", () => {
    const onSubmit = show({ order: order([[work("x", { done: true })]]) });
    expect(screen.queryByText("sales:orders.cancel.workTitle")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "sales:orders.actions.cancel" }),
    );
    expect(onSubmit).toHaveBeenCalledWith({ reason: null, cancelWork: [] });
  });

  it("sends the picked work with the reason", () => {
    m.can = { canCancelWorkOrders: true, canUpdateTasks: true };
    const onSubmit = show();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Customer called it off" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /WO-1/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "sales:orders.actions.cancel" }),
    );
    expect(onSubmit).toHaveBeenCalledWith({
      reason: "Customer called it off",
      cancelWork: ["a"],
    });
  });

  it("lets someone pick only the work their role may cancel", () => {
    m.can = { canUpdateTasks: true };
    show();
    expect(shut(/WO-1/)).toBe(true);
    expect(shut(/MK-b/)).toBe(false);
    expect(screen.getAllByText(/sales:orders.cancel.workNoRight/)).toHaveLength(
      1,
    );
  });

  it("keeps work orders shut while Production is off", () => {
    m.can = { canCancelWorkOrders: true, canUpdateTasks: false };
    m.apps = ["sales"];
    show();
    expect(shut(/WO-1/)).toBe(true);
    expect(shut(/MK-b/)).toBe(true);
  });
});

describe("the work rows", () => {
  it("names a work order's number once", () => {
    show({
      order: order([
        [
          work("w", {
            task: {
              id: "t-w",
              key: "MK-w",
              title: "WO-1 Bracket",
              projectId: "p1",
              status: "To do",
            },
            workOrder: { id: "wo1", number: "WO-1", status: "released" },
          }),
        ],
      ]),
    });
    expect(
      screen.getByRole("checkbox", { name: /^WO-1 Bracket/ }),
    ).toBeTruthy();
  });
});
