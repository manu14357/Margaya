import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCommentUi } from "@/lib/comment-threads/comment-ui-store";
import type { CommentThread, ThreadComment } from "@/types/comment-thread";
import type { Page } from "@/types/page";
import PageComments from "./page-comments";
import PageWatchButton from "./page-watch-button";

const m = vi.hoisted(() => ({
  threads: [] as unknown[],
  canComment: true,
  query: { isPending: false, isError: false },
  subscription: null as { pageId: string; subscribed: boolean } | null,
  online: true,
  create: vi.fn(),
  reply: vi.fn(),
  update: vi.fn(),
  resolve: vi.fn(),
  removeThread: vi.fn(),
  removeComment: vi.fn(),
  react: vi.fn(),
  toggle: vi.fn(),
  refetch: vi.fn(),
  error: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options?.name ? `${key}(${options.name})` : key,
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/components/activity/comment-editor", () => ({
  default: ({
    value,
    onChange,
    readOnly,
    placeholder,
  }: {
    value: string;
    onChange?: (value: string) => void;
    readOnly?: boolean;
    placeholder?: string;
  }) =>
    readOnly ? (
      <p>{value}</p>
    ) : (
      <textarea
        aria-label={placeholder}
        value={value}
        onChange={(event) => onChange?.(event.target.value)}
      />
    ),
}));
vi.mock("@/components/providers/auth-provider/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: "u1", name: "Ada" } }),
}));
vi.mock("@/hooks/use-is-online", () => ({ useIsOnline: () => m.online }));
vi.mock("@/hooks/queries/comment-thread/use-comment-threads", () => ({
  useCommentThreads: () => ({
    ...m.query,
    isSuccess: !m.query.isPending && !m.query.isError,
    data:
      m.query.isPending || m.query.isError
        ? undefined
        : { canComment: m.canComment, threads: m.threads },
    refetch: m.refetch,
  }),
}));
vi.mock(
  "@/hooks/mutations/comment-thread/use-comment-thread-mutations",
  () => ({
    useCreateCommentThread: () => ({ mutateAsync: m.create, isPending: false }),
    useReplyToCommentThread: () => ({ mutateAsync: m.reply, isPending: false }),
    useUpdateThreadComment: () => ({ mutateAsync: m.update, isPending: false }),
    useResolveCommentThread: () => ({ mutate: m.resolve, isPending: false }),
    useDeleteCommentThread: () => ({
      mutate: m.removeThread,
      isPending: false,
    }),
    useDeleteThreadComment: () => ({
      mutate: m.removeComment,
      isPending: false,
    }),
    useToggleThreadReaction: () => ({ mutate: m.react, isPending: false }),
  }),
);
vi.mock("@/hooks/queries/page/use-page-comments", () => ({
  usePageSubscription: () => ({ data: m.subscription, isPending: false }),
}));
vi.mock("@/hooks/mutations/page/use-page-comment-mutations", () => ({
  useTogglePageSubscription: () => ({ mutate: m.toggle, isPending: false }),
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: m.error },
}));

function comment(overrides: Partial<ThreadComment> = {}): ThreadComment {
  return {
    id: "c1",
    threadId: "t1",
    userId: "u1",
    content: "Looks good",
    createdAt: "2026-10-10T08:00:00.000Z",
    updatedAt: "2026-10-10T08:00:00.000Z",
    user: { name: "Ada", image: null },
    reactions: [],
    canEdit: true,
    canDelete: true,
    ...overrides,
  };
}

function thread(overrides: Partial<CommentThread> = {}): CommentThread {
  return {
    id: "t1",
    targetType: "page",
    pageId: "page_1",
    whiteboardId: null,
    anchorKind: "text",
    anchor: { start: "AQ==", end: "Ag==" },
    quote: "the launch date",
    createdBy: { id: "u1", name: "Ada", image: null },
    resolvedAt: null,
    resolvedBy: null,
    createdAt: "2026-10-10T08:00:00.000Z",
    updatedAt: "2026-10-10T08:00:00.000Z",
    canDelete: true,
    comments: [comment()],
    ...overrides,
  };
}

function page(archivedAt: string | null = null): Page {
  return { id: "page_1", archivedAt } as unknown as Page;
}

beforeEach(() => {
  m.threads = [];
  m.canComment = true;
  m.online = true;
  m.query = { isPending: false, isError: false };
  m.subscription = null;
  for (const fn of [
    m.create,
    m.reply,
    m.update,
    m.resolve,
    m.removeThread,
    m.removeComment,
    m.react,
    m.toggle,
    m.refetch,
    m.error,
  ]) {
    fn.mockReset();
  }
  useCommentUi.setState({
    draft: null,
    active: null,
    panelRequest: null,
    placingOn: null,
  });
});
afterEach(cleanup);

describe("PageComments", () => {
  it("shows the empty state and starts a page-level thread", async () => {
    m.create.mockResolvedValue(thread({ id: "t9" }));
    render(<PageComments page={page()} />);
    expect(screen.getByText("common:commentThreads.emptyTitle")).toBeTruthy();

    fireEvent.change(
      screen.getByLabelText("common:commentThreads.pagePlaceholder"),
      {
        target: { value: "First thought" },
      },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "common:commentThreads.add" }),
    );
    await waitFor(() =>
      expect(m.create).toHaveBeenCalledWith({ content: "First thought" }),
    );
  });

  it("starts an anchored thread from a draft and focuses it", async () => {
    m.create.mockResolvedValue(thread({ id: "t9" }));
    useCommentUi.getState().startDraft({
      target: { type: "page", id: "page_1" },
      anchor: { kind: "text", start: "AQ==", end: "Ag==", quote: "Q3 plan" },
    });
    render(<PageComments page={page()} />);
    expect(screen.getByText("Q3 plan")).toBeTruthy();

    fireEvent.change(
      screen.getByLabelText("common:commentThreads.placeholder"),
      {
        target: { value: "Is this right?" },
      },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "common:commentThreads.add" }),
    );
    await waitFor(() =>
      expect(m.create).toHaveBeenCalledWith({
        content: "Is this right?",
        anchor: { kind: "text", start: "AQ==", end: "Ag==", quote: "Q3 plan" },
      }),
    );
    await waitFor(() =>
      expect(useCommentUi.getState().active).toEqual({
        targetId: "page_1",
        threadId: "t9",
      }),
    );
    expect(useCommentUi.getState().draft).toBeNull();
  });

  it("filters open, resolved and my threads", () => {
    m.threads = [
      thread({ id: "t1", quote: "open one" }),
      thread({
        id: "t2",
        quote: "done one",
        resolvedAt: "2026-10-11T08:00:00.000Z",
        resolvedBy: { id: "u2", name: "Ben", image: null },
      }),
      thread({
        id: "t3",
        quote: "not mine",
        createdBy: { id: "u2", name: "Ben", image: null },
        comments: [comment({ id: "c3", userId: "u2" })],
      }),
    ];
    render(<PageComments page={page()} />);
    expect(screen.getByText("open one")).toBeTruthy();
    expect(screen.getByText("not mine")).toBeTruthy();
    expect(screen.queryByText("done one")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", {
        name: "common:commentThreads.filters.resolved",
      }),
    );
    expect(screen.getByText("done one")).toBeTruthy();
    expect(
      screen.getByText("common:commentThreads.resolvedBy(Ben)"),
    ).toBeTruthy();
    expect(screen.queryByText("open one")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", {
        name: "common:commentThreads.filters.mine",
      }),
    );
    expect(screen.getByText("open one")).toBeTruthy();
    expect(screen.getByText("done one")).toBeTruthy();
    expect(screen.queryByText("not mine")).toBeNull();
  });

  it("replies, and resolves a thread", async () => {
    m.reply.mockResolvedValue(thread());
    m.threads = [thread()];
    render(<PageComments page={page()} />);

    fireEvent.click(
      screen.getByRole("button", { name: "common:commentThreads.resolve" }),
    );
    expect(m.resolve).toHaveBeenCalledWith(
      { threadId: "t1", resolved: true },
      expect.anything(),
    );

    fireEvent.click(
      screen.getByRole("button", { name: "common:commentThreads.reply" }),
    );
    fireEvent.change(
      screen.getByLabelText("common:commentThreads.replyPlaceholder"),
      {
        target: { value: "Agreed" },
      },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "common:commentThreads.reply" }),
    );
    await waitFor(() =>
      expect(m.reply).toHaveBeenCalledWith({
        threadId: "t1",
        content: "Agreed",
      }),
    );
  });

  it("deletes the whole thread from its first comment after confirming", async () => {
    m.threads = [thread()];
    render(<PageComments page={page()} />);
    fireEvent.click(
      screen.getByRole("button", { name: "common:commentThreads.commentMenu" }),
    );
    fireEvent.click(
      await screen.findByText("common:commentThreads.deleteThread"),
    );
    expect(m.removeThread).not.toHaveBeenCalled();
    expect(
      screen.getByText("common:commentThreads.deleteThreadTitle"),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "common:commentThreads.delete" }),
    );
    expect(m.removeThread).toHaveBeenCalledWith("t1", expect.anything());
  });

  it("explains an archived page and hides the composer", () => {
    m.canComment = false;
    m.threads = [thread()];
    render(<PageComments page={page("2026-10-01T00:00:00.000Z")} />);
    expect(screen.getByText("pages:comments.archivedNote")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "common:commentThreads.reply" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "common:commentThreads.resolve" }),
    ).toBeNull();
  });

  it("turns sending off while offline", () => {
    m.online = false;
    render(<PageComments page={page()} />);
    fireEvent.change(
      screen.getByLabelText("common:commentThreads.pagePlaceholder"),
      {
        target: { value: "Later" },
      },
    );
    expect(screen.getByText("pages:comments.offline")).toBeTruthy();
    expect(
      (
        screen.getByRole("button", {
          name: "common:commentThreads.add",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("shows the loading and error states", () => {
    m.query = { isPending: true, isError: false };
    const { container, rerender } = render(<PageComments page={page()} />);
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();

    m.query = { isPending: false, isError: true };
    rerender(<PageComments page={page()} />);
    fireEvent.click(
      screen.getByRole("button", { name: "common:commentThreads.retry" }),
    );
    expect(m.refetch).toHaveBeenCalled();
  });
});

describe("PageWatchButton", () => {
  it("offers to watch, and to stop watching", async () => {
    const { TooltipProvider } = await import("@/components/ui/tooltip");
    m.subscription = { pageId: "page_1", subscribed: false };
    const { rerender } = render(
      <TooltipProvider>
        <PageWatchButton pageId="page_1" />
      </TooltipProvider>,
    );

    const watch = screen.getByRole("button", { name: "pages:watch.watch" });
    expect(watch.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(watch);
    expect(m.toggle).toHaveBeenCalledWith(true, expect.anything());

    m.subscription = { pageId: "page_1", subscribed: true };
    rerender(
      <TooltipProvider>
        <PageWatchButton pageId="page_1" />
      </TooltipProvider>,
    );
    const stop = screen.getByRole("button", { name: "pages:watch.unwatch" });
    expect(stop.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(stop);
    expect(m.toggle).toHaveBeenLastCalledWith(false, expect.anything());
  });
});
