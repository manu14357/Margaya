import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { type ReactElement, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Suggestion } from "@/fetchers/people/suggestions";
import { splitTitle } from "./course-page-draft";
import { GroupIdeasButton } from "./idea-help";
import { ImportMatch } from "./import-match";
import { JobSummaryDraft } from "./job-summary";
import { helpSources, PageHelpDialog } from "./page-help-dialog";
import { QuestionDraftsButton } from "./question-drafts";

const m = vi.hoisted(() => ({
  available: true,
  disabledApps: [] as string[],
  api: {
    listJobNotes: vi.fn(),
    streamJobSummary: vi.fn(),
    groupIdeas: vi.fn(),
    streamIdeaAnswer: vi.fn(),
    draftQuestions: vi.fn(),
    streamCoursePage: vi.fn(),
    matchImport: vi.fn(),
    streamPageHelp: vi.fn(),
  },
}));

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/fetchers/ai/people", () => m.api);
vi.mock("@/hooks/queries/ai/use-ai", () => ({
  useAiAvailability: (_project: unknown, app?: string) => ({
    available: m.available && !(app && m.disabledApps.includes(app)),
    data: { disabledApps: m.disabledApps },
  }),
}));
vi.mock("@/hooks/queries/workspace/use-active-workspace", () => ({
  default: () => ({ data: { id: "w1" } }),
}));
vi.mock("@/hooks/queries/workspace-app/use-workspace-apps", () => ({
  useWorkspaceApps: () => ({ isEnabled: () => true }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({ canReadControlledDocuments: () => false }),
}));
vi.mock("@/hooks/queries/project/use-get-projects", () => ({
  default: () => ({ data: [] }),
}));
vi.mock("@/hooks/queries/page/use-get-pages", () => ({
  useGetPages: () => ({ data: undefined }),
}));
vi.mock("@/hooks/queries/quality/use-documents", () => ({
  useDocuments: () => ({ data: undefined }),
}));
vi.mock("@/components/editor/ai/use-ai-locale", () => ({
  useAiLocale: () => "en-US",
}));

const show = (ui: ReactElement) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {ui}
    </QueryClientProvider>,
  );
const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));

type Handlers = {
  onMeta?: (meta: unknown) => void;
  onDelta?: (text: string) => void;
  onError?: (error: { code: string; message: string }) => void;
  onDone?: (done: unknown) => void;
};

beforeEach(() => {
  m.available = true;
  m.disabledApps = [];
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("drafted quiz questions", () => {
  const draft = (prompt: string, more = {}) => ({
    kind: "single",
    prompt,
    options: [
      { id: "a", text: "Gloves" },
      { id: "b", text: "Sandals" },
    ],
    correct: ["a"],
    quote: "Wear gloves.",
    sourceTitle: "Press safety",
    sure: true,
    ...more,
  });

  it("hands over only the approved ones, after every one is decided", async () => {
    m.api.draftQuestions.mockResolvedValue({
      questions: [
        draft("What do you wear?"),
        draft("How hot is it?", { sure: false, quote: null }),
      ],
      truncated: false,
    });
    const approve = vi.fn();
    show(
      <QuestionDraftsButton
        workspaceId="w1"
        courseId="c1"
        hasPages
        onApprove={approve}
      />,
    );
    press("Draft questions");
    press("Write the questions");
    expect(await screen.findByText("What do you wear?")).toBeInTheDocument();
    expect(m.api.draftQuestions.mock.calls[0]?.[0]).toMatchObject({
      source: { type: "course" },
      count: 5,
    });
    expect(screen.getByText("Check")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "2 questions to decide" }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getAllByRole("button", { name: "Approve" })[0] as HTMLElement,
    );
    expect(approve).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getAllByRole("button", { name: "Skip" })[1] as HTMLElement,
    );
    press("Add 1 question");
    expect(approve).toHaveBeenCalledWith([
      expect.objectContaining({ prompt: "What do you wear?" }),
    ]);
  });

  it("is gone while AI is off for the app", () => {
    m.disabledApps = ["training"];
    show(
      <QuestionDraftsButton
        workspaceId="w1"
        courseId="c1"
        hasPages
        onApprove={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("matching an import file", () => {
  const found = {
    targets: [
      { key: "number", label: "number", required: true, options: [] },
      {
        key: "supply",
        label: "supply",
        required: false,
        options: ["make", "buy"],
      },
    ],
    columns: [
      { index: 0, header: "Part no", target: "number", how: "ai", sure: false },
      { index: 1, header: "Source", target: "supply", how: "name", sure: true },
    ],
    values: [
      { target: "supply", from: "Bought", to: "buy", how: "ai", sure: true },
    ],
    aiUsed: true,
  };
  const FILE = "Part no,Source\nP-1,Bought\n";

  function Dialog({ onApply }: { onApply: (csv: string) => void }) {
    const [csv, setCsv] = useState(FILE);
    return (
      <ImportMatch
        kind="items"
        csv={csv}
        onApply={(next) => {
          setCsv(next);
          onApply(next);
        }}
      />
    );
  }

  it("changes the file only when the match is taken, and can go back", async () => {
    m.api.matchImport.mockResolvedValue(found);
    const apply = vi.fn();
    show(<Dialog onApply={apply} />);
    press("Help match the columns");
    expect(await screen.findByText("Bought")).toBeInTheDocument();
    expect(screen.getByText("Check")).toBeInTheDocument();
    expect(apply).not.toHaveBeenCalled();
    press("Use this match");
    expect(apply).toHaveBeenLastCalledWith("number,supply\nP-1,buy\n");
    press("Undo");
    expect(apply).toHaveBeenLastCalledWith(FILE);
  });

  it("shows nothing without a file, or while AI is off for its app", () => {
    show(<ImportMatch kind="items" csv="" onApply={vi.fn()} />);
    m.disabledApps = ["items"];
    show(<ImportMatch kind="items" csv={FILE} onApply={vi.fn()} />);
    // Customers belong to two apps: one that is on is enough.
    m.disabledApps = ["sales", "service"];
    show(<ImportMatch kind="customers" csv={FILE} onApply={vi.fn()} />);
    expect(screen.queryByRole("button")).toBeNull();
    m.disabledApps = ["sales"];
    show(<ImportMatch kind="customers" csv={FILE} onApply={vi.fn()} />);
    expect(screen.getByRole("button")).toBeInTheDocument();
  });
});

describe("a draft from the job's notes", () => {
  it("starts with only the notes that are public already", async () => {
    m.api.listJobNotes.mockResolvedValue([
      { id: "findings", kind: "findings", text: "Worn seal", shared: false },
      { id: "c1", kind: "comment", text: "Seal replaced", shared: true },
    ]);
    m.api.streamJobSummary.mockImplementation(
      async (_input: unknown, on: Handlers) => {
        on.onDelta?.("We replaced the seal.");
        on.onDone?.({});
        return "We replaced the seal.";
      },
    );
    const use = vi.fn();
    show(<JobSummaryDraft workspaceId="w1" jobId="j1" onUse={use} />);
    press("Draft from the job's notes");
    const boxes = await screen.findAllByRole("checkbox");
    expect(boxes[0]).not.toBeChecked();
    expect(boxes[1]).toBeChecked();
    press("Write the draft");
    await screen.findByText("We replaced the seal.");
    expect(m.api.streamJobSummary.mock.calls[0]?.[0]).toMatchObject({
      noteIds: ["c1"],
    });
    press("Use this");
    expect(use).toHaveBeenCalledWith("We replaced the seal.");
  });
});

describe("grouping ideas", () => {
  const ideas = ["i1", "i2", "i3"].map((id) => ({
    id,
    title: `Idea ${id}`,
  })) as Suggestion[];

  it("shows groups of ideas that are on the page and opens one", async () => {
    m.api.groupIdeas.mockResolvedValue({
      groups: [
        { title: "Carts", summary: "", ideaIds: ["i1", "i2"], sure: true },
        { title: "Gone", summary: "", ideaIds: ["i3", "closed"], sure: true },
      ],
      leftOut: 0,
    });
    const open = vi.fn();
    show(<GroupIdeasButton workspaceId="w1" ideas={ideas} onOpen={open} />);
    press("Group similar");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText("Gone")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Idea i2" }));
    expect(open).toHaveBeenCalledWith("i2");
  });

  it("needs a few ideas to be worth it", () => {
    show(
      <GroupIdeasButton
        workspaceId="w1"
        ideas={ideas.slice(0, 2)}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("asking about a page", () => {
  const ask = (text: string) => {
    fireEvent.change(screen.getByLabelText("Your question"), {
      target: { value: text },
    });
    press("Ask");
  };

  it("answers with links to the guides", async () => {
    m.api.streamPageHelp.mockImplementation(
      async (_input: unknown, on: Handlers) => {
        on.onMeta?.({
          sources: [
            { title: "Sales: Quotes", url: "https://docs.example.com/sales" },
          ],
        });
        on.onDelta?.("Press **New quote** [1].");
        on.onDone?.({ stop: "end_turn" });
        return "";
      },
    );
    show(
      <PageHelpDialog workspaceId="w1" page="sales.quotes" onClose={vi.fn()} />,
    );
    ask("How do I quote?");
    expect(
      await screen.findByRole("link", { name: "Sales: Quotes" }),
    ).toHaveAttribute("href", "https://docs.example.com/sales");
    expect(m.api.streamPageHelp.mock.calls[0]?.[0]).toMatchObject({
      question: "How do I quote?",
      page: "sales.quotes",
    });
  });

  it("says so when the guides don't cover it", async () => {
    m.api.streamPageHelp.mockImplementation(
      async (_input: unknown, on: Handlers) => {
        on.onError?.({ code: "HTTP_404", message: "" });
        return "";
      },
    );
    show(<PageHelpDialog workspaceId="w1" onClose={vi.fn()} />);
    ask("What is the weather?");
    await waitFor(() =>
      expect(
        screen.getByText(/The guides don't cover this/),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps only real web links", () => {
    expect(
      helpSources({
        sources: [
          { title: "a", url: "javascript:alert(1)" },
          { title: 1, url: "https://x.example" },
        ],
      }),
    ).toEqual([]);
    expect(helpSources(null)).toEqual([]);
  });
});

describe("the title of a drafted page", () => {
  it("is its first heading, if it has one", () => {
    expect(splitTitle("# Press **safety**\n\nWear gloves.")).toEqual({
      title: "Press safety",
      body: "Wear gloves.",
    });
    expect(splitTitle("Wear gloves.\n# Later").title).toBe("");
  });
});
