import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ItemLotOption,
  ItemLotSettings,
  ItemLots,
  LotSettings,
} from "@/fetchers/lot/settings";
import { HttpError } from "@/lib/http-error";
import { ItemLotsSection } from "./item-lots-section";
import { LotLinesField } from "./lot-fields";
import {
  type LotLine,
  lotInputs,
  lotsComplete,
  lotsLeft,
  suggestLots,
} from "./lot-lines";
import { SettingsTab } from "./settings-tab";

// Naming the batches and serial numbers of a quantity, and what holds for
// them, over a pretend API.

const m = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  apps: { lots: true } as Record<string, boolean>,
  toast: { success: vi.fn(), error: vi.fn() },
  api: {
    getLotSettings: vi.fn(),
    updateLotSettings: vi.fn(),
    getItemLotSettings: vi.fn(),
    updateItemLotSettings: vi.fn(),
    saveLotProperties: vi.fn(),
    listItemLots: vi.fn(),
  },
}));

vi.mock("@/fetchers/lot/settings", () => m.api);
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children?: ReactNode }) => <a href="#x">{children}</a>,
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
    new Proxy({}, { get: (_target, key: string) => () => m.can[key] }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({
    isEnabled: (app: string) => m.apps[app] === true,
  }),
}));
vi.mock("@/hooks/queries/project/use-get-projects", () => ({
  default: () => ({ data: [{ id: "p1", name: "Recalls", archivedAt: null }] }),
}));
vi.mock("@/components/numbering/numbering-settings", () => ({
  NumberingSettings: ({ only }: { only: string[] }) => <p>{only.join()}</p>,
  SequenceDialog: () => <p>numbering open</p>,
}));

const lot = (over: Partial<ItemLotOption> = {}): ItemLotOption => ({
  id: "l1",
  number: "B-1",
  status: "available",
  expiresOn: null,
  expired: false,
  nearExpiry: false,
  site: { id: "s1", name: "Main" },
  bin: { id: "b1", code: "A-01", nettable: true },
  onHand: "10",
  usable: true,
  ...over,
});

const lots = (over: Partial<ItemLots> = {}): ItemLots => ({
  tracking: "batch",
  unit: { code: "EA", decimals: 0 },
  shelfLifeMode: "none",
  expiredPolicy: "block",
  properties: [],
  lots: [],
  more: false,
  ...over,
});

const itemSettings = (
  over: Partial<ItemLotSettings> = {},
): ItemLotSettings => ({
  item: {
    id: "i1",
    number: "P-1",
    revision: "",
    name: "Bracket",
    tracking: "batch",
    unitCode: "EA",
    unitDecimals: 0,
  },
  shelfLifeMode: "none",
  shelfLifeDays: null,
  expiryFromComponents: false,
  expiredPolicy: null,
  nearExpiryDays: null,
  ownNumbers: false,
  numbering: {
    prefix: "B-",
    suffix: "",
    padding: 5,
    next: 1,
    preview: "B-00001",
  },
  properties: [],
  workspace: { expiredPolicy: "block", nearExpiryDays: 30 },
  ...over,
});

function show(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{node}</QueryClientProvider>,
  );
}

/** What the form around the field holds. */
let held: LotLine[] = [];
function Form({
  direction,
  quantity,
  start = [],
}: {
  direction: "in" | "out";
  quantity: string;
  start?: LotLine[];
}) {
  const [value, setValue] = useState(start);
  held = value;
  return (
    <LotLinesField
      workspaceId="w1"
      itemId="i1"
      siteId="s1"
      binId="b1"
      direction={direction}
      quantity={quantity}
      value={value}
      onChange={setValue}
    />
  );
}

beforeEach(() => {
  held = [];
  m.can = { canReadLots: true, canUpdateItems: true };
  m.apps = { lots: true };
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("the lots of a quantity", () => {
  it("suggests first expiry first, and never a bad one", () => {
    const list = [
      lot({ id: "old", expired: true }),
      lot({ id: "held", status: "on_hold" }),
      lot({ id: "a", onHand: "4" }),
      lot({ id: "b", onHand: "10" }),
    ];
    expect(
      suggestLots(list, "6").map(({ lotId, quantity }) => [lotId, quantity]),
    ).toEqual([
      ["a", "4"],
      ["b", "2"],
    ]);
    expect(suggestLots(list, "")).toEqual([]);
  });

  it("takes a line from one place when a place has enough", () => {
    const there = { id: "b2", code: "B-01", nettable: true };
    expect(
      suggestLots(
        [
          lot({ id: "a", onHand: "2" }),
          lot({ id: "b", bin: there, onHand: "9" }),
        ],
        "5",
      ).map(({ lotId, quantity }) => [lotId, quantity]),
    ).toEqual([["b", "5"]]);
  });

  it("suggests a lot of unknown quantity only when it is the only one", () => {
    const blind = lot({ onHand: null });
    expect(suggestLots([blind], "3")).toHaveLength(1);
    expect(suggestLots([blind, lot({ id: "l2", onHand: null })], "3")).toEqual(
      [],
    );
  });

  it("is complete only when the lines add up and leaving stock is named", () => {
    expect(lotsLeft("10", [{ quantity: "4" }, { quantity: "x" }])).toBe("6");
    expect(lotsComplete("5", [{ lotId: "a", quantity: "5" }], "out")).toBe(
      true,
    );
    expect(lotsComplete("5", [{ lotId: "a", quantity: "4" }], "out")).toBe(
      false,
    );
    // A new batch may take the next number; stock going out may not.
    expect(lotsComplete("5", [{ quantity: "5" }], "in")).toBe(true);
    expect(lotsComplete("5", [{ quantity: "5" }], "out")).toBe(false);
    expect(lotsComplete("0", [], "in")).toBe(false);
  });

  it("sends only what was filled in", () => {
    expect(
      lotInputs([
        { lotId: "a", number: "B-1", quantity: "5" },
        { number: " B-2 ", quantity: "1", expiresOn: "2027-01-31" },
        { quantity: "2", supplierLot: " ", properties: {} },
        { number: "B-3", quantity: "" },
      ]),
    ).toEqual([
      { lotId: "a", quantity: "5" },
      { number: "B-2", quantity: "1", expiresOn: "2027-01-31" },
      { quantity: "2" },
    ]);
  });
});

describe("naming lots in a form", () => {
  it("fills stock going out itself, until someone changes it", async () => {
    m.api.listItemLots.mockResolvedValue(
      lots({ lots: [lot({ onHand: "4" }), lot({ id: "l2", number: "B-2" })] }),
    );
    const view = show(<Form direction="out" quantity="6" />);
    await waitFor(() =>
      expect(held.map(({ lotId, quantity }) => [lotId, quantity])).toEqual([
        ["l1", "4"],
        ["l2", "2"],
      ]),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: 'lots:fields.remove {"number":"B-2"}',
      }),
    );
    expect(held).toHaveLength(1);
    // Removing one is a choice: the field does not fill itself again.
    expect(await screen.findByRole("status")).toHaveTextContent(
      'lots:fields.missing {"quantity":"2 EA"}',
    );
    fireEvent.click(
      screen.getByRole("button", { name: "lots:fields.suggest" }),
    );
    expect(held).toHaveLength(2);
    view.unmount();
  });

  it("asks why an expired batch is used when the policy wants a reason", async () => {
    m.api.listItemLots.mockResolvedValue(
      lots({
        expiredPolicy: "block_with_reason",
        lots: [lot({ expired: true, expiresOn: "2026-01-31" })],
      }),
    );
    show(
      <Form
        direction="out"
        quantity="3"
        start={[{ lotId: "l1", number: "B-1", quantity: "3" }]}
      />,
    );
    fireEvent.change(
      await screen.findByLabelText("lots:fields.overrideReason"),
      { target: { value: "Retested" } },
    );
    expect(held[0]?.overrideReason).toBe("Retested");
  });

  it("gives a new batch the next number, its expiry date and what must be written down", async () => {
    m.api.listItemLots.mockImplementation(async (_w, _i, query) =>
      lots({
        shelfLifeMode: "on_receipt",
        properties: [
          {
            id: "heat",
            label: "Heat number",
            type: "text",
            options: [],
            required: true,
          },
        ],
        lots: query.q === "B-1" ? [lot()] : [],
      }),
    );
    show(<Form direction="in" quantity="5" />);
    fireEvent.change(await screen.findByLabelText("lots:fields.expiresOn"), {
      target: { value: "2027-01-31" },
    });
    fireEvent.change(screen.getByLabelText("Heat number"), {
      target: { value: "H7" },
    });
    expect(lotInputs(held)).toEqual([
      { quantity: "5", expiresOn: "2027-01-31", properties: { heat: "H7" } },
    ]);
    // A number that exists is an addition to it: nothing more to fill in.
    fireEvent.change(screen.getByLabelText("lots:fields.number"), {
      target: { value: "B-1" },
    });
    expect(await screen.findByText("lots:fields.known")).toBeInTheDocument();
    expect(screen.queryByLabelText("Heat number")).toBeNull();
  });

  it("takes pasted serial numbers once each and numbers the rest itself", async () => {
    m.api.listItemLots.mockResolvedValue(lots({ tracking: "serial" }));
    show(<Form direction="in" quantity="4" />);
    const input = await screen.findByLabelText("lots:fields.addNumbers");
    await waitFor(() => expect(held).toHaveLength(4));
    fireEvent.change(input, { target: { value: "S1, s1; S2" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(held.map((line) => line.number ?? null)).toEqual([
      "S1",
      "S2",
      null,
      null,
    ]);
    expect(lotsComplete("4", held, "in")).toBe(true);
    expect(
      screen.getByText('lots:fields.automatic {"count":2}'),
    ).toBeInTheDocument();
  });

  it("shows nothing for a plain item, and asks nothing while the app is off", async () => {
    m.api.listItemLots.mockResolvedValue(lots({ tracking: "none" }));
    const view = show(<Form direction="in" quantity="5" />);
    await waitFor(() => expect(m.api.listItemLots).toHaveBeenCalled());
    expect(view.container).toBeEmptyDOMElement();
    cleanup();
    m.api.listItemLots.mockClear();
    m.apps = {};
    show(<Form direction="in" quantity="5" />);
    expect(m.api.listItemLots).not.toHaveBeenCalled();
  });
});

describe("the Lots settings", () => {
  const settings: LotSettings = {
    expiredPolicy: "block",
    nearExpiryDays: 30,
    recallProject: null,
    hiddenRecallProject: false,
  } as LotSettings;

  it("leaves out the number formats for someone who can't change them", async () => {
    m.api.getLotSettings.mockResolvedValue(settings);
    show(<SettingsTab workspaceId="w1" search={{}} onSearchChange={vi.fn()} />);
    await screen.findByLabelText("lots:settings.nearExpiry.label");
    expect(screen.queryByText("lot_batch,lot_serial,lot_recall")).toBeNull();
  });

  it("saves the days on leaving the field and refuses nonsense", async () => {
    m.can = { ...m.can, canManageWebhooks: true };
    m.api.getLotSettings.mockResolvedValue(settings);
    m.api.updateLotSettings.mockResolvedValue({
      ...settings,
      nearExpiryDays: 14,
    });
    show(<SettingsTab workspaceId="w1" search={{}} onSearchChange={vi.fn()} />);
    const days = await screen.findByLabelText("lots:settings.nearExpiry.label");
    fireEvent.change(days, { target: { value: "-1" } });
    fireEvent.blur(days);
    expect(m.toast.error).toHaveBeenCalledOnce();
    expect(days).toHaveValue("30");
    fireEvent.change(days, { target: { value: "14" } });
    fireEvent.blur(days);
    await waitFor(() =>
      expect(m.api.updateLotSettings).toHaveBeenCalledExactlyOnceWith("w1", {
        nearExpiryDays: 14,
      }),
    );
    expect(
      screen.getByText("lot_batch,lot_serial,lot_recall"),
    ).toBeInTheDocument();
  });
});

describe("the lots of an item", () => {
  const section = (tracking = "batch") => (
    <ItemLotsSection workspaceId="w1" itemId="i1" tracking={tracking} />
  );
  beforeEach(() => {
    m.api.getItemLotSettings.mockResolvedValue(itemSettings());
    m.api.listItemLots.mockResolvedValue(lots({ lots: [lot()] }));
  });

  it("shows what is in stock and turns on the item's own numbers", async () => {
    m.api.updateItemLotSettings.mockResolvedValue(
      itemSettings({ ownNumbers: true }),
    );
    show(section());
    expect(await screen.findByText("B-1")).toBeInTheDocument();
    expect(screen.getByText("A-01 · Main")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("switch"));
    await waitFor(() =>
      expect(m.api.updateItemLotSettings).toHaveBeenCalledWith("w1", "i1", {
        ownNumbers: true,
      }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "records:numbering.edit" }),
    );
    expect(screen.getByText("numbering open")).toBeInTheDocument();
  });

  it("asks before it removes a property that is written on lots", async () => {
    const heat = {
      id: "heat",
      label: "Heat number",
      type: "text" as const,
      options: [],
      required: false,
    };
    m.api.getItemLotSettings.mockResolvedValue(
      itemSettings({ properties: [heat] }),
    );
    m.api.saveLotProperties
      .mockRejectedValueOnce(
        new HttpError(
          409,
          JSON.stringify({
            code: "PREFLIGHT_WARNINGS",
            problems: [
              {
                code: "lot_property_used",
                severity: "warn",
                message: "used",
                values: { property: "Heat number", count: 3 },
              },
            ],
          }),
        ),
      )
      .mockResolvedValue(itemSettings());
    show(section());
    fireEvent.click(
      await screen.findByRole("button", {
        name: 'lots:item.property.removeNamed {"property":"Heat number"}',
      }),
    );
    expect(
      await screen.findByText(
        'lots:item.property.used {"property":"Heat number","count":3}',
      ),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "records:preflight.acknowledge" }),
    );
    await waitFor(() =>
      expect(m.api.saveLotProperties).toHaveBeenLastCalledWith("w1", "i1", {
        properties: [],
        acknowledgedWarnings: ["lot_property_used"],
      }),
    );
  });

  it("adds a property with its choices", async () => {
    m.api.saveLotProperties.mockResolvedValue(itemSettings());
    show(section());
    fireEvent.click(
      await screen.findByRole("button", { name: "lots:item.property.add" }),
    );
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("lots:item.property.name"), {
      target: { value: " Grade " },
    });
    fireEvent.click(
      dialog.getByRole("button", { name: "records:numbering.save" }),
    );
    await waitFor(() =>
      expect(m.api.saveLotProperties).toHaveBeenCalledWith("w1", "i1", {
        properties: [
          { label: "Grade", type: "text", required: false, options: [] },
        ],
        acknowledgedWarnings: [],
      }),
    );
  });

  it("only shows the rules to someone who may not edit items", async () => {
    m.can = {};
    show(section());
    expect(await screen.findByRole("switch")).toHaveAttribute("data-disabled");
    expect(m.api.listItemLots).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: "lots:item.property.add" }),
    ).toBeNull();
  });

  it("is not there for an item without lots, or while the app is off", () => {
    const { container } = show(section("none"));
    expect(container).toBeEmptyDOMElement();
    cleanup();
    m.apps = {};
    expect(show(section()).container).toBeEmptyDOMElement();
  });
});
