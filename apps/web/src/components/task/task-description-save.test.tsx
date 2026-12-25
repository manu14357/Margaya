import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Extension } from "@tiptap/core";
import TaskItem from "@tiptap/extension-task-item";
import type { Editor } from "@tiptap/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import TaskDescription from "./task-description";
import { discardTaskEdit, taskEditKey } from "./task-edit-saves";

const mocks = vi.hoisted(() => ({
  t: (key: string) => key,
  workspaceUsers: {
    members: [
      { userId: "user-mia", user: { name: "Mia Member", image: null } },
    ],
  },
  tasks: new Map<
    string,
    { id: string; projectId: string; description: string }
  >(),
  mutateAsync: vi.fn(),
  editors: [] as unknown[],
}));

vi.mock("@tiptap/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tiptap/react")>();
  return {
    ...actual,
    useEditor: (...args: Parameters<typeof actual.useEditor>) => {
      const editor = actual.useEditor(...args);
      if (editor && !mocks.editors.includes(editor)) mocks.editors.push(editor);
      return editor;
    },
  };
});

function inert(name: string) {
  return Extension.create({ name });
}

vi.mock("./extensions/shiki-code-block", () => ({
  ShikiCodeBlock: inert("shikiCodeBlockStub"),
}));
vi.mock("./extensions/mermaid-block", () => ({
  MermaidBlock: inert("mermaidBlockStub"),
}));
vi.mock("./extensions/embed-block", () => ({
  EmbedBlock: inert("embedBlockStub"),
}));
vi.mock("./extensions/attachment-card", () => ({
  AttachmentCard: inert("attachmentCardStub"),
}));
vi.mock("./extensions/margaya-issue-link", () => ({
  MargayaIssueLink: inert("margayaIssueLinkStub"),
}));
vi.mock("./extensions/task-item-with-checkbox", () => ({
  TaskItemWithCheckbox: TaskItem,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: mocks.t }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
// Editor block AI stays hidden here (it has its own tests).
vi.mock("@/hooks/queries/ai/use-ai", () => ({
  useAiAvailability: () => ({ available: false }),
}));
vi.mock("@/hooks/queries/task/use-get-task", () => ({
  default: (taskId: string) => ({ data: mocks.tasks.get(taskId) }),
}));
vi.mock("@/hooks/mutations/task/use-update-task-description", () => ({
  useUpdateTaskDescription: () => ({ mutateAsync: mocks.mutateAsync }),
}));
vi.mock("@/hooks/queries/workspace/use-active-workspace", () => ({
  default: () => ({ data: { id: "workspace-1" } }),
}));
vi.mock(
  "@/hooks/queries/workspace-users/use-get-active-workspace-users",
  () => ({
    useGetActiveWorkspaceUsers: () => ({ data: mocks.workspaceUsers }),
  }),
);
vi.mock("@/components/providers/auth-provider/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: "user-me" } }),
}));
vi.mock("@/components/public-project/markdown-renderer", () => ({
  MarkdownRenderer: ({ content }: { content: string }) => <p>{content}</p>,
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({ canUpdateTasks: () => true }),
}));
vi.mock("@/lib/toast", () => ({
  toast: {
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    success: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));
vi.mock("@/lib/upload-task-image", () => ({ uploadTaskImage: vi.fn() }));
vi.mock("@/lib/shiki-highlighter", () => ({
  getSharedShikiHighlighter: () => new Promise(() => {}),
}));

const DEBOUNCE_MS = 700;

function latestEditor() {
  return mocks.editors[mocks.editors.length - 1] as Editor;
}

// Hydration parks the editor behind a flag cleared on a later animation
// frame. An edit dispatched before that is swallowed, not saved. Waiting on a
// frame rather than a delay is what makes it deterministic: hydration's
// callback is already queued, so one queued after it cannot run first.
async function settle() {
  await act(async () => {
    await new Promise((resolve) => {
      requestAnimationFrame(() => resolve(undefined));
    });
  });
}

function savedTaskIds() {
  return mocks.mutateAsync.mock.calls.map((call) => call[0].id);
}

beforeEach(() => {
  mocks.mutateAsync.mockReset();
  mocks.mutateAsync.mockResolvedValue({});
  mocks.editors.length = 0;
  mocks.tasks.set("task-a", {
    id: "task-a",
    projectId: "project-1",
    description: "alpha",
  });
  mocks.tasks.set("task-b", {
    id: "task-b",
    projectId: "project-1",
    description: "bravo",
  });
});

afterEach(() => {
  cleanup();
  discardTaskEdit(taskEditKey("description", "task-a"));
  discardTaskEdit(taskEditKey("description", "task-b"));
  vi.useRealTimers();
  vi.mocked(toast.error).mockReset();
});

describe("TaskDescription pending saves", () => {
  it("saves an edit to the task it was typed in, not the one navigated to", async () => {
    const { container, rerender } = render(<TaskDescription taskId="task-a" />);
    await waitFor(() => expect(container.textContent).toContain("alpha"));

    await settle();
    latestEditor().commands.insertContent(" edited in a");
    expect(mocks.mutateAsync).not.toHaveBeenCalled();

    rerender(<TaskDescription taskId="task-b" />);
    await waitFor(() => expect(container.textContent).toContain("bravo"));

    await vi.waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledTimes(1), {
      timeout: DEBOUNCE_MS * 4,
    });

    const [saved] = mocks.mutateAsync.mock.calls[0];
    expect(saved.id).toBe("task-a");
    expect(saved.description).toContain("edited in a");
  });

  it("does not let an edit in one task cancel another task's pending save", async () => {
    const { container, rerender } = render(<TaskDescription taskId="task-a" />);
    await waitFor(() => expect(container.textContent).toContain("alpha"));

    await settle();
    latestEditor().commands.insertContent(" edited in a");

    rerender(<TaskDescription taskId="task-b" />);
    await waitFor(() => expect(container.textContent).toContain("bravo"));

    await settle();
    latestEditor().commands.insertContent(" edited in b");

    await vi.waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledTimes(2), {
      timeout: DEBOUNCE_MS * 4,
    });

    expect(savedTaskIds().sort()).toEqual(["task-a", "task-b"]);
  });
});

describe("TaskDescription failed saves", () => {
  it("shows the failure, keeps the text across a return to the task, and retries", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    mocks.mutateAsync.mockRejectedValueOnce(new Error("offline"));
    vi.mocked(toast.error).mockReturnValue("failure-toast");

    const { container, rerender } = render(<TaskDescription taskId="task-a" />);
    await waitFor(() => expect(container.textContent).toContain("alpha"));
    await settle();
    act(() => {
      latestEditor().commands.insertContent(" edited in a");
    });

    const unloadWhileWaiting = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unloadWhileWaiting);
    expect(unloadWhileWaiting.defaultPrevented).toBe(true);

    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1), {
      timeout: DEBOUNCE_MS * 4,
    });
    const [message, options] = vi.mocked(toast.error).mock.calls[0] ?? [];
    expect(message).toBe("tasks:detail.saveError.description");
    expect(options?.persistent).toBe(true);
    expect(container.textContent).toContain("edited in a");

    // Away and back: the stored copy must not replace the unsaved text.
    rerender(<TaskDescription taskId="task-b" />);
    await waitFor(() => expect(container.textContent).toContain("bravo"));
    rerender(<TaskDescription taskId="task-a" />);
    await waitFor(() => expect(container.textContent).toContain("edited in a"));

    await act(async () => {
      options?.action?.onClick?.();
    });
    expect(mocks.mutateAsync).toHaveBeenCalledTimes(2);
    expect(mocks.mutateAsync.mock.calls[1]?.[0]).toMatchObject({
      id: "task-a",
      description: expect.stringContaining("edited in a"),
    });

    const unloadAfterRetry = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unloadAfterRetry);
    expect(unloadAfterRetry.defaultPrevented).toBe(false);
    consoleError.mockRestore();
  });
});

describe("TaskDescription when someone else saved", () => {
  const conflict = () =>
    new HttpError(
      409,
      JSON.stringify({
        code: "DESCRIPTION_CHANGED",
        description: "alpha by Nina",
        changedBy: { id: "user-nina", name: "Nina" },
        changedAt: "2026-12-24T10:00:00.000Z",
      }),
    );
  const typeAndSave = async (container: HTMLElement) => {
    await waitFor(() => expect(container.textContent).toContain("alpha"));
    await settle();
    act(() => {
      latestEditor().commands.insertContent(" by me");
    });
    return screen.findByText("tasks:detail.conflict.title", undefined, {
      timeout: DEBOUNCE_MS * 4,
    });
  };

  it("asks first, shows both texts and saves mine over theirs", async () => {
    mocks.mutateAsync.mockRejectedValueOnce(conflict());
    const { container } = render(<TaskDescription taskId="task-a" />);
    await typeAndSave(container);
    expect(mocks.mutateAsync.mock.calls[0]?.[0]).toMatchObject({
      basedOn: "alpha",
    });
    expect(toast.error).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("tasks:detail.conflict.seeBoth"));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("alpha by Nina");
    expect(dialog.textContent).toContain("by me");
    const keep = [...dialog.querySelectorAll("button")].find(
      (button) => button.textContent === "tasks:detail.conflict.keepMine",
    );
    await act(async () => keep?.click());
    expect(mocks.mutateAsync).toHaveBeenCalledTimes(2);
    expect(mocks.mutateAsync.mock.calls[1]?.[0]).toMatchObject({
      description: expect.stringContaining("by me"),
      basedOn: "alpha by Nina",
      newVersion: true,
    });
    expect(screen.queryByText("tasks:detail.conflict.title")).toBeNull();
  });

  it("takes theirs and can bring mine back", async () => {
    mocks.mutateAsync.mockRejectedValueOnce(conflict());
    const { container } = render(<TaskDescription taskId="task-a" />);
    await typeAndSave(container);
    await act(async () => {
      fireEvent.click(screen.getByText("tasks:detail.conflict.takeTheirs"));
    });
    expect(latestEditor().getText()).toBe("alpha by Nina");
    expect(mocks.mutateAsync).toHaveBeenCalledTimes(1);

    const undo = vi.mocked(toast.info).mock.lastCall?.[1]?.action;
    await act(async () => undo?.onClick?.());
    expect(latestEditor().getText()).toContain("by me");
    await vi.waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledTimes(2), {
      timeout: DEBOUNCE_MS * 4,
    });
    expect(mocks.mutateAsync.mock.calls[1]?.[0]).toMatchObject({
      description: expect.stringContaining("by me"),
      basedOn: "alpha by Nina",
    });
  });
});

describe("TaskDescription mentions", () => {
  it("offers workspace members after @ and saves the comment mention format", async () => {
    // jsdom has no layout; the suggestion popup only needs a rectangle.
    const rect = () => new DOMRect(0, 0, 0, 0);
    Range.prototype.getBoundingClientRect ??= rect;
    Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;

    const { container } = render(<TaskDescription taskId="task-a" />);
    await waitFor(() => expect(container.textContent).toContain("alpha"));
    await settle();

    act(() => {
      latestEditor().commands.insertContent(" ping @Mi");
    });
    const option = await waitFor(() => {
      const found = [...document.querySelectorAll("button")].find((button) =>
        button.textContent?.includes("Mia Member"),
      );
      expect(found).toBeDefined();
      return found as HTMLButtonElement;
    });
    act(() => {
      option.click();
    });

    // Match the save itself: a save still pending from an earlier test can
    // land in between under load.
    await vi.waitFor(
      () =>
        expect(mocks.mutateAsync).toHaveBeenCalledWith(
          expect.objectContaining({
            id: "task-a",
            description: expect.stringContaining(
              '<margaya-mention id="user-mia" label="Mia Member"></margaya-mention>',
            ),
          }),
        ),
      { timeout: DEBOUNCE_MS * 4 },
    );
  });
});
