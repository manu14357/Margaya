import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import MyBriefWidget from "./my-brief-widget";

const mocks = vi.hoisted(() => ({
  markdownLoaded: vi.fn(),
  start: vi.fn(),
  stream: { status: "idle", text: "", errorKey: null as string | null },
  plant: [] as unknown[],
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params = {},
  }: {
    children: ReactNode;
    to: string;
    params?: Record<string, string>;
  }) => (
    <a href={to.replace(/\$(\w+)/g, (_, key: string) => params[key] ?? "")}>
      {children}
    </a>
  ),
}));
// The real renderer: the test checks the summary still renders as Markdown.
vi.mock("@/components/ai/ai-markdown", async (importOriginal) => {
  mocks.markdownLoaded();
  return importOriginal();
});
vi.mock("@/components/editor/ai/use-ai-locale", () => ({
  useAiLocale: () => null,
}));
vi.mock("@/hooks/queries/ai/use-ai", () => ({
  useAiAvailability: () => ({ available: true }),
}));
vi.mock("@/hooks/use-ai-text-stream", () => ({
  useAiTextStream: () => ({ ...mocks.stream, start: mocks.start }),
}));
const group = { total: 0, items: [] };
vi.mock("@/hooks/queries/insight/use-insight", () => ({
  useMyBrief: () => ({
    data: {
      overdue: {
        total: 1,
        items: [
          {
            id: "t1",
            key: "WEB-1",
            title: "Fix login",
            projectId: "p1",
            projectName: "Web",
          },
        ],
      },
      dueToday: group,
      blocked: group,
      mentions: group,
      following: group,
      plant: mocks.plant,
    },
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));

afterEach(() => {
  cleanup();
  mocks.stream = { status: "idle", text: "", errorKey: null };
  mocks.plant = [];
  vi.clearAllMocks();
});

describe("MyBriefWidget summary", () => {
  it("loads the Markdown renderer only for a summary, then renders it", async () => {
    const { rerender } = render(
      <MyBriefWidget workspaceId="w1" onOpenTask={vi.fn()} />,
    );
    expect(screen.getByText("Fix login")).toBeInTheDocument();
    expect(mocks.markdownLoaded).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "insight:myBrief.summarize" }),
    );
    expect(mocks.start).toHaveBeenCalledTimes(1);

    mocks.stream = {
      status: "done",
      text: "One task is **overdue**.",
      errorKey: null,
    };
    rerender(<MyBriefWidget workspaceId="w1" onOpenTask={vi.fn()} />);
    expect(
      await screen.findByText("overdue", { selector: "strong" }),
    ).toBeInTheDocument();
    expect(mocks.markdownLoaded).toHaveBeenCalledTimes(1);
  });
});

describe("MyBriefWidget for the plant", () => {
  it("links late orders and opens a task that waits", async () => {
    const openTask = vi.fn();
    mocks.plant = [
      {
        kind: "late_deliveries",
        total: 1,
        items: [
          {
            type: "purchase_order",
            id: "po1",
            number: "PO-00012",
            title: "Acme",
            date: "2027-03-01",
            projectId: null,
          },
        ],
      },
      {
        kind: "approvals",
        total: 1,
        items: [
          {
            type: "task",
            id: "t9",
            number: "WEB-9",
            title: "Approve the plan",
            date: null,
            projectId: "p1",
          },
        ],
      },
    ];
    mocks.stream = {
      status: "done",
      text: "[PO-00012] is late, [PO-99999] is not listed.",
      errorKey: null,
    };
    render(<MyBriefWidget workspaceId="w1" onOpenTask={openTask} />);
    const href = "/dashboard/workspace/w1/purchasing/orders/po1";
    expect(screen.getByText("Acme").closest("a")).toHaveAttribute("href", href);
    // The summary may name what is listed; a number it made up stays text.
    expect(
      await screen.findByRole("link", { name: "PO-00012" }),
    ).toHaveAttribute("href", href);
    expect(screen.queryByRole("link", { name: "PO-99999" })).toBeNull();
    fireEvent.click(screen.getByText("Approve the plan"));
    expect(openTask).toHaveBeenCalledWith("t9", "p1");
  });
});
