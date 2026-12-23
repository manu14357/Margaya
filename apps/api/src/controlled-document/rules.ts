import type { ControlledRevisionStatus } from "../database/schema";

// Pure rules of a controlled document's revisions, kept apart from the
// database so they are tested on their own.

export type RevisionLike = {
  id: string;
  revision: number;
  status: ControlledRevisionStatus;
  effectiveFrom: string | null;
};

/** draft: never in force; effective; retired: withdrawn with no successor. */
export type DocumentState = "draft" | "effective" | "retired";

export type RevisionAction =
  | "edit"
  | "submit"
  | "send_back"
  | "approve"
  | "delete";

const FROM: Record<RevisionAction, ControlledRevisionStatus> = {
  edit: "draft",
  submit: "draft",
  send_back: "in_review",
  approve: "in_review",
  delete: "draft",
};

/** The message for a step a revision's status does not allow, or null. */
export function transitionProblem(
  status: ControlledRevisionStatus,
  action: RevisionAction,
): string | null {
  if (FROM[action] === status) return null;
  switch (action) {
    case "edit":
    case "delete":
      return "Only a draft revision can be changed";
    case "submit":
      return "Only a draft revision is sent for review";
    default:
      return "Only a revision in review is approved or sent back";
  }
}

/** The revision in force, if any. */
export function effectiveRevision<T extends RevisionLike>(
  revisions: readonly T[],
): T | null {
  return revisions.find((row) => row.status === "effective") ?? null;
}

/** The revision being worked on (draft, in review or approved), if any. */
export function pendingRevision<T extends RevisionLike>(
  revisions: readonly T[],
): T | null {
  return (
    revisions.find(
      (row) =>
        row.status === "draft" ||
        row.status === "in_review" ||
        row.status === "approved",
    ) ?? null
  );
}

export function documentState(
  revisions: readonly RevisionLike[],
): DocumentState {
  if (effectiveRevision(revisions)) return "effective";
  return revisions.some((row) => row.status === "retired")
    ? "retired"
    : "draft";
}

/** A new revision may start only while none is being worked on. */
export function newRevisionProblem(
  revisions: readonly RevisionLike[],
): string | null {
  return pendingRevision(revisions)
    ? "Finish or delete the revision being worked on first"
    : null;
}

/** The number the next revision gets. */
export function nextRevisionNumber(revisions: readonly RevisionLike[]): number {
  return revisions.reduce((max, row) => Math.max(max, row.revision), 0) + 1;
}

/**
 * An effective date is a calendar day (YYYY-MM-DD) from today on; null
 * means today. Returns the day to store, or a problem.
 */
export function effectiveDay(
  requested: string | null | undefined,
  today: string,
): { day: string } | { problem: string } {
  if (!requested) return { day: today };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(requested)) {
    return { problem: "effectiveFrom: use a date like 2026-12-31" };
  }
  if (requested < today) {
    return { problem: "effectiveFrom: the date can't be in the past" };
  }
  return { day: requested };
}

/** Whether an approved revision takes effect on `today`. */
export function isDue(revision: RevisionLike, today: string): boolean {
  return (
    revision.status === "approved" &&
    revision.effectiveFrom !== null &&
    revision.effectiveFrom <= today
  );
}

/** Whether a document may still be deleted: nothing was ever in force. */
export function mayDelete(revisions: readonly RevisionLike[]): boolean {
  return revisions.every(
    (row) => row.status === "draft" || row.status === "in_review",
  );
}

/**
 * The day the document in force is due for its periodic review: the
 * interval in months after the later of the day its revision took effect
 * and the last review. Null without an interval or a revision in force.
 */
export function reviewDueOn(
  intervalMonths: number | null,
  effectiveAt: Date | null,
  lastReviewedAt: Date | null,
): string | null {
  if (!intervalMonths || !effectiveAt) return null;
  const from =
    lastReviewedAt && lastReviewedAt > effectiveAt
      ? lastReviewedAt
      : effectiveAt;
  const day = from.getUTCDate();
  const due = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + intervalMonths, 1),
  );
  // The 31st of a shorter month falls on its last day.
  const last = new Date(
    Date.UTC(due.getUTCFullYear(), due.getUTCMonth() + 1, 0),
  ).getUTCDate();
  due.setUTCDate(Math.min(day, last));
  return due.toISOString().slice(0, 10);
}
