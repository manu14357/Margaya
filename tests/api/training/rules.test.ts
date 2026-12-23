import { describe, expect, it } from "vitest";
import {
  assignmentState,
  attemptsLeft,
  gradeQuiz,
  questionProblem,
  skillExpiry,
} from "../../../apps/api/src/training/grading";
import { noticeDue } from "../../../apps/api/src/training/notices";

const options = [
  { id: "a", text: "A" },
  { id: "b", text: "B" },
  { id: "c", text: "C" },
];

describe("gradeQuiz", () => {
  const questions = [
    { id: "q1", kind: "single" as const, options, correct: ["a"] },
    { id: "q2", kind: "multiple" as const, options, correct: ["a", "b"] },
    { id: "q3", kind: "true_false" as const, options: [], correct: ["true"] },
  ];

  it("counts only exact answers and rounds down", () => {
    expect(
      gradeQuiz(questions, { q1: ["a"], q2: ["b", "a"], q3: ["false"] }),
    ).toEqual({ score: 66, right: 2, total: 3 });
  });

  it("gives nothing for a part of a multiple answer, or for picking all", () => {
    expect(gradeQuiz(questions, { q2: ["a"] }).right).toBe(0);
    expect(gradeQuiz(questions, { q2: ["a", "b", "c"] }).right).toBe(0);
    expect(gradeQuiz(questions, { q1: ["a", "b"] }).right).toBe(0);
  });

  it("ignores answers to questions that aren't there", () => {
    expect(gradeQuiz(questions, { other: ["a"] })).toEqual({
      score: 0,
      right: 0,
      total: 3,
    });
  });
});

describe("questionProblem", () => {
  it("accepts one right single, several right multiple, true or false", () => {
    for (const question of [
      { kind: "single" as const, options, correct: ["b"] },
      { kind: "multiple" as const, options, correct: ["a", "c"] },
      { kind: "true_false" as const, options: [], correct: ["false"] },
    ]) {
      expect(questionProblem(question)).toBeNull();
    }
  });

  it("refuses what can't be graded", () => {
    for (const question of [
      { kind: "single" as const, options, correct: ["a", "b"] },
      { kind: "single" as const, options, correct: ["nope"] },
      { kind: "multiple" as const, options, correct: [] },
      { kind: "single" as const, options: options.slice(0, 1), correct: ["a"] },
      { kind: "true_false" as const, options: [], correct: ["maybe"] },
    ]) {
      expect(questionProblem(question)).not.toBeNull();
    }
  });
});

describe("assignmentState", () => {
  const at = (dueOn: string | null, completedOn: string | null = null) =>
    assignmentState({
      dueOn,
      completedOn,
      today: "2026-12-15",
      dueSoonDays: 3,
    });
  it("goes from to do to due soon to overdue, and stays done", () => {
    expect(at(null)).toBe("to_do");
    expect(at("2026-12-19")).toBe("to_do");
    expect(at("2026-12-18")).toBe("due_soon");
    expect(at("2026-12-15")).toBe("due_soon");
    expect(at("2026-12-14")).toBe("overdue");
    expect(at("2026-12-14", "2026-12-20")).toBe("done");
  });
});

describe("tries and skills", () => {
  it("never goes below zero, and null means no limit", () => {
    expect(attemptsLeft(null, 9)).toBeNull();
    expect(attemptsLeft(2, 1)).toBe(1);
    expect(attemptsLeft(2, 5)).toBe(0);
  });

  it("takes the course's days before the skill's", () => {
    expect(skillExpiry("2026-12-15", 10, 365)).toBe("2026-12-25");
    expect(skillExpiry("2026-12-15", null, 1)).toBe("2026-12-16");
    expect(skillExpiry("2026-12-15", null, null)).toBeNull();
  });
});

describe("noticeDue", () => {
  const due = (dueOn: string | null, ...sent: string[]) =>
    noticeDue({
      dueOn,
      today: "2026-12-15",
      sent: new Set(sent) as Parameters<typeof noticeDue>[0]["sent"],
    });
  it("says assigned first, then due soon, then overdue, each once", () => {
    expect(due("2026-12-01")).toBe("assigned");
    expect(due(null, "assigned")).toBeNull();
    expect(due("2026-12-30", "assigned")).toBeNull();
    expect(due("2026-12-17", "assigned")).toBe("due_soon");
    expect(due("2026-12-17", "assigned", "due_soon")).toBeNull();
    expect(due("2026-12-14", "assigned", "due_soon")).toBe("overdue");
    expect(due("2026-12-14", "assigned", "overdue")).toBeNull();
  });
});
