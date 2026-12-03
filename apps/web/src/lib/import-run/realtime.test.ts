import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  getImportRun: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("i18next", () => ({
  default: {
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
  },
}));
vi.mock("@/fetchers/import-run/import-run", () => ({
  getImportRun: m.getImportRun,
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: m.success, error: m.error },
}));

import {
  createImportRunMessageHandler,
  handleImportRunUserMessage,
  rememberStartedImport,
  watchImportRun,
} from "./realtime";

function setup() {
  const notify = { completed: vi.fn(), failed: vi.fn() };
  const queryClient = { invalidateQueries: vi.fn() };
  const handle = createImportRunMessageHandler(notify);
  const keys = () =>
    queryClient.invalidateQueries.mock.calls.map(
      ([filter]) => (filter as { queryKey: unknown[] }).queryKey,
    );
  return { notify, queryClient, handle, keys };
}

const message = (over: Record<string, unknown> = {}) => ({
  type: "IMPORT_UPDATED",
  workspaceId: "w1",
  projectId: "p1",
  runId: "r1",
  kind: "pages",
  dryRun: false,
  status: "completed",
  ...over,
});

describe("createImportRunMessageHandler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("ignores other message types", () => {
    const { handle, queryClient, notify } = setup();
    expect(handle(queryClient, { type: "EXPORT_UPDATED" })).toBe(false);
    expect(queryClient.invalidateQueries).not.toHaveBeenCalled();
    expect(notify.completed).not.toHaveBeenCalled();
  });

  it("refreshes only the run while it is running", () => {
    const { handle, queryClient, keys } = setup();
    expect(handle(queryClient, message({ status: "running" }))).toBe(true);
    expect(keys()).toEqual([["import-run", "r1"]]);
  });

  it("refreshes the pages a finished page import wrote", () => {
    const { handle, queryClient, keys } = setup();
    handle(queryClient, message());
    expect(keys()).toEqual([
      ["import-run", "r1"],
      ["import-runs", "p1"],
      ["pages", "p1"],
    ]);
  });

  it("refreshes the board after an issue import, also a failed one", () => {
    const { handle, queryClient, keys } = setup();
    handle(queryClient, message({ kind: "github", status: "failed" }));
    expect(keys()).toContainEqual(["tasks", "p1"]);
    expect(keys()).toContainEqual(["labels"]);
    expect(keys()).not.toContainEqual(["pages", "p1"]);
  });

  it("writes nothing new after a dry run", () => {
    const { handle, queryClient, keys, notify } = setup();
    rememberStartedImport("dry");
    handle(queryClient, message({ runId: "dry", dryRun: true }));
    expect(keys()).toEqual([
      ["import-run", "dry"],
      ["import-runs", "p1"],
    ]);
    expect(notify.completed).not.toHaveBeenCalled();
  });

  it("toasts once, only for an import this tab started", () => {
    const { handle, queryClient, notify } = setup();
    handle(queryClient, message({ runId: "other-tab" }));
    expect(notify.completed).not.toHaveBeenCalled();

    rememberStartedImport("mine");
    handle(queryClient, message({ runId: "mine" }));
    handle(queryClient, message({ runId: "mine" }));
    expect(notify.completed).toHaveBeenCalledTimes(1);
    expect(notify.completed).toHaveBeenCalledWith("mine");

    rememberStartedImport("broken");
    handle(queryClient, message({ runId: "broken", status: "failed" }));
    expect(notify.failed).toHaveBeenCalledWith("broken");
  });

  it("stays quiet while a dialog shows the run", () => {
    const { handle, queryClient, notify } = setup();
    rememberStartedImport("shown");
    const stop = watchImportRun("shown");
    handle(queryClient, message({ runId: "shown" }));
    expect(notify.completed).not.toHaveBeenCalled();
    stop();
  });
});

describe("handleImportRunUserMessage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("toasts the reason of a failed import", async () => {
    m.getImportRun.mockResolvedValue({ error: "The project is full" });
    rememberStartedImport("f1");
    handleImportRunUserMessage(
      { invalidateQueries: vi.fn() },
      message({ runId: "f1", status: "failed" }),
    );
    await vi.waitFor(() => expect(m.error).toHaveBeenCalled());
    expect(m.error.mock.calls[0]?.[0]).toContain("The project is full");
  });

  it("toasts a finished import", () => {
    rememberStartedImport("ok1");
    handleImportRunUserMessage(
      { invalidateQueries: vi.fn() },
      message({ runId: "ok1" }),
    );
    expect(m.success).toHaveBeenCalledWith(
      "settings:tasksImportExport.runs.toast.completed",
    );
  });
});
