import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleWhiteboardHint } from "@/lib/whiteboards/whiteboard-realtime";
import type { Whiteboard } from "@/types/whiteboard";
import WhiteboardVersionsDialog from "./whiteboard-versions-dialog";

const m = vi.hoisted(() => ({
  list: vi.fn(),
  save: vi.fn(),
  restore: vi.fn(),
  remove: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));
vi.mock("@/fetchers/whiteboard/whiteboard-versions", () => ({
  listWhiteboardVersions: m.list,
  saveWhiteboardVersion: m.save,
  restoreWhiteboardVersion: m.restore,
  deleteWhiteboardVersion: m.remove,
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: m.toastSuccess, error: m.toastError, info: vi.fn() },
}));

const board = {
  id: "wb1",
  workspaceId: "ws1",
  projectId: "p1",
  title: "Sprint board",
  contentVersion: 7,
  capabilities: {
    canEdit: true,
    canManage: false,
    canPublish: false,
    canDuplicate: false,
  },
} as unknown as Whiteboard;

function version(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    whiteboardId: "wb1",
    kind: "auto",
    name: null,
    createdById: "ann",
    contributorIds: ["ann", "ben"],
    elementCount: 3,
    restoredFromId: null,
    savedAt: "2026-11-27T10:00:00.000Z",
    createdAt: "2026-11-27T10:05:00.000Z",
    canDelete: false,
    ...extra,
  };
}

const members: Record<string, { name: string; image: null }> = {
  ann: { name: "Ann", image: null },
  ben: { name: "Ben", image: null },
};

function setup({ canEdit = true } = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <WhiteboardVersionsDialog
        board={board}
        open
        onOpenChange={vi.fn()}
        canEdit={canEdit}
        getMember={(id) => members[id] ?? null}
      />
    </QueryClientProvider>,
  );
  return { queryClient };
}

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.list.mockResolvedValue({
    versions: [
      version("v2", {
        kind: "manual",
        name: "Before the workshop",
        canDelete: true,
      }),
      version("v1"),
    ],
  });
});

afterEach(() => cleanup());

describe("WhiteboardVersionsDialog", () => {
  it("lists the current board and the versions, newest first, with who saved them", async () => {
    setup();
    expect(await screen.findByText("Before the workshop")).toBeInTheDocument();
    expect(
      screen.getByText("whiteboards:versions.current"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("whiteboards:versions.kind.manual"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("whiteboards:versions.kind.auto"),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/^Ann/).length).toBe(2);
    // Nothing chosen yet: the large preview is the board as it is now.
    const preview = screen.getByAltText("whiteboards:versions.currentAlt");
    expect(preview.getAttribute("src")).toContain(
      "/whiteboard/wb1/preview.svg?v=7",
    );
  });

  it("shows a chosen version and compares it with the current board", async () => {
    setup();
    fireEvent.click(await screen.findByText("Before the workshop"));
    const large = screen.getByAltText(/whiteboards:versions.previewAlt/);
    expect(large.getAttribute("src")).toContain(
      "/whiteboard/wb1/versions/v2/preview.svg",
    );
    fireEvent.click(screen.getByText("whiteboards:versions.showCurrent"));
    expect(
      screen.getByAltText("whiteboards:versions.currentAlt"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText("whiteboards:versions.showVersion"));
    expect(
      screen.getByAltText(/whiteboards:versions.previewAlt/),
    ).toBeInTheDocument();
  });

  it("restores a version after confirming, and refreshes the list", async () => {
    m.restore.mockResolvedValue({
      restored: true,
      version: version("v3", { kind: "restore", restoredFromId: "v1" }),
      contentVersion: 8,
    });
    const { queryClient } = setup();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    fireEvent.click(await screen.findByText("whiteboards:versions.kind.auto"));
    fireEvent.click(screen.getByText("whiteboards:versions.restore"));
    expect(
      await screen.findByText("whiteboards:versions.restoreConfirmTitle"),
    ).toBeInTheDocument();
    const buttons = screen.getAllByText("whiteboards:versions.restore");
    fireEvent.click(buttons[buttons.length - 1] as HTMLElement);
    await waitFor(() => expect(m.restore).toHaveBeenCalledWith("wb1", "v1"));
    await waitFor(() =>
      expect(m.toastSuccess).toHaveBeenCalledWith(
        "whiteboards:versions.restored",
      ),
    );
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["whiteboard-versions", "wb1"],
    });
  });

  it("saves a named version", async () => {
    m.save.mockResolvedValue(version("v9", { kind: "manual", name: "Mine" }));
    setup();
    fireEvent.click(await screen.findByText("whiteboards:versions.save"));
    fireEvent.change(screen.getByLabelText("whiteboards:versions.nameLabel"), {
      target: { value: "  Mine  " },
    });
    fireEvent.click(screen.getByText("whiteboards:versions.saveConfirm"));
    await waitFor(() => expect(m.save).toHaveBeenCalledWith("wb1", "Mine"));
    await waitFor(() =>
      expect(m.toastSuccess).toHaveBeenCalledWith("whiteboards:versions.saved"),
    );
  });

  it("offers delete only on versions the caller may delete", async () => {
    m.remove.mockResolvedValue({ id: "v2", whiteboardId: "wb1" });
    setup();
    fireEvent.click(await screen.findByText("whiteboards:versions.kind.auto"));
    expect(screen.queryByText("whiteboards:versions.delete")).toBeNull();
    fireEvent.click(screen.getByText("Before the workshop"));
    fireEvent.click(screen.getByText("whiteboards:versions.delete"));
    await waitFor(() => expect(m.remove).toHaveBeenCalledWith("wb1", "v2"));
  });

  it("lets read-only viewers look but not save or restore", async () => {
    setup({ canEdit: false });
    fireEvent.click(await screen.findByText("Before the workshop"));
    expect(screen.queryByText("whiteboards:versions.save")).toBeNull();
    expect(screen.queryByText("whiteboards:versions.restore")).toBeNull();
    expect(
      screen.getByText("whiteboards:versions.readOnlyHint"),
    ).toBeInTheDocument();
  });

  it("refetches when another person's change arrives on the project socket", async () => {
    const { queryClient } = setup();
    await screen.findByText("Before the workshop");
    m.list.mockResolvedValue({ versions: [version("v1")] });
    handleWhiteboardHint(queryClient, {
      type: "whiteboard.versions_changed",
      projectId: "p1",
      whiteboardId: "wb1",
    });
    await waitFor(() =>
      expect(screen.queryByText("Before the workshop")).toBeNull(),
    );
  });
});
