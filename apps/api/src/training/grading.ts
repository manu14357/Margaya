import type { TrainingQuestionKind } from "../database/schema";

// Pure rules of the Training app: grading a quiz on the server against the
// stored key, and what an assignment means for one person today.

export type GradedQuestion = {
  id: string;
  kind: TrainingQuestionKind;
  options: readonly { id: string }[];
  correct: readonly string[];
};

/** Question id to the option ids picked ("true" / "false" for true/false). */
export type Answers = Readonly<Record<string, readonly string[]>>;

/**
 * The percent of questions answered exactly right, rounded down, so 79.9
 * never passes an 80 mark. A multiple-answer question counts only when the
 * picked set is the right set. Answers to unknown questions are ignored.
 */
export function gradeQuiz(
  questions: readonly GradedQuestion[],
  answers: Answers,
): { score: number; right: number; total: number } {
  const total = questions.length;
  if (total === 0) return { score: 100, right: 0, total: 0 };
  let right = 0;
  for (const question of questions) {
    const picked = new Set(answers[question.id] ?? []);
    const key = new Set(question.correct);
    if (picked.size === key.size && [...key].every((id) => picked.has(id))) {
      right++;
    }
  }
  return { score: Math.floor((right * 100) / total), right, total };
}

/** Why a question can't be saved, or null. */
export function questionProblem(question: {
  kind: TrainingQuestionKind;
  options: readonly { id: string; text: string }[];
  correct: readonly string[];
}): string | null {
  const correct = new Set(question.correct);
  if (correct.size !== question.correct.length) {
    return "an answer is marked right twice";
  }
  if (question.kind === "true_false") {
    if (question.options.length > 0) return "true/false has no options";
    if (
      question.correct.length !== 1 ||
      !["true", "false"].includes(question.correct[0] ?? "")
    ) {
      return "pick true or false as the right answer";
    }
    return null;
  }
  const ids = new Set(question.options.map((option) => option.id));
  if (ids.size !== question.options.length) return "two options share an id";
  if (question.options.length < 2) return "give at least two options";
  if (question.options.some((option) => option.text.trim() === "")) {
    return "an option has no text";
  }
  if ([...correct].some((id) => !ids.has(id))) {
    return "a right answer is not one of the options";
  }
  if (question.kind === "single" && correct.size !== 1) {
    return "a single-choice question has exactly one right answer";
  }
  if (question.kind === "multiple" && correct.size < 1) {
    return "mark at least one right answer";
  }
  return null;
}

export type AssignmentState = "done" | "overdue" | "due_soon" | "to_do";

/** One person's state on one assignment, today (all days are YYYY-MM-DD). */
export function assignmentState(input: {
  dueOn: string | null;
  completedOn: string | null;
  today: string;
  dueSoonDays: number;
}): AssignmentState {
  if (input.completedOn) return "done";
  if (!input.dueOn) return "to_do";
  if (input.dueOn < input.today) return "overdue";
  return input.dueOn <= addDays(input.today, input.dueSoonDays)
    ? "due_soon"
    : "to_do";
}

/** Tries left; null: no limit. */
export function attemptsLeft(maxAttempts: number | null, used: number) {
  return maxAttempts === null ? null : Math.max(0, maxAttempts - used);
}

/** The last day of a granted skill, or null for good. */
export function skillExpiry(
  completedOn: string,
  courseDays: number | null,
  skillDays: number | null,
): string | null {
  const days = courseDays ?? skillDays;
  return days ? addDays(completedOn, days) : null;
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
