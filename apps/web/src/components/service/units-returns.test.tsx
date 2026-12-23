import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReturnDetail, ReturnLine } from "@/fetchers/service/returns";
import { type LineDraft, lineInput, lineReady } from "./return-form-dialog";
import { useReturnHistory } from "./return-history";
import { toCome } from "./return-receive-dialog";
import { ReturnLines } from "./return-sections";
import { returnQuery } from "./returns-tab";
import { unitChanges } from "./unit-form-dialog";
import { unitQuery } from "./units-tab";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({
    children,
    to,
    params = {},
  }: {
    children?: ReactNode;
    to: string;
    params?: Record<string, string>;
  }) => (
    <a href={to.replace(/\$(\w+)/g, (_, key) => params[key] ?? "")}>
      {children}
    </a>
  ),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => new Proxy({}, { get: () => () => true }),
}));
vi.mock("@/components/version-display", () => ({ APP_VERSION: "1.0.0" }));

afterEach(cleanup);

const draft = (patch: Partial<LineDraft> = {}): LineDraft => ({
  key: 1,
  unitId: null,
  itemId: null,
  description: "",
  serialNumber: "",
  quantity: "1",
  reason: "",
  ...patch,
});

describe("return lines in the form", () => {
  it("needs a unit, or something named with a quantity", () => {
    expect(lineReady(draft())).toBe(false);
    expect(lineReady(draft({ unitId: "u1", quantity: "" }))).toBe(true);
    expect(lineReady(draft({ description: "Pump" }))).toBe(true);
    expect(lineReady(draft({ description: "Pump", quantity: "0" }))).toBe(
      false,
    );
    expect(lineReady(draft({ itemId: "i1", quantity: "abc" }))).toBe(false);
  });

  it("sends a unit alone, and one piece for a serial number", () => {
    expect(
      lineInput(draft({ unitId: "u1", description: "x", reason: " Noisy " })),
    ).toEqual({ unitId: "u1", reason: "Noisy" });
    expect(
      lineInput(draft({ itemId: "i1", serialNumber: "SN-1", quantity: "4" })),
    ).toMatchObject({ itemId: "i1", serialNumber: "SN-1", quantity: "1" });
    expect(
      lineInput(draft({ description: "Filters", quantity: "3" })),
    ).toMatchObject({ itemId: null, serialNumber: null, quantity: "3" });
  });
});

describe("filters from the address bar", () => {
  it("keeps only known values", () => {
    expect(
      unitQuery({ q: "SN", status: "retired", kind: "ending", itemId: "i" }),
    ).toEqual({ q: "SN", status: "retired", warranty: "ending", itemId: "i" });
    expect(unitQuery({ status: "lost", kind: "soon" })).toEqual({});
    expect(returnQuery({ status: "received", customerId: "c" })).toEqual({
      status: "received",
      customerId: "c",
    });
    expect(returnQuery({ status: "nope" })).toEqual({});
  });
});

describe("unit changes", () => {
  const before = {
    customerId: "c",
    customerSiteId: null,
    itemId: "i",
    name: "Pump",
    serialNumber: "SN-1",
    shippedOn: "2026-01-01",
    labourWarrantyEnds: "",
    partsWarrantyEnds: "2027-01-01",
    notes: "",
  };
  it("sends only what changed, and empty as null", () => {
    expect(unitChanges(before, before)).toEqual({});
    expect(
      unitChanges(
        { ...before, name: " Big pump ", partsWarrantyEnds: "", notes: "Hi" },
        before,
      ),
    ).toEqual({ name: "Big pump", partsWarrantyEnds: null, notes: "Hi" });
  });
});

const line = (patch: Partial<ReturnLine> = {}): ReturnLine => ({
  id: "l1",
  description: "Dosing pump",
  serialNumber: "SN-1",
  quantity: "2",
  receivedQuantity: "0",
  reason: "Leaks",
  item: null,
  unit: null,
  disposition: null,
  dispositionNote: null,
  job: null,
  creditNote: null,
  replacementOrder: null,
  onHold: "0",
  allowedActions: [],
  goodsChoices: [],
  ...patch,
});

describe("what is still to come", () => {
  it("counts down, and is nothing once decided", () => {
    expect(toCome(line({ receivedQuantity: "0.5" }))).toBe("1.5");
    expect(toCome(line({ disposition: "scrap" }))).toBe("0");
  });
});

describe("the lines of a return", () => {
  it("offers only the steps the API allows", () => {
    const decide = vi.fn();
    const row = {
      lines: [
        line({ allowedActions: ["decide"] }),
        line({
          id: "l2",
          description: "Second",
          disposition: "repair",
          allowedActions: ["send_back", "undo_decision"],
        }),
      ],
    } as unknown as ReturnDetail;
    render(
      <ReturnLines
        workspaceId="w"
        row={row}
        undoing={null}
        onDecide={decide}
        onSendBack={vi.fn()}
        onUndo={vi.fn()}
      />,
    );
    const buttons = screen.getAllByRole("button").map((b) => b.textContent);
    expect(buttons).toEqual([
      "service:returns.actions.decide",
      "service:returns.actions.sendBack",
      "service:returns.actions.undo",
    ]);
    fireEvent.click(screen.getByText("service:returns.actions.decide"));
    expect(decide).toHaveBeenCalledWith(expect.objectContaining({ id: "l1" }));
    expect(screen.getByText("service:returns.disposition.repair")).toBeTruthy();
  });

  it("says when there are no lines", () => {
    render(
      <ReturnLines
        workspaceId="w"
        row={{ lines: [] } as unknown as ReturnDetail}
        undoing={null}
        onDecide={vi.fn()}
        onSendBack={vi.fn()}
        onUndo={vi.fn()}
      />,
    );
    expect(screen.getByText("service:returns.page.noLines")).toBeTruthy();
  });
});

describe("the history of a return", () => {
  it("tells each step in words", () => {
    const { result } = renderHook(() => useReturnHistory());
    const { describeAction, describeField, describeValue } = result.current;
    expect(describeValue("status", "authorized")).toBe(
      "service:returns.status.authorized",
    );
    expect(describeAction("sent_back", { line: "2", carrier: "Post" })).toBe(
      'service:history.why {"said":"service:returns.history.sentBack {\\"line\\":\\"2\\"}","reason":"Post"}',
    );
    expect(
      describeAction("line_decided", { line: "1", disposition: "scrap" }),
    ).toBe(
      'service:returns.history.decided {"line":"1","decision":"service:returns.disposition.scrap"}',
    );
    expect(describeAction("unknown", {})).toBeNull();
    expect(describeField("reference")).toBe("service:returns.fields.reference");
    expect(describeField("other")).toBeNull();
  });
});
