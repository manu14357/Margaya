import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlantFact } from "@/fetchers/ai/plant";
import type { IssueDetail } from "@/fetchers/quality/quality";
import { HttpError } from "@/lib/http-error";
import { Explain } from "./explanation";
import { useFactText } from "./facts";
import { FmeaProposals } from "./fmea-proposals";
import { InstructionDraftButton } from "./instruction-draft";
import { NcrHelp } from "./ncr-help";
import { PlainLanguageButton } from "./plain-language";
import { reportMarkdown } from "./report-draft";
import { handoverSpan } from "./shift-handover";
import { useInstructionTranslation } from "./use-instruction-translation";

type ToastOptions = { action?: { onClick?: () => void } } | undefined;

const m = vi.hoisted(() => ({
  available: true,
  apps: [] as (string | null | undefined)[],
  navigate: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  ai: {
    draftInstruction: vi.fn(),
    rewritePlainly: vi.fn(),
    translateInstruction: vi.fn(),
    findSimilarCases: vi.fn(),
    investigateIssue: vi.fn(),
    draftIssueReport: vi.fn(),
    proposeFmeaRows: vi.fn(),
  },
  steps: {
    createInstruction: vi.fn(),
    deleteInstruction: vi.fn(),
    addStep: vi.fn(),
    deleteStep: vi.fn(),
    updateStep: vi.fn(),
  },
  addAction: vi.fn(),
  removeAction: vi.fn(),
  deleteTask: vi.fn(),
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
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => m.navigate,
  Link: ({
    children,
    to,
    params = {},
  }: {
    children?: ReactNode;
    to: string;
    params?: Record<string, string>;
  }) => (
    <a href={to.replace(/\$(\w+)/g, (_, key: string) => params[key] ?? "")}>
      {children}
    </a>
  ),
}));
vi.mock("@/hooks/queries/ai/use-ai", () => ({
  useAiAvailability: (_project: unknown, app?: string | null) => {
    m.apps.push(app);
    return { available: m.available };
  },
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canInProject: () => true,
    canCreatePages: () => true,
  }),
}));
vi.mock("@/hooks/use-project-features", () => ({
  useProjectFeatures: () => ({ isEnabled: () => true }),
}));
vi.mock("@/hooks/mutations/page/use-create-page", () => ({
  useCreatePage: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/mutations/quality/use-quality-mutations", () => ({
  useAddAction: () => ({ mutateAsync: m.addAction, isPending: false }),
  useRemoveAction: () => ({ mutateAsync: m.removeAction }),
}));
vi.mock("@/hooks/mutations/task/use-delete-task", () => ({
  useDeleteTask: () => ({ mutateAsync: m.deleteTask }),
}));
vi.mock("@/lib/toast", () => ({ toast: m.toast }));
vi.mock("@/fetchers/ai/plant", () => m.ai);
vi.mock("@/fetchers/production/instructions", () => m.steps);
vi.mock("@/components/production/instruction-ui", () => ({
  StepText: ({ content }: { content: string }) => <p>{content}</p>,
  useInstructionLabels: () => ({
    check: { number: "number", pass_fail: "pass" },
  }),
  useLimits: () => () => null,
}));
vi.mock("@/components/production/instruction-form-dialog", () => ({
  ItemField: () => null,
}));

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
const show = (node: ReactNode) => render(node, { wrapper });
const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
/** What the Undo of the last toast does. */
const undo = () =>
  act(async () => {
    const options = m.toast.success.mock.calls.at(-1)?.[1] as ToastOptions;
    options?.action?.onClick?.();
  });

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  m.available = true;
  m.apps = [];
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const fact = (patch: Partial<PlantFact>): PlantFact => ({
  id: "1",
  key: "no_signal",
  values: {},
  record: null,
  ...patch,
});

describe("Explain", () => {
  const stop = fact({
    key: "stop",
    values: {
      place: "Saw",
      reason: "Blade",
      note: null,
      minutes: 45,
      open: 0,
    },
    record: { type: "work_order", id: "wo1", label: "WO-1" },
  });
  const explain = (run: () => Promise<never>) => (
    <Explain
      workspaceId="w1"
      app="maintenance"
      label="Explain"
      empty="Nothing here"
      run={run}
    />
  );

  it("runs on request only and shows the figures beside the wording", async () => {
    const run = vi.fn().mockResolvedValue({
      explanation: {
        summary: { text: "The saw stood still.", unsure: false },
        points: [{ text: "Stopped 45 minutes", facts: ["1"], unsure: true }],
        next: [],
      },
      facts: [stop],
    });
    show(explain(run));
    expect(run).not.toHaveBeenCalled();
    press("Explain");
    expect(await screen.findByText("The saw stood still.")).toBeTruthy();
    expect(screen.getByText("ai:plant.checkNumber")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "WO-1" }).getAttribute("href"),
    ).toBe("/dashboard/workspace/w1/production/orders/wo1");
    press('ai:plant.showFact {"number":"1"}');
    expect(document.activeElement?.textContent).toContain("Blade");
    press("ai:plant.close");
    await waitFor(() =>
      expect(screen.queryByText("The saw stood still.")).toBeNull(),
    );
  });

  it("says so when there was nothing, and what went wrong", async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce({ explanation: null, facts: [] })
      .mockRejectedValueOnce(
        new HttpError(402, JSON.stringify({ code: "AI_BUDGET_EXCEEDED" })),
      )
      .mockRejectedValueOnce(new HttpError(409, "This shift has not started"))
      // Switched off for the workspace while the page stayed open.
      .mockRejectedValueOnce(
        new HttpError(
          403,
          JSON.stringify({ code: "APP_DISABLED", appKey: "maintenance" }),
        ),
      );
    show(explain(run));
    press("Explain");
    expect(await screen.findByText("Nothing here")).toBeTruthy();
    press("ai:writing.preview.retry");
    expect(
      await screen.findByText("ai:errors.AI_BUDGET_EXCEEDED"),
    ).toBeTruthy();
    press("ai:writing.preview.retry");
    expect(await screen.findByText("This shift has not started")).toBeTruthy();
    press("ai:writing.preview.retry");
    expect(await screen.findByText("ai:errors.APP_DISABLED")).toBeTruthy();
  });

  it("ends the question when it is closed or left", async () => {
    const signals: AbortSignal[] = [];
    const run = vi.fn((_locale: unknown, signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<never>(() => {});
    });
    const ended = () => signals.map((signal) => signal.aborted);
    const { unmount } = show(explain(run as never));
    press("Explain");
    await waitFor(() => expect(ended()).toEqual([false]));
    press("ai:plant.close");
    expect(ended()).toEqual([true]);
    fireEvent.click(await screen.findByRole("button", { name: "Explain" }));
    await waitFor(() => expect(ended()).toEqual([true, false]));
    unmount();
    expect(ended()).toEqual([true, true]);
  });

  it("is gone while AI is off for the app", () => {
    m.available = false;
    const { container } = show(explain(vi.fn()));
    expect(container.innerHTML).toBe("");
    expect(m.apps).toContain("maintenance");
  });
});

describe("facts", () => {
  it("words figures without inventing the missing ones", () => {
    const { result } = renderHook(() => useFactText(), { wrapper });
    const text = result.current;
    expect(
      text(
        fact({
          key: "machine_period",
          values: {
            failures: 2,
            mttrHours: 1.5,
            mtbfHours: null,
            downHours: 3,
            from: "2026-01-01",
            to: "2026-12-31",
          },
        }),
      ),
    ).not.toContain("mtbf");
    expect(
      text(fact({ key: "capability", values: { cp: null, cpk: 0.814 } })),
    ).toBe("Cpk 0.81");
    expect(
      text(
        fact({
          key: "output",
          values: {
            operation: "Cut",
            item: "Bracket",
            good: "10",
            scrap: "0",
            rework: "0",
            unit: "pcs",
            reasons: null,
          },
        }),
      ),
    ).toBe('Cut: Bracket · ai:plant.facts.good {"amount":"10 pcs"}');
  });
});

describe("work instruction draft", () => {
  const step = {
    title: "Cut",
    content: "Cut it",
    checkKind: null,
    checkLabel: null,
    min: null,
    max: null,
    unit: null,
    options: [],
    source: "text",
    photo: null,
    unknownNumbers: [] as string[],
    confidence: "high",
  };
  beforeEach(() => {
    m.ai.draftInstruction.mockResolvedValue({
      name: "Bracket",
      description: "",
      itemId: "i1",
      steps: [step, { ...step, title: "Drill 9 mm", unknownNumbers: ["9"] }],
      gaps: ["Which drill?"],
      sources: [],
    });
    m.steps.createInstruction.mockResolvedValue({
      id: "wi1",
      number: "WI-1",
      draft: { id: "v1" },
    });
    m.steps.addStep.mockResolvedValue({ steps: [{ id: "s1" }] });
    m.steps.deleteInstruction.mockResolvedValue(undefined);
  });

  const draft = async () => {
    press("Draft");
    fireEvent.change(
      screen.getByRole("textbox", { name: "ai:plant.instruction.text" }),
      { target: { value: "Cut, then drill" } },
    );
    press("ai:plant.instruction.draft");
    await screen.findByText("Which drill?");
  };

  it("saves only what is ticked, as a draft, and can be undone", async () => {
    show(
      <InstructionDraftButton
        workspaceId="w1"
        target={{ kind: "new" }}
        label="Draft"
      />,
    );
    await draft();
    const boxes = screen.getAllByRole("checkbox");
    // A number nobody gave: the person has to tick that step.
    expect(boxes.map((box) => box.getAttribute("aria-checked"))).toEqual([
      "true",
      "false",
    ]);
    expect(m.steps.createInstruction).not.toHaveBeenCalled();
    press("ai:plant.instruction.create");
    await waitFor(() => expect(m.toast.success).toHaveBeenCalled());
    expect(m.steps.createInstruction).toHaveBeenCalledWith("w1", {
      name: "Bracket",
      description: null,
      itemId: "i1",
    });
    expect(m.steps.addStep).toHaveBeenCalledTimes(1);
    expect(m.steps.addStep.mock.calls[0]?.[0]).toMatchObject({
      instructionId: "wi1",
      versionId: "v1",
    });
    await undo();
    expect(m.steps.deleteInstruction).toHaveBeenCalledWith({
      workspaceId: "w1",
      instructionId: "wi1",
    });
  });

  it("keeps the checked steps when nothing could be written", async () => {
    show(
      <InstructionDraftButton
        workspaceId="w1"
        target={{ kind: "new" }}
        label="Draft"
      />,
    );
    await draft();
    m.steps.createInstruction.mockRejectedValueOnce(new Error("offline"));
    press("ai:plant.instruction.create");
    await waitFor(() => expect(m.toast.error).toHaveBeenCalled());
    expect(screen.getByText("Which drill?")).toBeTruthy();
    press("ai:plant.instruction.create");
    await waitFor(() => expect(m.toast.success).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("Which drill?")).toBeNull());
  });

  it("adds missing steps to a draft and takes only those out again", async () => {
    m.steps.addStep.mockResolvedValue({
      steps: [{ id: "old" }, { id: "new" }],
    });
    show(
      <InstructionDraftButton
        workspaceId="w1"
        target={{
          kind: "draft",
          ref: { workspaceId: "w1", instructionId: "wi1", versionId: "v1" },
          item: null,
          stepIds: ["old"],
        }}
        label="Draft"
      />,
    );
    await draft();
    press('ai:plant.instruction.add {"count":1}');
    await waitFor(() => expect(m.toast.success).toHaveBeenCalled());
    expect(m.steps.createInstruction).not.toHaveBeenCalled();
    await undo();
    expect(m.steps.deleteStep.mock.calls.map((call) => call[1])).toEqual([
      "new",
    ]);
  });
});

describe("plain words", () => {
  it("leaves a rewrite with other numbers unticked and undoes the rest", async () => {
    const before = { title: "Old", content: "Old text" };
    m.ai.rewritePlainly.mockResolvedValue({
      checked: 2,
      total: 2,
      steps: [
        { id: "a", title: "A", content: "aa", before, numbersChanged: false },
        { id: "b", title: "B", content: "bb", before, numbersChanged: true },
      ],
    });
    m.steps.updateStep.mockResolvedValue({ steps: [] });
    const versionRef = {
      workspaceId: "w1",
      instructionId: "wi1",
      versionId: "v1",
    };
    show(<PlainLanguageButton versionRef={versionRef} />);
    press("ai:plant.plain.button");
    expect(
      await screen.findByText("ai:plant.plain.numbersChanged"),
    ).toBeTruthy();
    press('ai:plant.plain.use {"count":1}');
    await waitFor(() => expect(m.toast.success).toHaveBeenCalled());
    expect(m.steps.updateStep.mock.calls).toEqual([
      [versionRef, "a", { title: "A", content: "aa" }],
    ]);
    await undo();
    expect(m.steps.updateStep).toHaveBeenLastCalledWith(
      versionRef,
      "a",
      before,
    );
  });
});

describe("translation of an instruction", () => {
  const steps = [
    {
      id: "a",
      title: "Säge einschalten",
      content:
        "Schalten Sie die Säge ein und prüfen Sie, ob das Blatt richtig sitzt und die Haube geschlossen ist.",
      checkLabel: null,
    },
    {
      id: "b",
      title: "Mit 12 Nm anziehen",
      content: "Ziehen Sie die Schraube mit 12 Nm an und prüfen Sie den Sitz.",
      checkLabel: "Drehmoment",
    },
  ];

  it("translates on request and keeps a step whose numbers differ", async () => {
    m.ai.translateInstruction.mockResolvedValue({
      status: "translated",
      targetLocale: "en-US",
      sourceLanguage: "de",
      cached: false,
      steps: [
        {
          id: "a",
          title: "Switch on the saw",
          content: "Switch it on.",
          checkLabel: null,
          numbersChanged: false,
        },
        {
          id: "b",
          title: "Tighten to 21 Nm",
          content: "",
          checkLabel: "Torque",
          numbersChanged: true,
        },
      ],
    });
    const { result } = renderHook(
      () => useInstructionTranslation("w1", "wi1", "v1", steps),
      { wrapper },
    );
    expect(result.current.toggle.offer).toBe(true);
    expect(m.ai.translateInstruction).not.toHaveBeenCalled();
    act(() => result.current.toggle.translate());
    await waitFor(() =>
      expect(result.current.toggle.hasTranslation).toBe(true),
    );
    const [first, second] = steps;
    if (!first || !second) throw new Error("No steps");
    expect(result.current.read(first)).toMatchObject({
      step: { id: "a", title: "Switch on the saw" },
      numbersDiffer: false,
    });
    expect(result.current.read(second)).toEqual({
      step: second,
      numbersDiffer: true,
    });
    act(() => result.current.toggle.showOriginal());
    expect(result.current.read(first).step).toBe(first);
  });
});

describe("NCR help", () => {
  const issue = {
    id: "n1",
    number: "NCR-1",
    projectId: "p1",
    closedAt: null,
    actions: [{ taskId: "t0" }],
    task: { id: "t1" },
  } as unknown as IssueDetail;

  it("adds one proposed action by the normal request and undoes it", async () => {
    m.ai.investigateIssue.mockResolvedValue({
      questions: [{ text: "Was the blade worn?", basis: ["ncr:NCR-2"] }],
      actions: [
        {
          kind: "containment",
          title: "Sort the stock",
          why: null,
          basis: [],
          confidence: "low",
        },
      ],
    });
    m.addAction.mockResolvedValue({
      actions: [{ taskId: "t0" }, { taskId: "t9" }],
    });
    show(<NcrHelp workspaceId="w1" issue={issue} canEdit />);
    press("ai:plant.ncr.investigate");
    expect(await screen.findByText("Was the blade worn?")).toBeTruthy();
    expect(screen.getByText("ai:plant.unsure")).toBeTruthy();
    expect(
      screen.getByText('ai:plant.basedOn {"sources":"NCR-2"}'),
    ).toBeTruthy();
    press(/addNamed/);
    await waitFor(() => expect(m.toast.success).toHaveBeenCalled());
    expect(m.addAction).toHaveBeenCalledWith({
      kind: "containment",
      title: "Sort the stock",
    });
    await undo();
    expect(m.removeAction).toHaveBeenCalledWith("t9");
    expect(m.deleteTask).toHaveBeenCalledWith("t9");
  });

  it("offers no Add to someone who can't edit", async () => {
    m.ai.investigateIssue.mockResolvedValue({
      questions: [],
      actions: [
        {
          kind: "corrective",
          title: "New blade",
          why: null,
          basis: [],
          confidence: "high",
        },
      ],
    });
    show(<NcrHelp workspaceId="w1" issue={issue} canEdit={false} />);
    press("ai:plant.ncr.investigate");
    const row = (await screen.findByText("New blade")).closest("li");
    expect(within(row as HTMLElement).queryByRole("button")).toBeNull();
  });
});

describe("FMEA proposals", () => {
  it("hands a row to the form and marks what is in the FMEA", async () => {
    const row = {
      failureMode: "Crack",
      effect: null,
      cause: null,
      currentControls: null,
      recommendedAction: null,
      basis: [],
      confidence: "high",
    };
    m.ai.proposeFmeaRows.mockResolvedValue({
      rows: [row, { ...row, failureMode: "Burr" }],
    });
    const onTake = vi.fn();
    show(<FmeaProposals fmeaId="f1" taken={["burr "]} onTake={onTake} />);
    press("ai:plant.fmea.button");
    await screen.findByText("Crack");
    fireEvent.click(screen.getByRole("button", { name: /useNamed.*Crack/ }));
    expect(onTake).toHaveBeenCalledWith(row);
    expect(
      (
        screen.getByRole("button", {
          name: /useNamed.*Burr/,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});

it("marks the empty parts of a report", () => {
  expect(
    reportMarkdown(
      [
        { title: "Team", text: " " },
        { title: "Problem", text: "Bent" },
      ],
      "To be filled in",
    ),
  ).toBe("## Team\n\n_To be filled in_\n\n## Problem\n\nBent");
});

it("reads the chosen time of a handover", () => {
  expect(handoverSpan("hours:12")).toEqual({ hours: 12 });
  expect(handoverSpan("shift:abc")).toEqual({ shiftId: "abc" });
});
