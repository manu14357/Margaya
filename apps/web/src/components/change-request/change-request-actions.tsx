import { AlertTriangle, Ban, Rocket } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import { useInlineSignature } from "@/components/signatures/signature-fields";
import ApprovalRequestForm from "@/components/task-approval/approval-request-form";
import { askAgain } from "@/components/task-approval/task-approval-dialog";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import type {
  ChangeRequest,
  ChangeStageInput,
  ReleaseResult,
} from "@/fetchers/change-request/change-request";
import {
  useChangeStage,
  useReleaseChangeRequest,
} from "@/hooks/mutations/change-request/use-change-request-mutations";
import { useReleaseCheck } from "@/hooks/queries/change-request/use-change-requests";
import { useTaskApprovals } from "@/hooks/queries/task-approval/use-task-approvals";
import type { PostingProblem } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { ChangeRequestDiffView } from "./change-request-review";
import {
  errorMessage,
  newIdempotencyKey,
  readApiError,
  useReleaseProblemText,
} from "./change-request-ui";

type StageAction = ChangeStageInput["action"];

/**
 * The stage moves the server allows the caller now (allowedActions):
 * submit for review, back to draft, cancel, reopen and release. Approval
 * itself happens on the task's approval request.
 */
export function ChangeRequestActions({
  changeRequest,
  workspaceId,
}: {
  changeRequest: ChangeRequest;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const stage = useChangeStage(workspaceId, changeRequest.id);
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const allowed = new Set(changeRequest.allowedActions);

  const move = (action: StageAction, done: string) =>
    stage.mutate(
      { action, expectedStage: changeRequest.stage },
      {
        onSuccess: () => toast.success(done),
        onError: (caught) =>
          toast.error(
            errorMessage(caught, t("changeRequests:toast.stageError")),
          ),
      },
    );

  if (allowed.size === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {allowed.has("release") && (
        <Button size="sm" onClick={() => setReleasing(true)}>
          <Rocket aria-hidden />
          {t("changeRequests:actions.release")}
        </Button>
      )}
      {allowed.has("submit") && (
        <Button size="sm" onClick={() => setSubmitting(true)}>
          {t("changeRequests:actions.submit")}
        </Button>
      )}
      {allowed.has("reopen") && (
        <Button
          size="sm"
          variant="outline"
          loading={stage.isPending}
          onClick={() => move("reopen", t("changeRequests:toast.reopened"))}
        >
          {t("changeRequests:actions.reopen")}
        </Button>
      )}
      {allowed.has("back_to_draft") && (
        <Button
          size="sm"
          variant="outline"
          loading={stage.isPending}
          onClick={() =>
            move("back_to_draft", t("changeRequests:toast.backToDraft"))
          }
        >
          {t("changeRequests:actions.backToDraft")}
        </Button>
      )}
      {allowed.has("cancel") && (
        <Button size="sm" variant="ghost" onClick={() => setCancelling(true)}>
          {t("changeRequests:actions.cancel")}
        </Button>
      )}

      <SubmitDialog
        changeRequest={changeRequest}
        workspaceId={workspaceId}
        open={submitting}
        onOpenChange={setSubmitting}
      />
      <ReleaseDialog
        changeRequest={changeRequest}
        workspaceId={workspaceId}
        open={releasing}
        onOpenChange={setReleasing}
      />
      <AlertDialog open={cancelling} onOpenChange={setCancelling}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("changeRequests:cancel.title", {
                number: changeRequest.number,
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("changeRequests:cancel.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>
              {t("changeRequests:cancel.keep")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              loading={stage.isPending}
              onClick={() => {
                move("cancel", t("changeRequests:toast.cancelled"));
                setCancelling(false);
              }}
            >
              {t("changeRequests:cancel.confirm")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/**
 * Submit for review. The workspace's approval policy for change requests
 * picks the approvers; without one, the person names them here (the task's
 * own approval request form), then the submit goes through.
 */
function SubmitDialog({
  changeRequest,
  workspaceId,
  open,
  onOpenChange,
}: {
  changeRequest: ChangeRequest;
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const stage = useChangeStage(workspaceId, changeRequest.id);
  const [needsApprovers, setNeedsApprovers] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A second round usually goes to the people who refused the first.
  const approvals = useTaskApprovals(open ? changeRequest.taskId : undefined);
  const earlier = approvals.data?.current ?? null;

  const close = (next: boolean) => {
    if (!next) {
      setNeedsApprovers(false);
      setError(null);
    }
    onOpenChange(next);
  };
  const submit = () => {
    setError(null);
    stage.mutate(
      { action: "submit", expectedStage: "draft" },
      {
        onSuccess: () => {
          toast.success(
            t("changeRequests:toast.submitted", {
              number: changeRequest.number,
            }),
          );
          close(false);
        },
        onError: (caught) => {
          const problem = readApiError(caught);
          if (problem?.code === "APPROVERS_REQUIRED") {
            setNeedsApprovers(true);
            return;
          }
          setError(errorMessage(caught, t("changeRequests:toast.stageError")));
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {t("changeRequests:submit.title", { number: changeRequest.number })}
          </DialogTitle>
          <DialogDescription>
            {needsApprovers
              ? t("changeRequests:submit.nameApprovers")
              : t("changeRequests:submit.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {needsApprovers ? (
            <ApprovalRequestForm
              taskId={changeRequest.taskId}
              projectId={changeRequest.projectId}
              initial={earlier ? askAgain(earlier) : undefined}
              selfWhenAlone={approvals.data?.can.requestSelf}
              onDone={submit}
            />
          ) : (
            <p className="text-muted-foreground text-sm">
              {t("changeRequests:submit.freezeNote")}
            </p>
          )}
          {error && (
            <p role="alert" className="mt-3 text-destructive text-sm">
              {error}
            </p>
          )}
        </DialogPanel>
        {!needsApprovers && (
          <DialogFooter>
            <Button variant="outline" onClick={() => close(false)}>
              {t("common:actions.cancel")}
            </Button>
            <Button loading={stage.isPending} onClick={submit}>
              {t("changeRequests:actions.submit")}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ProblemList({ problems }: { problems: readonly PostingProblem[] }) {
  const describe = useReleaseProblemText();
  return (
    <ul className="flex flex-col divide-y rounded-lg border bg-card">
      {problems.map((problem, index) => (
        <li
          key={`${problem.code}-${problem.target?.id ?? index}`}
          className="flex items-start gap-2.5 px-3 py-2 text-sm leading-5"
        >
          {problem.severity === "block" ? (
            <Ban
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-destructive"
            />
          ) : (
            <AlertTriangle
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-warning-foreground"
            />
          )}
          <span className="min-w-0 break-words">{describe(problem)}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Release: the checks first (blocks stop it, warnings are acknowledged),
 * then one release with a key, so a retry after a lost answer changes
 * nothing twice.
 */
function ReleaseDialog({
  changeRequest,
  workspaceId,
  open,
  onOpenChange,
}: {
  changeRequest: ChangeRequest;
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const describe = useReleaseProblemText();
  const check = useReleaseCheck(workspaceId, changeRequest.id, open);
  const release = useReleaseChangeRequest(workspaceId, changeRequest.id);
  const signing = useInlineSignature(workspaceId, "change_request", [
    "released",
  ]);
  const preflight = usePreflight<ReleaseResult>();
  const key = useRef<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const problems = (check.data?.problems ?? []) as PostingProblem[];
  const blocked = problems.some((problem) => problem.severity === "block");
  const warnings = problems.filter((problem) => problem.severity === "warn");

  const close = (next: boolean) => {
    if (!next) {
      setAcknowledged(false);
      key.current = null;
      signing.reset();
    }
    onOpenChange(next);
  };
  const run = () => {
    key.current ??= newIdempotencyKey();
    const idempotencyKey = key.current;
    void preflight
      .run((codes) =>
        release.mutateAsync({
          acknowledgedWarnings: [
            ...new Set([...codes, ...warnings.map((problem) => problem.code)]),
          ],
          idempotencyKey,
          signature: signing.signature,
        }),
      )
      .then((result) => {
        if (!result) return;
        toast.success(
          t("changeRequests:toast.released", { number: changeRequest.number }),
        );
        if (result.pdfStored === false) {
          toast.info(t("changeRequests:toast.pdfSkipped"));
        }
        close(false);
      })
      .catch((caught: unknown) => {
        // A wrong password shows in the signing fields; nothing was released.
        if (signing.showError(caught)) return;
        toast.error(
          errorMessage(caught, t("changeRequests:toast.releaseError")),
        );
      });
  };

  return (
    <>
      <Dialog open={open} onOpenChange={close}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {t("changeRequests:release.title", {
                number: changeRequest.number,
              })}
            </DialogTitle>
            <DialogDescription>
              {t("changeRequests:release.description", {
                count: changeRequest.items.length,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-3">
            {check.isPending ? (
              <p className="text-muted-foreground text-sm">
                {t("changeRequests:release.checking")}
              </p>
            ) : check.isError ? (
              <p role="alert" className="text-destructive text-sm">
                {t("changeRequests:release.checkError")}
              </p>
            ) : problems.length === 0 ? (
              <p className="text-sm">{t("changeRequests:release.ready")}</p>
            ) : (
              <>
                <p className="text-sm">
                  {blocked
                    ? t("changeRequests:release.blocked")
                    : t("changeRequests:release.warnings")}
                </p>
                <ProblemList problems={problems} />
                {!blocked && (
                  <div className="flex items-start gap-2">
                    <Checkbox
                      id={`release-ack-${changeRequest.id}`}
                      checked={acknowledged}
                      onCheckedChange={(value) =>
                        setAcknowledged(value === true)
                      }
                    />
                    <Label
                      htmlFor={`release-ack-${changeRequest.id}`}
                      className="font-normal text-sm leading-5"
                    >
                      {t("changeRequests:release.acknowledge")}
                    </Label>
                  </div>
                )}
              </>
            )}
            {open && (
              <section className="flex min-w-0 flex-col gap-2">
                <h3 className="font-medium text-sm">
                  {t("changeRequests:release.changes")}
                </h3>
                <ChangeRequestDiffView
                  workspaceId={workspaceId}
                  changeRequestId={changeRequest.id}
                />
              </section>
            )}
            {signing.fields}
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" onClick={() => close(false)}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              loading={release.isPending || preflight.pending}
              disabled={
                check.isPending ||
                check.isError ||
                blocked ||
                (warnings.length > 0 && !acknowledged) ||
                !signing.ready
              }
              onClick={run}
            >
              <Rocket aria-hidden />
              {t("changeRequests:actions.release")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <PreflightDialog {...preflight.dialogProps} describe={describe} />
    </>
  );
}
