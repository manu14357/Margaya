// Approval records: the pure rules. A request asks named approvers; it is
// approved once `requiredCount` of them approve ("all" is the approver
// count), and it closes without approval as soon as that can no longer
// happen. Ordered requests let one approver decide at a time, in position
// order. Everything here is pure so the rules are tested without a database.

export const APPROVAL_DECISIONS = [
  "approved",
  "rejected",
  "changes_requested",
] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

export const APPROVAL_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "changes_requested",
  "cancelled",
] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const MAX_APPROVERS = 20;
export const MAX_REASON_LENGTH = 2000;
export const MAX_COMMENT_LENGTH = 4000;

export type ApproverState = {
  userId: string | null;
  position: number;
  decision: ApprovalDecision | null;
};

/**
 * The request's status after its approvers' decisions: approved once enough
 * approve; closed without approval once the undecided approvers can no
 * longer make up the difference (rejected when anyone rejected, otherwise
 * changes requested); pending otherwise.
 */
export function resolveApprovalStatus(
  requiredCount: number,
  approvers: readonly ApproverState[],
): Exclude<ApprovalStatus, "cancelled"> {
  let approved = 0;
  let undecided = 0;
  let rejected = 0;
  for (const approver of approvers) {
    if (approver.decision === "approved") approved += 1;
    else if (approver.decision === null) undecided += 1;
    else if (approver.decision === "rejected") rejected += 1;
  }
  if (approved >= requiredCount) return "approved";
  if (approved + undecided < requiredCount) {
    return rejected > 0 ? "rejected" : "changes_requested";
  }
  return "pending";
}

/**
 * Who may decide now: every undecided approver, or for an ordered request
 * only the first undecided one by position. Empty once nobody is left.
 */
export function approversWhoseTurn<T extends ApproverState>(
  approvers: readonly T[],
  ordered: boolean,
): T[] {
  const undecided = approvers
    .filter((approver) => approver.decision === null)
    .sort((a, b) => a.position - b.position);
  if (!ordered) return undecided;
  return undecided.slice(0, 1);
}

/** Whether `userId` may record a decision on this request now. */
export function canDecideNow(
  approvers: readonly ApproverState[],
  ordered: boolean,
  userId: string,
): boolean {
  return approversWhoseTurn(approvers, ordered).some(
    (approver) => approver.userId === userId,
  );
}

/** The number of approvals a request needs: a valid N, else "all". */
export function normalizeRequiredCount(
  requiredCount: number | null | undefined,
  approverCount: number,
): number {
  if (
    requiredCount === null ||
    requiredCount === undefined ||
    !Number.isInteger(requiredCount)
  ) {
    return approverCount;
  }
  return Math.min(Math.max(requiredCount, 1), approverCount);
}

/** The parts of a task an approval covers; see fingerprint.ts. */
export const FINGERPRINT_PARTS = [
  "title",
  "description",
  "fields",
  "attachments",
] as const;
export type FingerprintPart = (typeof FINGERPRINT_PARTS)[number];
export type TaskFingerprint = Record<FingerprintPart, string>;

/**
 * A fingerprint as one opaque string, as the approval read shows it and a
 * decision may send back to say what the approver saw.
 */
export function fingerprintToken(fingerprint: TaskFingerprint): string {
  return FINGERPRINT_PARTS.map((part) => fingerprint[part]).join(".");
}

/**
 * The parts that differ between an approved state and the current one, in
 * a fixed order; empty when nothing changed. A missing part (an older
 * record) never counts as a change.
 */
export function changedParts(
  approved: Partial<Record<string, string>> | null | undefined,
  current: TaskFingerprint | null | undefined,
): FingerprintPart[] {
  if (!approved || !current) return [];
  return FINGERPRINT_PARTS.filter((part) => {
    const before = approved[part];
    return typeof before === "string" && before !== current[part];
  });
}
