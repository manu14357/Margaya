import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IssueDetail, IssueLine } from "@/fetchers/quality/quality";
import { IssueLinesSection } from "./issue-lines-section";

const m = vi.hoisted(() => ({ mayHold: true, hold: vi.fn() }));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("@tanstack/react-router", () => ({ Link: () => null }));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ isEnabled: () => true }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canHoldLots: () => m.mayHold,
    canReadItems: () => false,
    canReadLots: () => false,
  }),
}));
vi.mock("@/hooks/mutations/quality/use-quality-mutations", () => {
  const idle = () => ({
    mutate: vi.fn(),
    mutateAsync: vi.fn(),
    isPending: false,
  });
  return {
    useAddLine: idle,
    useDeleteLine: idle,
    useSetDisposition: idle,
    useUpdateLine: idle,
    useHoldIssueLots: () => ({ mutate: m.hold, isPending: false }),
  };
});
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// The step that carries out a decision has its own test.
vi.mock("./issue-line-step", () => ({ IssueLineStep: () => null }));
vi.mock("@/components/signatures/use-signature-step", () => ({
  useSignatureStep: () => ({ run: vi.fn(), dialog: null }),
}));

const line = (values: Partial<IssueLine> = {}) =>
  ({
    id: "l1",
    itemId: null,
    description: "Bracket",
    lotId: "lot1",
    lotOrSerial: "B-LOT-1",
    quantity: "4",
    disposition: "pending",
    decidedAt: null,
    decidedBy: null,
    note: null,
    holdSuggested: true,
    ...values,
  }) as IssueLine;

const show = (lines: IssueLine[], closedAt: string | null = null) =>
  render(
    <IssueLinesSection
      workspaceId="w1"
      issue={{ id: "i1", closedAt, lineItems: lines } as unknown as IssueDetail}
      canEdit={false}
      canDecide={false}
    />,
  );

beforeEach(() => {
  m.mayHold = true;
  m.hold.mockReset();
});
afterEach(cleanup);

describe("an NCR that suggests holding its lots", () => {
  it("lets someone with lot:hold hold them", () => {
    show([line()]);
    expect(screen.getByRole("status")).toHaveTextContent(
      "quality:lines.holdSuggested",
    );
    expect(screen.getByText("quality:lines.holdSuggestedBadge")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "quality:lines.holdLots" }),
    );
    expect(m.hold).toHaveBeenCalledTimes(1);
  });

  it("asks someone without lot:hold to find someone who has it", () => {
    m.mayHold = false;
    show([line()]);
    expect(screen.getByRole("status")).toHaveTextContent(
      "quality:lines.holdSuggestedAsk",
    );
    expect(
      screen.queryByRole("button", { name: "quality:lines.holdLots" }),
    ).toBeNull();
  });

  it("says nothing when no lot waits for a hold, or the NCR is closed", () => {
    show([line({ holdSuggested: false })]);
    expect(screen.queryByRole("status")).toBeNull();
    cleanup();
    show([line()], "2026-12-01T00:00:00.000Z");
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText("quality:lines.holdSuggestedBadge")).toBeNull();
  });
});
