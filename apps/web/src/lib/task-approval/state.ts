// Pure helpers for approval records in the web app: the card badge, the
// panel's summary line and the "any N of" choices. No hooks, so they are
// tested on their own.

export type ApprovalState =
  | "none"
  | "pending"
  | "approved"
  | "rejected"
  | "changes_requested";

export type ApprovalBadge = {
  /** i18n key under the `approvals` namespace. */
  labelKey:
    | "approvals:badge.awaiting"
    | "approvals:badge.awaitingYou"
    | "approvals:badge.approved"
    | "approvals:badge.changed"
    | "approvals:badge.rejected"
    | "approvals:badge.changesRequested";
  variant: "info" | "warning" | "success" | "error";
};

/** The card badge for a task's approval state, or null for none. */
export function approvalBadge(row: {
  state: ApprovalState;
  changedSinceApproval: boolean;
  awaitingMe: boolean;
}): ApprovalBadge | null {
  switch (row.state) {
    case "pending":
      return row.awaitingMe
        ? { labelKey: "approvals:badge.awaitingYou", variant: "warning" }
        : { labelKey: "approvals:badge.awaiting", variant: "info" };
    case "approved":
      return row.changedSinceApproval
        ? { labelKey: "approvals:badge.changed", variant: "warning" }
        : { labelKey: "approvals:badge.approved", variant: "success" };
    case "rejected":
      return { labelKey: "approvals:badge.rejected", variant: "error" };
    case "changes_requested":
      return {
        labelKey: "approvals:badge.changesRequested",
        variant: "warning",
      };
    default:
      return null;
  }
}

/**
 * The "how many must approve" choices for n approvers: all of them, then
 * any 1 .. n-1. One approver needs no choice.
 */
export function requiredCountChoices(approverCount: number): number[] {
  if (approverCount <= 1) return [];
  return Array.from({ length: approverCount - 1 }, (_, index) => index + 1);
}

/** Adds or removes an approver while keeping the order people were picked in. */
export function toggleApprover(
  current: readonly string[],
  userId: string,
  checked: boolean,
): string[] {
  const without = current.filter((id) => id !== userId);
  return checked ? [...without, userId] : without;
}

/** Status values of columns whose tasks are locked: locking and closed. */
export function lockedStatuses(
  columns: readonly { slug: string; group: string; locksTasks: boolean }[],
): Set<string> {
  return new Set(
    columns
      .filter(
        (column) =>
          column.locksTasks &&
          (column.group === "completed" || column.group === "cancelled"),
      )
      .map((column) => column.slug),
  );
}
