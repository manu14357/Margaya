import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InstructionRun } from "@/fetchers/production/instructions";
import { useInstructionRun } from "@/hooks/queries/production/use-instructions";
import { HttpError } from "@/lib/http-error";
import {
  getOfflineTasksState,
  setOfflineTaskStoreForTests,
  startOfflineTasks,
  stopOfflineTasks,
  syncNow,
} from "@/lib/offline-tasks/runtime";
import { createMemoryStore } from "@/lib/offline-tasks/store";
import { InstructionPlayer } from "./instruction-player";

const m = vi.hoisted(() => ({
  getRun: vi.fn(),
  answerStep: vi.fn(),
  finishRun: vi.fn(),
  start: vi.fn(),
  finalize: vi.fn(),
}));

vi.mock("@/hooks/queries/ai/use-ai", () => ({
  useAiAvailability: () => ({ available: false }),
}));
vi.mock("react-i18next", () => {
  const t = (key: string) => key;
  return {
    useTranslation: () => ({
      t,
      i18n: { language: "en-US", resolvedLanguage: "en-US" },
    }),
    initReactI18next: { type: "3rdParty", init: vi.fn() },
  };
});
vi.mock("@/fetchers/production/instructions", async (original) => ({
  ...(await original<typeof import("@/fetchers/production/instructions")>()),
  getRun: m.getRun,
  answerStep: m.answerStep,
  finishRun: m.finishRun,
}));
vi.mock("@/fetchers/record-file/record-files", async (original) => ({
  ...(await original<typeof import("@/fetchers/record-file/record-files")>()),
  startRecordFileUpload: m.start,
  finalizeRecordFile: m.finalize,
}));
vi.mock("@/components/providers/auth-provider/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: "u1", name: "Ada" } }),
}));
vi.mock("@/components/activity/comment-editor", () => ({
  default: ({ value }: { value: string }) => <p>{value}</p>,
}));

const step = (id: string, checkKind: string, required = true) => ({
  id,
  title: `Step ${id}`,
  content: "",
  media: [],
  videoUrl: null,
  checkKind,
  checkLabel: null,
  required,
  min: "20",
  max: "25",
  unit: "Nm",
  options: [],
  record: null,
});
const run = {
  id: "run1",
  startedAt: "2026-12-11T08:00:00.000Z",
  finishedAt: null,
  instruction: { id: "wi1", number: "WI-1", name: "Fit the pump" },
  task: { id: "t1", key: "ABC-1", title: "Pump", projectId: "p1" },
  operation: {
    id: "op1",
    name: "Fit",
    workOrder: { id: "wo1", number: "WO-1" },
  },
  lot: null,
  canRun: true,
  canOverride: false,
  canDiscard: true,
  steps: [step("1", "number"), step("2", "photo")],
} as unknown as InstructionRun;

const K = "production:instructions.player.";
const press = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name: K + name }));
const states = () =>
  getOfflineTasksState().items.map((item) => [item.kind, item.state]);

let shown: InstructionRun | undefined;
const onClose = vi.fn();
function Page() {
  const { data } = useInstructionRun("w1", "run1");
  shown = data;
  if (!data || data.finishedAt) return null;
  return <InstructionPlayer workspaceId="w1" run={data} onClose={onClose} />;
}

async function open() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  setOfflineTaskStoreForTests(createMemoryStore());
  await startOfflineTasks({ userId: "u1", queryClient, sharedDevice: false });
  render(
    <QueryClientProvider client={queryClient}>
      <Page />
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { name: "Step 1" });
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  onlineManager.setOnline(true);
  m.getRun.mockResolvedValue(run);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 200 })),
  );
  URL.createObjectURL = vi.fn(() => "blob:photo");
});
afterEach(() => {
  cleanup();
  stopOfflineTasks();
  setOfflineTaskStoreForTests(null);
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});

describe("a work instruction without a connection", () => {
  it("keeps the answers, the photo and the finish, and sends them in order", async () => {
    await open();
    onlineManager.setOnline(false);

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "30" } });
    press("next");
    await screen.findByRole("heading", { name: "Step 2" });
    expect(shown?.steps[0]?.record).toMatchObject({
      value: "30",
      passed: false,
      recordedBy: "Ada",
    });
    fireEvent.change(screen.getByTestId("step-photo-input"), {
      target: { files: [new File(["x"], "a.jpg", { type: "image/jpeg" })] },
    });
    await waitFor(() =>
      expect(screen.getByRole("img").getAttribute("src")).toBe("blob:photo"),
    );
    press("review");
    await waitFor(() => screen.getByRole("button", { name: `${K}finish` }));
    press("finish");
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(shown?.finishedAt).toBeTruthy();
    expect(m.answerStep).not.toHaveBeenCalled();
    expect(m.finishRun).not.toHaveBeenCalled();

    m.start.mockResolvedValue({ key: "k1", uploadUrl: "/put", headers: {} });
    m.finalize.mockResolvedValue({ id: "file1" });
    m.answerStep.mockResolvedValue(run);
    m.finishRun.mockResolvedValue(run);
    onlineManager.setOnline(true);
    await syncNow();
    await waitFor(() =>
      expect(states()).toEqual([
        ["instruction.answer", "synced"],
        ["instruction.photo", "synced"],
        ["instruction.answer", "synced"],
        ["instruction.finish", "synced"],
      ]),
    );
    const [first, second] = m.answerStep.mock.calls;
    expect(first?.slice(1)).toEqual([
      "1",
      {
        value: "30",
        note: null,
        occurredAt: expect.any(String),
        idempotencyKey: expect.stringMatching(/^outbox-/),
      },
    ]);
    expect(second?.[2]).toMatchObject({ fileId: "file1" });
    expect(m.finishRun.mock.calls[0]?.[1]).toMatchObject({
      overrideReason: null,
      occurredAt: expect.any(String),
    });
  });

  it("lays a refused answer aside and says so", async () => {
    await open();
    onlineManager.setOnline(false);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "22" } });
    press("next");
    await screen.findByText("production:floor.waitingHere");
    m.answerStep.mockRejectedValue(new HttpError(409, "This run is finished"));
    onlineManager.setOnline(true);
    await syncNow();
    await screen.findByText("production:floor.refusedHere");
    expect(states()).toEqual([["instruction.answer", "attention"]]);
    // It doesn't count as answered any more.
    expect(shown?.steps[0]?.record).toBeNull();
  });
});
