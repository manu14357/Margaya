import { Check, CircleDashed, MessageSquareWarning, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type {
  ApprovalApprover,
  ApprovalDecision,
  ApprovalRequest,
} from "@/fetchers/task-approval";
import {
  useCancelTaskApproval,
  useDecideTaskApproval,
} from "@/hooks/mutations/task-approval/use-task-approval-mutations";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/format";
import { getInitials } from "@/lib/get-initials";
import { toast } from "@/lib/toast";

const MAX_COMMENT_LENGTH = 4000;

type Translate = (key: string, options?: Record<string, unknown>) => string;

export const STATUS_VARIANTS = {
  pending: "info",
  approved: "success",
  rejected: "error",
  changes_requested: "warning",
  cancelled: "secondary",
} as const;

const DECISION_KEYS = {
  approved: "approvals:decision.approved",
  rejected: "approvals:decision.rejected",
  changes_requested: "approvals:decision.changes_requested",
} as const;

/** "title, description": the changed parts of a task, in words. */
export function changedPartsText(parts: readonly string[], t: Translate) {
  return parts.map((part) => t(`approvals:parts.${part}`)).join(", ");
}

function DecisionIcon({
  decision,
}: {
  decision: ApprovalApprover["decision"];
}) {
  if (decision === "approved")
    return <Check className="size-3.5 text-success-foreground" aria-hidden />;
  if (decision === "rejected")
    return <X className="size-3.5 text-destructive-foreground" aria-hidden />;
  if (decision === "changes_requested")
    return (
      <MessageSquareWarning
        className="size-3.5 text-warning-foreground"
        aria-hidden
      />
    );
  return (
    <CircleDashed className="size-3.5 text-muted-foreground" aria-hidden />
  );
}

/**
 * One approval record: its rule, the approvers with their decisions, and,
 * for the approver whose turn it is, the decision form.
 */
export default function ApprovalRecord({
  taskId,
  request,
  userId,
  canDecide,
  canCancel,
  fingerprint,
}: {
  taskId: string;
  request: ApprovalRequest;
  userId: string | undefined;
  canDecide: boolean;
  canCancel: boolean;
  /** The task's state as shown; a decision is refused once it changes. */
  fingerprint?: string | null;
}) {
  const { t } = useTranslation();
  const cancel = useCancelTaskApproval(taskId);
  const pending = request.status === "pending";
  const count = request.approvers.length;
  const mine = request.approvers.find((approver) => approver.userId === userId);
  const showDecision = pending && canDecide && mine?.isTurn && !mine.decision;

  return (
    <section className="space-y-3" aria-label={t("approvals:record.label")}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={STATUS_VARIANTS[request.status]}>
          {t(`approvals:status.${request.status}`)}
        </Badge>
        <span className="text-muted-foreground text-xs">
          {request.requiredCount < count
            ? t("approvals:record.ruleAny", {
                required: request.requiredCount,
                total: count,
              })
            : t("approvals:record.ruleAll")}
          {request.ordered && ` · ${t("approvals:record.ordered")}`}
          {" · "}
          {t("approvals:record.progress", {
            approved: request.approvedCount,
            required: request.requiredCount,
          })}
        </span>
      </div>
      <div className="space-y-1 text-sm">
        <p className="whitespace-pre-wrap break-words">{request.reason}</p>
        <p className="text-muted-foreground text-xs">
          {t("approvals:record.requestedBy", {
            name: request.requestedBy?.name ?? t("common:people.someone"),
            date: formatDateTime(request.createdAt),
          })}
        </p>
      </div>

      <ol className="space-y-2">
        {request.approvers.map((approver) => (
          <li
            key={approver.id}
            className={cn(
              "rounded-md border px-3 py-2",
              approver.isTurn && pending && "border-info/40 bg-info/4",
            )}
          >
            <div className="flex items-center gap-2">
              <Avatar className="size-6">
                {approver.image && <AvatarImage src={approver.image} alt="" />}
                <AvatarFallback className="text-[10px]">
                  {getInitials(approver.name)}
                </AvatarFallback>
              </Avatar>
              <span className="min-w-0 flex-1 truncate font-medium text-sm">
                {approver.name}
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 text-xs">
                <DecisionIcon decision={approver.decision} />
                {approver.decision
                  ? t(DECISION_KEYS[approver.decision])
                  : pending
                    ? approver.isTurn
                      ? approver.userId === userId
                        ? t("approvals:record.yourTurn")
                        : t("approvals:record.waiting")
                      : t("approvals:record.notYet")
                    : t("approvals:record.noDecision")}
              </span>
            </div>
            {approver.decidedAt && (
              <p className="mt-1 text-muted-foreground text-xs">
                {approver.statusName
                  ? t("approvals:record.decidedIn", {
                      date: formatDateTime(approver.decidedAt),
                      column: approver.statusName,
                    })
                  : formatDateTime(approver.decidedAt)}
              </p>
            )}
            {approver.comment && (
              <p className="mt-1 whitespace-pre-wrap break-words text-sm">
                {approver.comment}
              </p>
            )}
            {approver.decision && approver.changedSinceDecision.length > 0 && (
              <p className="mt-1 text-warning-foreground text-xs">
                {t("approvals:record.changedSinceDecision", {
                  parts: changedPartsText(approver.changedSinceDecision, t),
                })}
              </p>
            )}
          </li>
        ))}
      </ol>

      {showDecision && request.requestedBy?.id === userId && (
        <p className="text-muted-foreground text-sm">
          {t("approvals:self.decideHint")}
        </p>
      )}
      {showDecision && (
        <DecisionForm
          taskId={taskId}
          requestId={request.id}
          fingerprint={fingerprint ?? null}
        />
      )}

      {pending && canCancel && (
        <div className="flex justify-end">
          <Button
            variant="ghost"
            size="sm"
            loading={cancel.isPending}
            onClick={() =>
              cancel.mutate(request.id, {
                onSuccess: () => toast.success(t("approvals:cancel.success")),
                onError: (error) =>
                  toast.error(error.message || t("approvals:cancel.error")),
              })
            }
          >
            {t("approvals:cancel.action")}
          </Button>
        </div>
      )}
    </section>
  );
}

function DecisionForm({
  taskId,
  requestId,
  fingerprint,
}: {
  taskId: string;
  requestId: string;
  fingerprint: string | null;
}) {
  const { t } = useTranslation();
  const id = useId();
  const decide = useDecideTaskApproval(taskId);
  const [comment, setComment] = useState("");
  const [choice, setChoice] = useState<ApprovalDecision | null>(null);

  const submit = (decision: ApprovalDecision) => {
    setChoice(decision);
    decide.mutate(
      {
        requestId,
        decision,
        ...(comment.trim() ? { comment: comment.trim() } : {}),
        // The version the approver is looking at; the API refuses the
        // decision when the task changed since.
        ...(fingerprint ? { expectedFingerprint: fingerprint } : {}),
      },
      {
        onSuccess: () => toast.success(t("approvals:decide.success")),
        onError: (error) =>
          toast.error(error.message || t("approvals:decide.error")),
      },
    );
  };

  return (
    <div className="space-y-2 rounded-md border bg-muted/30 p-3">
      <Label htmlFor={`${id}-comment`}>{t("approvals:decide.comment")}</Label>
      <Textarea
        id={`${id}-comment`}
        value={comment}
        maxLength={MAX_COMMENT_LENGTH}
        onChange={(event) => setComment(event.target.value)}
        rows={2}
      />
      <div className="flex flex-wrap justify-end gap-2 max-sm:flex-col-reverse">
        <Button
          variant="outline"
          disabled={decide.isPending}
          loading={decide.isPending && choice === "changes_requested"}
          onClick={() => submit("changes_requested")}
        >
          {t("approvals:decide.requestChanges")}
        </Button>
        <Button
          variant="destructive-outline"
          disabled={decide.isPending}
          loading={decide.isPending && choice === "rejected"}
          onClick={() => submit("rejected")}
        >
          {t("approvals:decide.reject")}
        </Button>
        <Button
          disabled={decide.isPending}
          loading={decide.isPending && choice === "approved"}
          onClick={() => submit("approved")}
        >
          {t("approvals:decide.approve")}
        </Button>
      </div>
    </div>
  );
}
