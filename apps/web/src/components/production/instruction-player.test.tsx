import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  InstructionRun,
  InstructionRunStep,
} from "@/fetchers/production/instructions";
import { instructionKeys } from "@/hooks/queries/production/use-instructions";
import { HttpError } from "@/lib/http-error";
import { pendingAnswer } from "./instruction-answer";
import { InstructionPlayer } from "./instruction-player";

const m = vi.hoisted(() => ({
  answerStep: vi.fn(),
  finishRun: vi.fn(),
  discardRun: vi.fn(),
  upload: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/hooks/queries/ai/use-ai", () => ({
  useAiAvailability: () => ({ available: false }),
}));
vi.mock("react-i18next", () => {
  const t = (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${JSON.stringify(values)}` : key;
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
  answerStep: m.answerStep,
  finishRun: m.finishRun,
  discardRun: m.discardRun,
}));
vi.mock("@/fetchers/record-file/record-files", async (original) => ({
  ...(await original<typeof import("@/fetchers/record-file/record-files")>()),
  uploadRecordFile: m.upload,
}));
vi.mock("@/components/providers/auth-provider/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: "u1", name: "Ada" } }),
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@/components/activity/comment-editor", () => ({
  default: ({ value }: { value: string }) => <p>{value}</p>,
}));

const step = (
  id: string,
  patch: Partial<InstructionRunStep> = {},
): InstructionRunStep =>
  ({
    id,
    title: `Step ${id}`,
    content: "",
    media: [],
    videoUrl: null,
    checkKind: null,
    checkLabel: null,
    required: false,
    min: null,
    max: null,
    unit: null,
    options: [],
    record: null,
    ...patch,
  }) as InstructionRunStep;

const record = (value: unknown, passed: boolean | null = null) =>
  ({
    value,
    passed,
    photo: null,
    note: null,
    recordedBy: "Ada",
    recordedAt: "2026-12-11T08:00:00.000Z",
  }) as InstructionRunStep["record"];

const makeRun = (
  steps: InstructionRunStep[],
  patch: Partial<InstructionRun> = {},
) =>
  ({
    id: "run1",
    finishedAt: null,
    instruction: { id: "wi1", number: "WI-1", name: "Fit the pump" },
    task: { id: "t1", key: "ABC-1", title: "Pump" },
    operation: null,
    lot: null,
    canRun: true,
    canOverride: false,
    canDiscard: false,
    steps,
    ...patch,
  }) as unknown as InstructionRun;

const WS = "ws1";
const onClose = vi.fn();

function Player({ initial }: { initial: InstructionRun }) {
  const { data } = useQuery({
    queryKey: instructionKeys.run(WS, initial.id),
    queryFn: async () => initial,
    initialData: initial,
    staleTime: Number.POSITIVE_INFINITY,
  });
  return <InstructionPlayer workspaceId={WS} run={data} onClose={onClose} />;
}

function show(initial: InstructionRun) {
  let current = initial;
  m.answerStep.mockImplementation(
    async (_ref: unknown, stepId: string, answer: Record<string, unknown>) => {
      current = {
        ...current,
        steps: current.steps.map((entry) =>
          entry.id === stepId
            ? { ...entry, record: record(answer.value ?? null) }
            : entry,
        ),
      };
      return current;
    },
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <Player initial={initial} />
    </QueryClientProvider>,
  );
}

/** Every answer says when it was given. */
const when = { occurredAt: expect.any(String) };

const K = "production:instructions.player.";
const button = (name: string) => screen.getByRole("button", { name: K + name });
const at = (title: string) => screen.findByRole("heading", { name: title });

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("what leaving a step saves", () => {
  it("keeps typed text, refuses a bad number and saves nothing twice", () => {
    const number = step("n", { checkKind: "number" });
    const draft = { value: "22.5", note: "" };
    expect(pendingAnswer(number, draft)).toEqual({ value: "22.5", note: null });
    expect(pendingAnswer(number, { ...draft, value: "tight" })).toBe("invalid");
    expect(pendingAnswer(number, { ...draft, value: "" })).toBeNull();
    expect(
      pendingAnswer({ ...number, record: record("22.5", true) }, draft),
    ).toBeNull();
    expect(pendingAnswer(step("read"), { value: "", note: "" })).toEqual({
      note: null,
    });
    expect(
      pendingAnswer(step("p", { checkKind: "pass_fail" }), {
        value: "",
        note: "",
      }),
    ).toBeNull();
  });
});

describe("the player", () => {
  it("goes through every step, saves each answer and finishes", async () => {
    show(
      makeRun([
        step("1", { required: true }),
        step("2", { checkKind: "pass_fail", required: true }),
        step("3", { checkKind: "number", min: "1", max: "5" }),
      ]),
    );
    m.finishRun.mockResolvedValue(
      makeRun([], { finishedAt: "2026-12-11T09:00:00.000Z" }),
    );

    await at("Step 1");
    fireEvent.click(button("done"));
    await at("Step 2");
    fireEvent.click(button("pass"));
    await waitFor(() =>
      expect(button("pass")).toHaveAttribute("aria-pressed", "true"),
    );
    fireEvent.click(button("next"));
    await at("Step 3");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "3" } });
    fireEvent.click(button("review"));
    await waitFor(() => expect(button("finish")).toBeEnabled());
    fireEvent.click(button("finish"));

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(
      m.answerStep.mock.calls.map(([, id, answer]) => [id, answer]),
    ).toEqual([
      ["1", { note: null, ...when }],
      ["2", { value: true, note: null, ...when }],
      ["3", { value: "3", note: null, ...when }],
    ]);
    expect(m.finishRun.mock.calls[0]?.[1]).toEqual({
      overrideReason: null,
      ...when,
    });
  });

  it("opens at the first step without an answer", async () => {
    show(makeRun([step("1", { record: record(null) }), step("2")]));
    await at("Step 2");
  });

  it("stays on the step when the answer can't be saved, and says why", async () => {
    show(makeRun([step("1"), step("2")]));
    m.answerStep.mockRejectedValue(
      new HttpError(409, "This instruction is finished"),
    );
    fireEvent.click(button("next"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This instruction is finished",
    );
    await at("Step 1");
  });

  it("won't finish while a required step is open", async () => {
    const steps = [step("1", { checkKind: "text", required: true })];
    show(makeRun(steps));
    fireEvent.click(button("review"));
    await waitFor(() => expect(button("finish")).toBeDisabled());
  });

  it("finishes without it only with a reason, for who may", async () => {
    const steps = [step("1", { checkKind: "text", required: true })];
    show(makeRun(steps, { canOverride: true }));
    m.finishRun.mockResolvedValue(
      makeRun(steps, { finishedAt: "2026-12-11T09:00:00.000Z" }),
    );
    fireEvent.click(button("review"));
    fireEvent.click(
      await screen.findByRole("button", { name: `${K}override` }),
    );
    const confirm = await screen.findByRole("button", {
      name: `${K}overrideConfirm`,
    });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(`${K}overrideReason`), {
      target: { value: " Gauge is broken " },
    });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(m.finishRun.mock.calls[0]?.[1]).toEqual({
        overrideReason: "Gauge is broken",
        ...when,
      }),
    );
  });

  it("sends a photo as the answer", async () => {
    show(makeRun([step("1", { checkKind: "photo" })]));
    m.upload.mockResolvedValue({ id: "file1" });
    fireEvent.change(screen.getByTestId("step-photo-input"), {
      target: { files: [new File(["x"], "a.jpg", { type: "image/jpeg" })] },
    });
    await waitFor(() =>
      expect(m.answerStep.mock.calls[0]?.slice(1)).toEqual([
        "1",
        { fileId: "file1", note: null, ...when },
      ]),
    );
  });
});
