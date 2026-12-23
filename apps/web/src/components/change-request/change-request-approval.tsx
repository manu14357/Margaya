import { useState } from "react";
import { useTranslation } from "react-i18next";
import TaskApprovalDialog from "@/components/task-approval/task-approval-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ChangeRequest } from "@/fetchers/change-request/change-request";
import { useTaskApprovals } from "@/hooks/queries/task-approval/use-task-approvals";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/format";

const STATE_VARIANT = {
  none: "info",
  pending: "info",
  approved: "success",
  rejected: "error",
  changes_requested: "warning",
} as const;

const DECISION_KEYS = {
  approved: "approvals:decision.approved",
  rejected: "approvals:decision.rejected",
  changes_requested: "approvals:decision.changes_requested",
} as const;

/**
 * The review of a change request, where people work on it: who has to
 * approve, what each said, and the decision itself for the approver whose
 * turn it is. A round that was refused keeps showing on the draft, so the
 * person who changes it reads why. The records live on the task's approval.
 */
export function ChangeRequestApproval({
  changeRequest,
}: {
  changeRequest: ChangeRequest;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { data } = useTaskApprovals(changeRequest.taskId);
  const { stage } = changeRequest;
  const round = data?.current ?? null;
  const refused =
    round?.status === "rejected" || round?.status === "changes_requested";
  // Outside review an earlier round matters only while it was refused.
  const lastRound = stage === "draft" && refused;
  const state = lastRound
    ? (round?.status as "rejected" | "changes_requested")
    : changeRequest.approval.state;
  if (!lastRound && (stage === "draft" || stage === "cancelled")) return null;
  if (stage !== "in_review" && state === "none") return null;
  const canDecide = stage === "in_review" && Boolean(data?.can.decide);

  return (
    <section
      aria-label={t("changeRequests:approval.label")}
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-md border px-3 py-2",
        canDecide && "border-primary/40 bg-primary/4",
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 text-sm">
        <span className="text-muted-foreground">
          {lastRound
            ? t("changeRequests:approval.lastReview")
            : t("changeRequests:approval.label")}
        </span>
        <Badge variant={STATE_VARIANT[state]} size="sm">
          {t(`changeRequests:approval.states.${state}`)}
        </Badge>
        {round && state === "pending" && (
          <span className="text-muted-foreground text-xs">
            {t("approvals:record.progress", {
              approved: round.approvedCount,
              required: round.requiredCount,
            })}
          </span>
        )}
        {round && (
          <Button
            size={canDecide ? "sm" : "xs"}
            variant={canDecide ? "default" : "ghost"}
            className="ms-auto"
            onClick={() => setOpen(true)}
          >
            {canDecide
              ? t("changeRequests:approval.decide")
              : t("changeRequests:approval.view")}
          </Button>
        )}
      </div>
      {round && (
        <ul className="flex min-w-0 flex-col gap-1 text-sm">
          {round.approvers.map((approver) => (
            <li key={approver.id} className="min-w-0">
              <span className="font-medium">{approver.name}</span>{" "}
              <span className="text-muted-foreground text-xs">
                {approver.decision
                  ? t(DECISION_KEYS[approver.decision])
                  : round.status === "pending"
                    ? approver.isTurn
                      ? t("approvals:record.waiting")
                      : t("approvals:record.notYet")
                    : t("approvals:record.noDecision")}
                {approver.decidedAt &&
                  ` · ${formatDateTime(approver.decidedAt)}`}
              </span>
              {approver.comment && (
                <p className="whitespace-pre-wrap break-words border-s-2 ps-2 text-sm">
                  {approver.comment}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {/* A rejection sends the change back to draft by itself. */}
      {lastRound && state === "rejected" && (
        <p className="text-sm">{t("changeRequests:approval.afterRejection")}</p>
      )}
      {stage === "in_review" && state === "none" && (
        <p className="text-muted-foreground text-xs">
          {t("changeRequests:approval.askHint")}
        </p>
      )}
      <TaskApprovalDialog
        open={open}
        onOpenChange={setOpen}
        taskId={changeRequest.taskId}
        projectId={changeRequest.projectId}
        selfWhenAlone
      />
    </section>
  );
}
