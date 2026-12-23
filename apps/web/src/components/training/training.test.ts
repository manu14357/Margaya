import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/mutations/training/use-training-mutations", () => ({}));

import {
  getNotificationContent,
  getTrainingNotificationTarget,
} from "@/lib/notification-text";
import { changeKind, draftProblem } from "./quiz-editor";

const options = [
  { id: "a", text: "Up" },
  { id: "b", text: "Behind you" },
];
const draft = {
  key: "q1",
  kind: "single" as const,
  prompt: "Where do you look first?",
  options,
  correct: ["b"],
};

describe("quiz editor", () => {
  it("accepts a complete question of every kind", () => {
    expect(draftProblem(draft)).toBeNull();
    expect(
      draftProblem({ ...draft, kind: "multiple", correct: ["a", "b"] }),
    ).toBeNull();
    expect(
      draftProblem({
        ...draft,
        kind: "true_false",
        options: [],
        correct: ["true"],
      }),
    ).toBeNull();
  });

  it("says what is missing", () => {
    expect(draftProblem({ ...draft, prompt: "  " })).toBe("prompt");
    expect(draftProblem({ ...draft, options: options.slice(0, 1) })).toBe(
      "options",
    );
    expect(
      draftProblem({ ...draft, options: [options[0], { id: "b", text: " " }] }),
    ).toBe("optionText");
    expect(draftProblem({ ...draft, correct: [] })).toBe("answer");
    expect(draftProblem({ ...draft, correct: ["a", "b"] })).toBe("answer");
  });

  it("drops the true or false answer when the question becomes another kind", () => {
    const yesNo = { ...draft, kind: "true_false" as const, correct: ["true"] };
    for (const kind of ["single", "multiple"] as const) {
      const next = { ...yesNo, ...changeKind(yesNo, kind) };
      expect(next).toMatchObject({ kind, correct: [], options });
      expect(draftProblem(next)).toBe("answer");
    }
    expect(changeKind(draft, "multiple").correct).toEqual(["b"]);
    expect(
      changeKind({ ...draft, kind: "multiple", correct: ["a", "b"] }, "single")
        .correct,
    ).toEqual(["a"]);
    expect(changeKind(draft, "true_false").correct).toEqual([]);
  });
});

describe("training notifications", () => {
  const notice = (type: string, eventData: Record<string, unknown>) => ({
    type,
    title: "stored title",
    content: "stored content",
    eventData,
  });

  it("opens the assignment, and only for training notices", () => {
    expect(
      getTrainingNotificationTarget(
        notice("training_assigned", { assignmentId: "a1" }),
      ),
    ).toEqual({ assignmentId: "a1" });
    expect(
      getTrainingNotificationTarget(
        notice("task_assigned", { assignmentId: "a1" }),
      ),
    ).toBeNull();
  });

  it("writes the notice from its own key", () => {
    const t = (key: string) => key;
    expect(
      getNotificationContent(
        notice("training_overdue", {
          assignmentId: "a1",
          courseTitle: "Forklift basics",
          dueOn: "2026-12-10",
        }),
        t as never,
      ),
    ).not.toBe("stored content");
  });
});
