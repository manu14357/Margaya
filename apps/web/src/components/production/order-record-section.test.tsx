import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrderRecords, RecordVersion } from "@/fetchers/production/costs";
import { OrderRecordSection } from "./order-record-section";

const m = vi.hoisted(() => ({
  complete: true,
  close: true,
  list: undefined as unknown,
  one: undefined as unknown,
  save: vi.fn(),
  sign: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${Object.values(values).join(" ")}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canCompleteWorkOrders: () => m.complete,
    canCloseWorkOrders: () => m.close,
  }),
}));
vi.mock("@/hooks/queries/production/use-costs", () => ({
  useOrderRecords: () => ({ isPending: false, isError: false, data: m.list }),
  useOrderRecord: () => ({ isError: false, data: m.one }),
  useCostMutations: () => ({
    save: { mutate: m.save, isPending: false },
    sign: { mutate: m.sign, isPending: false },
  }),
}));

const facts: OrderRecords["facts"] = {
  order: {
    number: "WO-1",
    itemId: "bracket",
    quantity: "10",
    scrapAllowance: "0",
    completed: "9",
    scrapped: "1",
    received: "9",
    reference: null,
    customer: "Acme",
    startedAt: null,
    completedAt: null,
  },
  operations: [
    {
      id: "cut",
      name: "Cut",
      workCenterId: "saw",
      status: "done",
      target: "10",
      good: "9",
      scrapped: "1",
      reworked: "0",
      startedAt: null,
      finishedAt: null,
      finishedBy: "gone",
      shortReason: null,
      time: [{ userId: "asha", kind: "labour", seconds: 3600 }],
    },
  ],
  reports: [],
  steps: [],
  inspections: [],
  instructions: [],
  materials: [{ itemId: "steel", lot: "L-1", quantity: "20" }],
  output: [],
  names: {
    people: { asha: "Asha" },
    items: {
      bracket: { number: "BR", revision: "A", name: "Bracket", unit: "EA" },
      steel: { number: "ST", revision: "", name: "Steel", unit: "KG" },
    },
    workCenters: { saw: "Saw" },
  },
};
const version = (
  number: number,
  status: OrderRecords["versions"][number]["status"],
): OrderRecords["versions"][number] => ({
  version: number,
  status,
  correctionReason: null,
  createdAt: "2026-12-02T08:00:00.000Z",
  createdByName: "Asha",
  reviewedAt: null,
  reviewedByName: null,
  confirmedAt: null,
  confirmedByName: null,
});
const change: OrderRecords["changes"][number] = {
  section: "time",
  subject: "Cut · Asha",
  field: "labourSeconds",
  before: null,
  after: "5400",
};
const list = (values: Partial<OrderRecords> = {}): OrderRecords => ({
  canSave: false,
  changed: false,
  changes: [],
  facts,
  versions: [],
  ...values,
});

const show = (status = "completed") =>
  render(
    <OrderRecordSection workspaceId="ws" order={{ id: "order", status }} />,
  );
const button = (name: string) => screen.queryByRole("button", { name });
const press = (name: string) => fireEvent.click(button(name) as HTMLElement);

beforeEach(() => {
  Object.assign(m, {
    complete: true,
    close: true,
    list: list(),
    one: undefined,
  });
  m.save.mockReset();
  m.sign.mockReset();
});
afterEach(cleanup);

describe("OrderRecordSection", () => {
  it("waits for the order to be completed", () => {
    show("in_progress");
    expect(screen.getByText(/records\.notYet/)).toBeTruthy();
    expect(button("production:records.save")).toBeNull();
  });

  it("saves the first version, only for people who may", () => {
    m.list = list({ canSave: true });
    show();
    press("production:records.save");
    expect(m.save.mock.calls[0]?.[0]).toEqual({
      idempotencyKey: expect.any(String),
    });
    cleanup();
    m.complete = false;
    show();
    expect(button("production:records.save")).toBeNull();
  });

  it("confirms after asking, and reviews at once", () => {
    m.list = list({ versions: [version(1, "draft")] });
    show();
    press("production:records.review");
    expect(m.sign.mock.calls[0]?.[0]).toEqual({ version: 1, step: "review" });
    press("production:records.confirm");
    expect(m.sign).toHaveBeenCalledOnce();
    const asked = screen.getAllByRole("button", {
      name: "production:records.confirm",
    });
    fireEvent.click(asked.at(-1) as HTMLElement);
    expect(m.sign.mock.calls[1]?.[0]).toEqual({ version: 1, step: "confirm" });
  });

  it("signs nothing that is out of date, and shows what changed", () => {
    m.list = list({
      canSave: true,
      changed: true,
      changes: [change],
      versions: [version(2, "reviewed"), version(1, "superseded")],
    });
    show();
    expect(button("production:records.confirm")).toBeNull();
    expect(button("production:records.review")).toBeNull();
    press("production:records.showChanges");
    expect(screen.getByText(/Cut · Asha/)).toBeTruthy();
    expect(screen.getByText("production:records.nothing")).toBeTruthy();
    expect(button("production:records.openVersion 1")).toBeTruthy();
    press("production:records.saveNew");
    expect(m.save).toHaveBeenCalledOnce();
  });

  it("asks why before correcting a confirmed record", () => {
    m.list = list({
      canSave: true,
      changed: true,
      changes: [change],
      versions: [version(1, "confirmed")],
    });
    show();
    press("production:records.correct");
    expect(m.save).not.toHaveBeenCalled();
    const reason = screen.getByLabelText("production:records.correctionReason");
    fireEvent.change(reason, { target: { value: "Time missing" } });
    fireEvent.submit(reason.closest("form") as HTMLFormElement);
    expect(m.save.mock.calls[0]?.[0]).toMatchObject({
      correctionReason: "Time missing",
    });
  });

  it("opens a saved version with its frozen facts", () => {
    const saved: RecordVersion = {
      ...version(1, "confirmed"),
      facts,
      changes: [],
    };
    m.one = saved;
    m.list = list({ versions: [version(1, "confirmed")] });
    show();
    press("production:records.open");
    expect(screen.getByText("ST · Steel")).toBeTruthy();
    expect(screen.getByText("20 KG")).toBeTruthy();
    expect(screen.getByText(/removedPerson/)).toBeTruthy();
  });
});
