import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InspectionRun } from "@/fetchers/inspection/inspection";
import { InspectionRunBody } from "./inspection-run-screen";

const m = vi.hoisted(() => ({
  get: vi.fn(),
  answer: vi.fn(),
  complete: vi.fn(),
  followUp: vi.fn(),
  amend: vi.fn(),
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
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
  useNavigate: () => vi.fn(),
}));
// The screen's shell (project header, tabs) is not under test.
vi.mock("@/components/common/project-layout", () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@/components/project/project-feature-gate", () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({
    canUpdateTasks: () => true,
    canCreateTasks: () => true,
    canInProject: () => true,
  }),
}));
vi.mock("@/hooks/queries/project/use-get-projects", () => ({
  default: () => ({ data: [] }),
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: m.toastError },
}));
vi.mock("@/lib/upload-task-attachment", () => ({
  uploadTaskAttachment: vi.fn(),
}));
vi.mock("@/fetchers/inspection/inspection", () => ({
  getInspection: m.get,
  answerInspectionItem: m.answer,
  completeInspection: m.complete,
  createInspectionFollowUp: m.followUp,
  amendInspection: m.amend,
  startInspection: vi.fn(),
  deleteInspection: vi.fn(),
}));

const person = { id: "u1", name: "Ana Ruiz", image: null };

const sections = [
  {
    id: "s1",
    title: "Guards",
    items: [
      {
        id: "guard",
        kind: "pass_fail" as const,
        label: "Guard in place",
        help: "Check all four bolts.",
        required: true,
        photoOnFail: true,
        critical: true,
        weight: 1,
        min: null,
        max: null,
        unit: null,
      },
      {
        id: "pressure",
        kind: "number" as const,
        label: "Air pressure",
        help: null,
        required: true,
        photoOnFail: false,
        critical: false,
        weight: 1,
        min: 2,
        max: 5,
        unit: "bar",
      },
    ],
  },
];

function answer(
  itemId: string,
  values: Partial<InspectionRun["answers"][number]>,
): InspectionRun["answers"][number] {
  return {
    itemId,
    result: null,
    numberValue: null,
    textValue: null,
    photoIds: [],
    comment: null,
    state: "unanswered",
    photos: [],
    followUpTask: null,
    followUpHidden: false,
    gaugeId: null,
    gaugeStatus: null,
    answeredBy: person,
    updatedAt: "2026-12-04T08:00:00.000Z",
    ...values,
  };
}

function makeRun(overrides: Partial<InspectionRun> = {}): InspectionRun {
  return {
    id: "run1",
    projectId: "p1",
    taskId: "t1",
    task: {
      id: "t1",
      key: "OPS-7",
      title: "Press 4 daily check",
      projectId: "p1",
    },
    checklistId: "c1",
    checklistName: "Press daily check",
    version: 1,
    status: "in_progress",
    location: "Press 4",
    asset: null,
    performer: person,
    startedAt: "2026-12-04T08:00:00.000Z",
    completedAt: null,
    score: null,
    outcome: null,
    criticalFailed: false,
    failedCount: 0,
    amendedAt: null,
    createdAt: "2026-12-04T08:00:00.000Z",
    sections,
    passScore: 100,
    followUpMode: "manual",
    answers: [],
    amendments: [],
    signOff: null,
    progress: { answered: 0, total: 2 },
    blockers: [
      { itemId: "guard", reason: "required" },
      { itemId: "pressure", reason: "required" },
    ],
    canAnswer: true,
    canAmend: false,
    canDelete: true,
    ...overrides,
  } as InspectionRun;
}

function setup() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <InspectionRunBody workspaceId="w1" projectId="p1" runId="run1" />
    </QueryClientProvider>,
  );
  return queryClient;
}

const card = (label: string) =>
  screen.getByText(label).closest("li") as HTMLElement;

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("InspectionRunBody", () => {
  it("answers a pass/fail item with one tap on a large button", async () => {
    m.get.mockResolvedValue(makeRun());
    m.answer.mockResolvedValue(
      makeRun({
        answers: [answer("guard", { result: "pass", state: "pass" })],
        progress: { answered: 1, total: 2 },
      }),
    );
    setup();

    const pass = await screen.findByRole("button", {
      name: "inspections:result.pass",
    });
    // 48px touch targets.
    expect(pass.className).toContain("min-h-12");
    expect(pass.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(pass);
    await waitFor(() =>
      expect(m.answer).toHaveBeenCalledWith("run1", "guard", {
        result: "pass",
      }),
    );
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "inspections:result.pass" })
          .getAttribute("aria-pressed"),
      ).toBe("true"),
    );
    expect(
      screen.getByText('inspections:run.progress {"answered":1,"total":2}'),
    ).toBeTruthy();
  });

  it("asks for a photo from the camera when an item that needs one fails", async () => {
    m.get.mockResolvedValue(
      makeRun({
        answers: [answer("guard", { result: "fail", state: "fail" })],
        blockers: [
          { itemId: "guard", reason: "photo_required" },
          { itemId: "pressure", reason: "required" },
        ],
      }),
    );
    setup();

    const guard = await waitFor(() => card("Guard in place"));
    expect(
      within(guard).getByText("inspections:run.photoRequiredPrompt"),
    ).toBeTruthy();
    expect(
      within(guard).getByRole("button", {
        name: "inspections:run.takePhotoOfFailure",
      }),
    ).toBeTruthy();
    expect(
      within(guard).getByText("inspections:run.blockerPhoto"),
    ).toBeTruthy();
    const input = guard.querySelector('input[type="file"]');
    expect(input?.getAttribute("accept")).toBe("image/*");
    expect(input?.getAttribute("capture")).toBe("environment");
  });

  it("shows a number item's accepted range and saves the value on Enter", async () => {
    m.get.mockResolvedValue(makeRun());
    m.answer.mockResolvedValue(makeRun());
    setup();

    const pressure = await waitFor(() => card("Air pressure"));
    expect(
      within(pressure).getByText(
        'inspections:run.limitRange {"min":"2","max":"5","unit":" bar"}',
      ),
    ).toBeTruthy();
    const input = within(pressure).getByRole("textbox", {
      name: /Air pressure/,
    });
    fireEvent.change(input, { target: { value: "6,5" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(m.answer).toHaveBeenCalledWith("run1", "pressure", {
        numberValue: 6.5,
      }),
    );
  });

  it("won't open the sign-off while items still block completion", async () => {
    m.get.mockResolvedValue(makeRun());
    setup();

    fireEvent.click(
      await screen.findByRole("button", { name: "inspections:run.finish" }),
    );
    expect(m.toastError).toHaveBeenCalledWith(
      'inspections:run.blockersToast {"count":2}',
    );
    expect(screen.queryByText("inspections:signOff.title")).toBeNull();
  });

  it("signs off with the statement and completes the run", async () => {
    const answered = makeRun({
      answers: [
        answer("guard", { result: "pass", state: "pass" }),
        answer("pressure", { numberValue: 3, state: "pass" }),
      ],
      blockers: [],
      progress: { answered: 2, total: 2 },
    });
    m.get.mockResolvedValue(answered);
    m.complete.mockResolvedValue({
      ...answered,
      status: "completed",
      outcome: "pass",
      score: 100,
      canAnswer: false,
    });
    setup();

    fireEvent.click(
      await screen.findByRole("button", { name: "inspections:run.finish" }),
    );
    const statement = await screen.findByRole("textbox", {
      name: "inspections:signOff.statementLabel",
    });
    expect((statement as HTMLTextAreaElement).value).toBe(
      "inspections:signOff.defaultStatement",
    );
    fireEvent.change(statement, {
      target: { value: "I did the press 4 check." },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "inspections:signOff.confirm" }),
    );
    await waitFor(() =>
      expect(m.complete).toHaveBeenCalledWith(
        "run1",
        "I did the press 4 check.",
      ),
    );
  });

  it("shows a completed run read-only, with its sign-off, corrections and follow-ups", async () => {
    m.get.mockResolvedValue(
      makeRun({
        status: "completed",
        completedAt: "2026-12-04T08:20:00.000Z",
        outcome: "fail",
        score: 50,
        criticalFailed: true,
        failedCount: 1,
        answers: [
          answer("guard", {
            result: "fail",
            state: "fail",
            photoIds: ["a1"],
            photos: [{ id: "a1", url: "https://example.test/asset/a1" }],
            comment: "Bolt missing",
          }),
          answer("pressure", { numberValue: 3, state: "pass" }),
        ],
        blockers: [],
        progress: { answered: 2, total: 2 },
        signOff: {
          by: person,
          at: "2026-12-04T08:20:00.000Z",
          statement: "I carried out this check.",
        },
        amendments: [
          {
            id: "am1",
            itemId: "pressure",
            before: {
              result: null,
              numberValue: 30,
              textValue: null,
              photoIds: [],
              comment: null,
            },
            after: {
              result: null,
              numberValue: 3,
              textValue: null,
              photoIds: [],
              comment: null,
            },
            reason: "Typo",
            scoreBefore: 0,
            scoreAfter: 50,
            outcomeBefore: "fail",
            outcomeAfter: "fail",
            user: person,
            createdAt: "2026-12-04T09:00:00.000Z",
          },
        ],
        canAnswer: false,
        canAmend: true,
        canDelete: false,
      }),
    );
    setup();

    expect(await screen.findByText("I carried out this check.")).toBeTruthy();
    // No answer buttons on a completed run.
    expect(
      screen.queryByRole("button", { name: "inspections:result.pass" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "inspections:run.finish" }),
    ).toBeNull();
    const guard = card("Guard in place");
    expect(within(guard).getByText("Bolt missing")).toBeTruthy();
    expect(
      within(guard).getByRole("button", { name: "inspections:followUp.open" }),
    ).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: "inspections:amend.open" }),
    ).toHaveLength(2);
    expect(screen.getByText("inspections:amend.historyTitle")).toBeTruthy();
    expect(
      screen.getByText(
        'inspections:amend.change {"before":"30 bar","after":"3 bar"}',
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "inspections:run.discard" }),
    ).toBeNull();
  });
});
