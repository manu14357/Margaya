import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OfflineTasksState } from "@/lib/offline-tasks/runtime";
import type { OutboxItem } from "@/lib/offline-tasks/store";
import { OfflineIndicator } from "./offline-indicator";
import { OutboxPanel } from "./outbox-panel";
import { QueuedTaskChanges } from "./queued-task-changes";

const runtime = vi.hoisted(() => ({
  state: {} as OfflineTasksState,
  retryChange: vi.fn(),
  discardChange: vi.fn(),
  syncNow: vi.fn(),
  dependents: [] as unknown[],
  blocker: null as unknown,
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: { count?: number; reason?: string }) =>
      options?.reason !== undefined
        ? `${key}:${options.reason}`
        : options?.count !== undefined
          ? `${key}:${options.count}`
          : key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("@/lib/offline-tasks/runtime", () => ({
  useOfflineTasks: () => runtime.state,
  retryChange: runtime.retryChange,
  discardChange: runtime.discardChange,
  syncNow: runtime.syncNow,
  dependentsOfChange: () => runtime.dependents,
  blockerOfChange: () => runtime.blocker,
}));

function item(overrides: Partial<OutboxItem> = {}): OutboxItem {
  return {
    id: "a",
    userId: "u1",
    seq: 1,
    kind: "comment.create",
    payload: {},
    idempotencyKey: "outbox-a",
    workspaceId: null,
    projectId: "p1",
    taskId: "t1",
    summary: "Leak at dock 3",
    state: "waiting",
    attempts: 0,
    nextAttemptAt: 0,
    error: null,
    result: null,
    progress: null,
    createdAt: Date.UTC(2026, 11, 4, 8, 30),
    syncedAt: null,
    ...overrides,
  };
}

function setState(patch: Partial<OfflineTasksState>) {
  runtime.state = {
    enabled: true,
    userId: "u1",
    online: true,
    items: [],
    kept: [],
    needsSignIn: false,
    ...patch,
  };
}

describe("OfflineIndicator", () => {
  beforeEach(() => {
    setState({});
    runtime.dependents = [];
    runtime.blocker = null;
    vi.clearAllMocks();
  });
  afterEach(cleanup);

  it("stays out of the way while online and in sync", () => {
    setState({ items: [item({ state: "synced" })] });
    const { container } = render(<OfflineIndicator />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows nothing where offline capture is off (shared devices)", () => {
    setState({ enabled: false, online: false });
    const { container } = render(<OfflineIndicator />);
    expect(container).toBeEmptyDOMElement();
  });

  it("says the device is offline, with the count of waiting changes", () => {
    setState({
      online: false,
      items: [item(), item({ id: "b", seq: 2 })],
    });
    render(<OfflineIndicator />);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("offline:indicator.");
    expect(status).toHaveTextContent("offline:indicator.offlineHint");
    // One line on phones: the hint is only read out there.
    expect(
      within(status).getByText(/offline:indicator\.offlineHint/),
    ).toHaveClass("max-sm:sr-only");
    expect(
      within(status).getByLabelText("offline:indicator.count:2"),
    ).toHaveTextContent("2");
  });

  it("names changes that need attention once back online", () => {
    setState({
      items: [
        item({
          state: "attention",
          error: { status: 409, message: "This task is locked" },
        }),
      ],
    });
    render(<OfflineIndicator />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "offline:indicator.attention:1",
    );
  });

  it("asks to sign in again when the session ended", () => {
    setState({ online: false, needsSignIn: true, items: [item()] });
    render(<OfflineIndicator />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "offline:indicator.signIn",
    );
  });

  it("opens the outbox panel", async () => {
    setState({ online: false, items: [item()] });
    render(<OfflineIndicator />);
    fireEvent.click(
      screen.getByRole("button", { name: "offline:indicator.open" }),
    );
    expect(
      await screen.findByText("offline:outbox.title", { selector: "h2" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Leak at dock 3")).toBeInTheDocument();
  });
});

describe("OutboxPanel", () => {
  beforeEach(() => {
    setState({});
    runtime.dependents = [];
    runtime.blocker = null;
    vi.clearAllMocks();
  });
  afterEach(cleanup);

  it("lists every change with its sync state in words", () => {
    setState({
      items: [
        item({ id: "1", state: "waiting" }),
        item({ id: "2", state: "syncing", kind: "attachment.upload" }),
        item({ id: "3", state: "synced", kind: "task.status" }),
        item({
          id: "4",
          state: "attention",
          kind: "task.create",
          error: { status: 409, message: "Needs approval first" },
        }),
      ],
    });
    render(<OutboxPanel open onOpenChange={() => undefined} />);
    for (const state of ["waiting", "syncing", "synced", "attention"]) {
      expect(
        screen.getByText(`offline:outbox.states.${state}`),
      ).toBeInTheDocument();
    }
    expect(
      screen.getByText("offline:outbox.serverSaid:Needs approval first"),
    ).toBeInTheDocument();
  });

  it("retries a change that needs attention", async () => {
    setState({
      items: [
        item({
          state: "attention",
          error: { status: 409, message: "Locked" },
        }),
      ],
    });
    render(<OutboxPanel open onOpenChange={() => undefined} />);
    fireEvent.click(
      screen.getByRole("button", { name: "offline:outbox.retry" }),
    );
    await waitFor(() => expect(runtime.retryChange).toHaveBeenCalledWith("a"));
  });

  it("discards only after confirming, naming the changes that go with it", async () => {
    runtime.dependents = [item({ id: "child" })];
    setState({
      items: [
        item({
          kind: "task.create",
          state: "attention",
          error: { status: 404, message: "Project not found" },
        }),
      ],
    });
    render(<OutboxPanel open onOpenChange={() => undefined} />);
    fireEvent.click(
      screen.getByRole("button", { name: "offline:outbox.discard" }),
    );
    expect(runtime.discardChange).not.toHaveBeenCalled();
    expect(
      await screen.findByText(/offline:outbox.discardDependents:1/),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "offline:outbox.discardConfirm" }),
    );
    await waitFor(() =>
      expect(runtime.discardChange).toHaveBeenCalledWith("a"),
    );
  });

  it("syncs on request while changes wait", async () => {
    setState({ items: [item()] });
    render(<OutboxPanel open onOpenChange={() => undefined} />);
    fireEvent.click(
      screen.getByRole("button", { name: "offline:outbox.syncNow" }),
    );
    await waitFor(() => expect(runtime.syncNow).toHaveBeenCalled());
  });

  it("says when a change waits for an earlier one", () => {
    runtime.blocker = item({ id: "earlier" });
    setState({ items: [item()] });
    render(<OutboxPanel open onOpenChange={() => undefined} />);
    expect(screen.getByText("offline:outbox.waitingFor")).toBeInTheDocument();
  });

  it("says plainly when a stock write met changed stock", () => {
    setState({
      items: [
        item({
          id: "s1",
          kind: "stock.move",
          summary: "2 of Bolt from A-01 to B-02.",
          state: "attention",
          error: { status: 422, message: "Only 1 left in A-01." },
        }),
        item({
          id: "s2",
          kind: "stock.count",
          state: "attention",
          error: { status: 403, message: "No access" },
        }),
      ],
    });
    render(<OutboxPanel open onOpenChange={() => undefined} />);
    expect(screen.getAllByText("offline:outbox.stockConflict")).toHaveLength(1);
    expect(
      screen.getByText("offline:outbox.serverSaid:Only 1 left in A-01."),
    ).toBeInTheDocument();
    expect(screen.getByText(/offline:outbox\.kinds\.stockMove/)).toBeVisible();
  });

  it("shows an empty state when nothing waits", () => {
    render(<OutboxPanel open onOpenChange={() => undefined} />);
    expect(screen.getByText("offline:outbox.empty")).toBeInTheDocument();
  });
});

describe("QueuedTaskChanges", () => {
  afterEach(cleanup);

  it("lists this task's unsynced changes only", () => {
    setState({
      items: [
        item({ id: "1", summary: "On this task" }),
        item({ id: "2", taskId: "t2", summary: "Another task" }),
        item({ id: "3", state: "synced", summary: "Already synced" }),
      ],
    });
    render(<QueuedTaskChanges taskId="t1" />);
    expect(screen.getByText("On this task")).toBeInTheDocument();
    expect(screen.queryByText("Another task")).not.toBeInTheDocument();
    expect(screen.queryByText("Already synced")).not.toBeInTheDocument();
  });
});
