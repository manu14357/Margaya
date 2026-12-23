import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangeRequest } from "@/fetchers/change-request/change-request";
import { ChangeRequestApproval } from "./change-request-approval";
import { ChangeRequestDiffView, OpenWorkView } from "./change-request-review";
import { useReleaseProblemText } from "./change-request-ui";

const m = vi.hoisted(() => ({
  approvals: undefined as unknown,
  diff: undefined as unknown,
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: React.ReactNode }) => (
    <a href="#x">{children}</a>
  ),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => {
      const known = !key.endsWith(".mystery");
      if (!known) return String(values?.defaultValue);
      return values ? `${key} ${JSON.stringify(values)}` : key;
    },
    i18n: { language: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/hooks/queries/task-approval/use-task-approvals", () => ({
  useTaskApprovals: () => ({ data: m.approvals }),
}));
vi.mock("@/components/task-approval/task-approval-dialog", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div role="dialog">approval record</div> : null,
}));
vi.mock("@/components/file-preview/file-preview-dialog", () => ({
  useFilePreview: () => ({ open: vi.fn() }),
}));
vi.mock("@/hooks/queries/change-request/use-change-requests", () => ({
  useChangeRequestDiff: () => ({
    data: m.diff,
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useChangeRequestImpact: () => ({ data: undefined, isPending: true }),
}));

const change = (stage: string, state: string) =>
  ({
    id: "cr1",
    taskId: "t1",
    projectId: "p1",
    stage,
    approval: { requestId: "r1", state },
  }) as unknown as ChangeRequest;

const round = (
  status: string,
  approver: Record<string, unknown>,
  decide = false,
) => ({
  current: {
    id: "r1",
    status,
    approvedCount: 0,
    requiredCount: 1,
    approvers: [
      {
        id: "a1",
        name: "Rhea",
        decision: null,
        decidedAt: null,
        comment: null,
        isTurn: status === "pending",
        ...approver,
      },
    ],
  },
  can: { decide },
});

beforeEach(() => {
  m.approvals = undefined;
  m.diff = undefined;
});
afterEach(cleanup);

describe("ChangeRequestApproval", () => {
  it("gives the approver whose turn it is the decision where the change is", () => {
    m.approvals = round("pending", {}, true);
    render(
      <ChangeRequestApproval changeRequest={change("in_review", "pending")} />,
    );
    screen
      .getByRole("button", { name: "changeRequests:approval.decide" })
      .click();
    expect(screen.queryByText("changeRequests:approval.view")).toBeNull();
  });

  it("shows why it was rejected and what comes next", () => {
    m.approvals = round("rejected", {
      decision: "rejected",
      decidedAt: "2026-12-09T10:00:00.000Z",
      comment: "Use six bolts",
    });
    // The rejection sent it back to draft: the refused round stays.
    render(<ChangeRequestApproval changeRequest={change("draft", "none")} />);
    expect(screen.getByText("Use six bolts")).toBeTruthy();
    expect(
      screen.getByText("changeRequests:approval.afterRejection"),
    ).toBeTruthy();
  });

  it("keeps the refused round on the draft, and only a refused one", () => {
    m.approvals = round("rejected", {
      decision: "rejected",
      comment: "Use six bolts",
    });
    render(<ChangeRequestApproval changeRequest={change("draft", "none")} />);
    expect(screen.getByText("changeRequests:approval.lastReview")).toBeTruthy();
    expect(screen.getByText("Use six bolts")).toBeTruthy();
    cleanup();
    m.approvals = round("cancelled", {});
    const { container } = render(
      <ChangeRequestApproval changeRequest={change("draft", "none")} />,
    );
    expect(container.textContent).toBe("");
  });
});

describe("ChangeRequestDiffView", () => {
  const item = { id: "i1", number: "IT-1", revision: "", name: "Shaft" };
  const diffItem = {
    changeItemId: "c1",
    changeType: "revision",
    item,
    newItem: { ...item, id: "i2", revision: "A" },
    baseVersion: 1,
    draftVersion: 1,
    unchanged: false,
    properties: [],
    bomLines: [],
    operations: [],
    files: [],
  };

  it("shows old and new side by side and skips defaults on added rows", () => {
    m.diff = {
      items: [
        {
          ...diffItem,
          bomLines: [
            {
              kind: "changed",
              key: "bar",
              label: "Steel bar",
              fields: [{ field: "quantity", from: "0.35", to: "0.42" }],
            },
            {
              kind: "added",
              key: "bolt",
              label: "Bolt",
              fields: [
                { field: "quantity", from: null, to: "6" },
                { field: "scrapPercent", from: null, to: "0" },
              ],
            },
          ],
        },
      ],
    };
    render(<ChangeRequestDiffView workspaceId="w1" changeRequestId="cr1" />);
    const bar = screen.getByText("Steel bar").closest("li") as HTMLElement;
    expect(within(bar).getByText("0.35")).toBeTruthy();
    expect(within(bar).getByText("0.42")).toBeTruthy();
    const bolt = screen.getByText("Bolt").closest("li") as HTMLElement;
    expect(bolt.textContent).toContain("6");
    expect(bolt.textContent).not.toContain("scrapPercent");
  });

  it("shows a new part's values without an empty old side", () => {
    m.diff = {
      items: [
        {
          ...diffItem,
          changeType: "new_part",
          item: null,
          baseVersion: null,
          properties: [{ field: "name", from: null, to: "Bracket" }],
        },
      ],
    };
    render(<ChangeRequestDiffView workspaceId="w1" changeRequestId="cr1" />);
    expect(screen.getByText("Bracket")).toBeTruthy();
    expect(screen.queryByText("changeRequests:diff.empty")).toBeNull();
  });

  it("opens the files of a changed file row", () => {
    const file = { id: "f1", mimeType: "image/png", size: 10 };
    m.diff = {
      items: [
        {
          ...diffItem,
          files: [
            {
              kind: "changed",
              key: "drawing",
              label: "drawing.png",
              fields: [{ field: "size", from: "10", to: "20" }],
              file: { from: file, to: { ...file, id: "f2", size: 20 } },
            },
          ],
        },
      ],
    };
    render(<ChangeRequestDiffView workspaceId="w1" changeRequestId="cr1" />);
    expect(
      screen.getByRole("button", { name: /changeRequests:diff.openFile/ })
        .textContent,
    ).toContain("changeRequests:diff.compare");
  });
});

describe("useReleaseProblemText", () => {
  function Problem({ code }: { code: string }) {
    const text = useReleaseProblemText();
    return <p>{text({ code, message: "From the API" } as never)}</p>;
  }

  it("translates change request checks and keeps the API's text for others", () => {
    render(<Problem code="change_request.draft_empty" />);
    expect(
      screen.getByText(/changeRequests:release.problems.draft_empty/),
    ).toBeTruthy();
    cleanup();
    render(<Problem code="posting.period_closed" />);
    expect(screen.getByText("From the API")).toBeTruthy();
    cleanup();
    render(<Problem code="change_request.mystery" />);
    expect(screen.getByText("From the API")).toBeTruthy();
  });
});

describe("OpenWorkView", () => {
  const none = {
    workOrders: null,
    purchaseLines: null,
    salesLines: null,
    stock: null,
  };

  it("shows nothing when the reader may see none of it", () => {
    const { container } = render(<OpenWorkView open={none} workspaceId="w1" />);
    expect(container.textContent).toBe("");
  });

  it("says so when nothing is open and nothing is in stock", () => {
    render(
      <OpenWorkView
        open={{
          ...none,
          workOrders: { rows: [], more: 0 },
          stock: { onHand: "0", available: "0", sites: [] },
        }}
        workspaceId="w1"
      />,
    );
    expect(screen.getByText("changeRequests:impact.open.none")).toBeTruthy();
  });

  it("lists stock, work orders and order lines, and what is not shown", () => {
    render(
      <OpenWorkView
        open={{
          workOrders: {
            rows: [
              {
                id: "wo1",
                number: "WO-7",
                status: "released",
                role: "makes",
                quantity: "10",
                dueDate: "2030-01-10",
                taskId: "t1",
                projectId: "p1",
              },
            ],
            more: 2,
          },
          purchaseLines: {
            rows: [
              {
                id: "l1",
                orderId: "po1",
                number: "PO-3",
                status: "released",
                supplierName: "Steel Co",
                quantity: "60",
                dueDate: null,
              },
            ],
            more: 0,
          },
          salesLines: { rows: [], more: 0 },
          stock: {
            onHand: "40",
            available: "40",
            sites: [
              { siteId: "s1", name: "Main", onHand: "30" },
              { siteId: "s2", name: "North", onHand: "10" },
            ],
          },
        }}
        workspaceId="w1"
      />,
    );
    expect(screen.getByText("WO-7")).toBeTruthy();
    expect(screen.getByText("changeRequests:impact.open.makes")).toBeTruthy();
    expect(screen.getByText("PO-3")).toBeTruthy();
    expect(screen.getByText("Steel Co")).toBeTruthy();
    expect(
      screen.getByText(/changeRequests:impact.open.more .*"count":2/),
    ).toBeTruthy();
    expect(
      screen.queryByText("changeRequests:impact.open.salesLines"),
    ).toBeNull();
    expect(screen.getByText(/Main 30 · North 10/)).toBeTruthy();
  });
});
