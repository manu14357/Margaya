import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Menu, MenuPopup } from "@/components/ui/menu";
import type { FloorOperation } from "@/fetchers/production/floor";
import { OperationExtrasPanel, SendOutsideMenuItem } from "./operation-extras";

// What else applies at an operation: everything the person may do at their
// own computer, and on a shared device only what its routes allow.

const m = vi.hoisted(() => ({ onDevice: false }));

vi.mock("@/lib/shared-device", () => ({
  useSharedDeviceMode: () => m.onDevice,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: ReactNode }) => (
    <a href="/po">{children}</a>
  ),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ isEnabled: () => true }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canUpdateWorkOrders: () => true,
    canReportWorkOrders: () => true,
    canCreatePurchaseOrders: () => true,
    canReadPurchaseOrders: () => true,
  }),
}));
vi.mock("./explain-posting", () => ({ useExplainPosting: () => () => "" }));
vi.mock("@/hooks/mutations/production/use-extras-mutations", () => {
  const idle = () => ({ mutate: vi.fn(), isPending: false });
  return {
    useAcceptInstruction: idle,
    useCancelOutside: idle,
    useRequestMaterial: idle,
    useReversePartScrap: idle,
    useScrapParts: idle,
    useSendOutside: idle,
  };
});
const extras = {
  reworks: [],
  newerInstruction: {
    instructionId: "i1",
    name: "Fit the seal",
    currentVersion: 1,
    versionId: "v2",
    version: 2,
  },
  processId: "p1",
  isOutside: true,
  outside: {
    status: "ordered",
    supplierName: "P Platers",
    quantity: "10",
    receivedQuantity: "0",
    purchaseOrderId: "po1",
    purchaseOrderNumber: "PO-1",
  },
  batch: null,
  materials: [
    {
      id: "m1",
      itemId: "s",
      itemNumber: "S-1",
      itemName: "Steel",
      stocked: true,
    },
  ],
  partScraps: [
    {
      id: "ps1",
      quantity: "1",
      itemNumber: "S-1",
      itemName: "Steel",
      reason: null,
      note: "Torn",
      reversed: false,
    },
  ],
};
vi.mock("@/hooks/queries/production/use-extras", () => ({
  useOperationExtras: () => ({ data: extras }),
  useProcessSuppliers: () => ({ data: undefined }),
}));

const show = () =>
  render(
    <OperationExtrasPanel
      workspaceId="w1"
      working
      operation={
        {
          id: "op1",
          status: "in_progress",
          order: { id: "wo1" },
          item: { unit: "EA" },
          targetQuantity: "10",
          reasons: { scrap: [], rework: [], stop: [] },
        } as unknown as FloorOperation
      }
    />,
  );
const press = (key: string) =>
  fireEvent.click(
    screen.getByRole("button", { name: `production:extras.${key}` }),
  );
const has = (key: string) =>
  screen.queryByRole("button", { name: `production:extras.${key}` }) !== null;

beforeEach(() => {
  m.onDevice = false;
});
afterEach(cleanup);

describe("the extras of an operation", () => {
  it("offers a supervisor everything", () => {
    show();
    for (const key of [
      "request.open",
      "scrap.open",
      "scrap.reverse",
      "instruction.accept",
      "outside.cancel",
    ]) {
      expect([key, has(key)]).toEqual([key, true]);
    }
    expect(screen.getByRole("link", { name: "PO-1" })).toBeInTheDocument();
  });

  it("on a shared device asks for material and scraps parts only", () => {
    m.onDevice = true;
    show();
    for (const key of ["request.open", "scrap.open"]) {
      expect([key, has(key)]).toEqual([key, true]);
    }
    for (const key of [
      "scrap.reverse",
      "instruction.accept",
      "outside.cancel",
      "outside.send",
    ]) {
      expect([key, has(key)]).toEqual([key, false]);
    }
    // It still says how things are, without a link it can't open.
    expect(
      screen.getByText("production:extras.instruction.title"),
    ).toBeInTheDocument();
    expect(screen.getByText(/PO-1/)).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("asks the warehouse only for what is kept in stock", () => {
    const [steel] = extras.materials;
    if (!steel) throw new Error("no material");
    steel.stocked = false;
    show();
    steel.stocked = true;
    expect(has("request.open")).toBe(false);
    expect(has("scrap.open")).toBe(true);
  });

  it("asks before work comes back from a supplier", () => {
    show();
    press("outside.cancel");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("opens the request empty after it was cancelled", async () => {
    show();
    press("request.open");
    const note = () =>
      screen.getByLabelText("production:extras.note") as HTMLInputElement;
    fireEvent.change(note(), { target: { value: "wrong one" } });
    fireEvent.click(
      screen.getByRole("button", { name: "purchasing:quotes.form.cancel" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    press("request.open");
    expect(note().value).toBe("");
  });
});

describe("the operation's menu on the work order", () => {
  const menu = (status = "ready") => {
    const onSend = vi.fn();
    render(
      <Menu open>
        <MenuPopup>
          <SendOutsideMenuItem
            workspaceId="w1"
            operation={{ id: "op1", status }}
            onSend={onSend}
          />
        </MenuPopup>
      </Menu>,
    );
    const item = screen.queryByRole("menuitem", {
      name: "production:extras.outside.send",
    });
    return { item, onSend };
  };
  const { outside } = extras;
  afterEach(() => {
    extras.outside = outside;
  });

  it("sends outside work that nobody has yet", () => {
    expect(menu().item).toBeNull();
    cleanup();
    extras.outside = { ...outside, status: "cancelled" };
    const { item, onSend } = menu();
    if (item) fireEvent.click(item);
    expect(onSend).toHaveBeenCalled();
    cleanup();
    expect(menu("done").item).toBeNull();
    m.onDevice = true;
    cleanup();
    expect(menu().item).toBeNull();
  });
});
