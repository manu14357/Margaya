import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LotDetail } from "@/fetchers/quality/inspection";
import InspectionLotPage, { partOfLot, restOfLot } from "./lot-page";

const m = vi.hoisted(() => ({
  lot: null as unknown,
  record: vi.fn(),
  decides: false,
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, values?: { sample?: number }) =>
      values?.sample ? `sample ${values.sample}` : key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/x">{children}</a>,
  useNavigate: () => vi.fn(),
}));
vi.mock("@/components/common/workspace-layout", () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/workspace-apps/app-gate", () => ({
  AppGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/components/app-record/record-history", () => ({
  default: () => null,
}));
vi.mock("@/components/signatures/record-signatures", () => ({
  RecordSignatures: () => null,
}));
vi.mock("@/components/signatures/signature-fields", () => ({
  useInlineSignature: () => ({
    required: false,
    ready: true,
    signature: undefined,
    fields: null,
    showError: () => false,
    reset: () => {},
  }),
}));
vi.mock("@/components/signatures/use-signature-step", () => ({
  useSignatureStep: () => ({ run: vi.fn(), dialog: null }),
}));
vi.mock("@/components/pdf/download-pdf-button", () => ({
  DownloadPdfButton: () => null,
  useRecordPdfDownload: () => ({ busy: false, label: "", download: vi.fn() }),
}));
vi.mock("@/hooks/queries/project/use-get-projects", () => ({
  default: () => ({ data: [] }),
}));
vi.mock("@/hooks/queries/quality/use-quality", () => ({
  useGauges: () => ({ data: { gauges: [] } }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canCreateQualityIssues: () => true,
    canUpdateQualityIssues: () => m.decides,
    isCheckingPermissions: false,
  }),
}));
vi.mock("@/hooks/queries/quality/use-inspection", () => {
  const mutation = () => ({ mutate: vi.fn(), isPending: false });
  return {
    useInspectionLot: () => ({ data: m.lot, isPending: false }),
    useRecordReadings: () => ({ mutateAsync: m.record, isPending: false }),
    useCancelLot: mutation,
    useDecideLot: mutation,
    useOpenLotIssue: mutation,
    useReviewLot: mutation,
    useLabelSample: () => ({ mutateAsync: vi.fn(), isPending: false }),
  };
});

/** A lot with one measured check on 60 samples, and the readings so far. */
const lot = (readings: Record<number, number>, updatedAt: string) =>
  ({
    id: "l1",
    number: "QL-1",
    status: "in_progress",
    source: "manual",
    plan: null,
    item: null,
    document: null,
    workOrder: null,
    operation: null,
    lotSize: 60,
    sampleSize: 60,
    codeLetter: null,
    acceptNumber: 0,
    rejectNumber: 1,
    reviewRequired: false,
    qualityIssueId: null,
    createdAt: "2026-12-01T08:00:00.000Z",
    createdBy: null,
    verdict: {
      complete: false,
      suggestion: null,
      tallies: [],
      rejectedBy: [],
    },
    characteristics: [
      {
        id: "c1",
        name: "Width",
        kind: "number",
        samples: 60,
        nominal: 10,
        lowerLimit: 9,
        upperLimit: 11,
        unit: "mm",
        choices: [],
        acceptedChoices: [],
        critical: false,
        gauge: null,
      },
    ],
    measurements: Object.entries(readings).map(([sample, value]) => ({
      id: `m${sample}`,
      characteristicId: "c1",
      sampleIndex: Number(sample),
      numberValue: value,
      result: null,
      choiceValue: null,
      gauge: null,
      recordedBy: null,
    })),
    updatedAt,
  }) as unknown as LotDetail;

const page = () => <InspectionLotPage workspaceId="w" lotId="l1" />;
const cell = (sample: number) =>
  screen.getByLabelText(`sample ${sample}`) as HTMLInputElement;
const type = (sample: number, value: string) =>
  fireEvent.change(cell(sample), { target: { value } });
const save = () =>
  act(async () => {
    fireEvent.keyDown(cell(1), { key: "Enter", ctrlKey: true });
  });

beforeEach(() => {
  m.lot = lot({}, "a");
  m.decides = false;
  m.record.mockReset();
});
afterEach(cleanup);

describe("inspection lot readings", () => {
  it("keeps typed readings when a second inspector saves theirs", async () => {
    const view = render(page());
    type(1, "10");
    type(2, "10.4");
    cell(2).focus();
    m.lot = lot({ 2: 9.5, 3: 9.8 }, "b");
    view.rerender(page());
    expect(cell(1).value).toBe("10");
    expect(cell(2).value).toBe("10.4");
    expect(cell(3).value).toBe("9.8");
    expect(document.activeElement).toBe(cell(2));
    m.record.mockResolvedValue({});
    await save();
    // Only the cells typed here are sent.
    expect(
      m.record.mock.calls[0]?.[0].readings.map(
        (row: { sampleIndex: number; numberValue: number }) => [
          row.sampleIndex,
          row.numberValue,
        ],
      ),
    ).toEqual([
      [1, 10],
      [2, 10.4],
    ]);
  });

  it("shows what was saved, keeps later typing and the rows opened", async () => {
    const view = render(page());
    fireEvent.click(
      screen.getByRole("button", { name: "quality:lots.showMoreSamples" }),
    );
    let finish = () => {};
    m.record.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    type(1, "10,5");
    await save();
    type(2, "9.9");
    m.lot = lot({ 1: 10.5 }, "b");
    view.rerender(page());
    await act(async () => finish());
    expect(cell(1).value).toBe("10.5");
    expect(cell(2).value).toBe("9.9");
    expect(cell(60)).toBeTruthy();
    m.record.mockResolvedValue({});
    await save();
    expect(m.record.mock.calls[1]?.[0].readings).toHaveLength(1);
  });

  it("drops a cell typed back to its saved reading", () => {
    m.lot = lot({ 1: 10 }, "a");
    const view = render(page());
    type(1, "11");
    type(1, "10");
    m.lot = lot({ 1: 9.7 }, "b");
    view.rerender(page());
    expect(cell(1).value).toBe("9.7");
  });
});

describe("partial acceptance", () => {
  it("is offered, but not for a final lot", () => {
    m.decides = true;
    const view = render(page());
    expect(screen.queryByText("quality:lots.partial.toggle")).not.toBeNull();
    m.lot = { ...lot({}, "b"), source: "final" };
    view.rerender(page());
    expect(screen.queryByText("quality:lots.partial.toggle")).toBeNull();
  });

  it("takes only a part above zero and below the lot size", () => {
    expect(partOfLot("7", "10")).toBe(true);
    expect(partOfLot(" 2.5 ", "10")).toBe(true);
    expect(partOfLot("0", "10")).toBe(false);
    expect(partOfLot("10", "10")).toBe(false);
    expect(partOfLot("12", "10")).toBe(false);
    expect(partOfLot("-1", "10")).toBe(false);
    expect(partOfLot("abc", "10")).toBe(false);
    expect(partOfLot("", "10")).toBe(false);
  });

  it("says what the rest of the lot is", () => {
    expect(restOfLot("7", "10")).toBe(3);
    expect(restOfLot("0.1", "0.3")).toBe(0.2);
  });
});
