import { Lock, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import useAuth from "@/components/providers/auth-provider/hooks/use-auth";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import type { ApprovalRequest } from "@/fetchers/task-approval";
import { useTaskApprovals } from "@/hooks/queries/task-approval/use-task-approvals";
import { formatDateShort } from "@/lib/format";
import ApprovalRecord, {
  changedPartsText,
  STATUS_VARIANTS,
} from "./approval-record";
import ApprovalRequestForm from "./approval-request-form";
import ReopenForm from "./reopen-form";

/** What the request form starts with when approval is asked again. */
export function askAgain(request: ApprovalRequest) {
  return {
    approverIds: request.approvers.flatMap((approver) =>
      approver.userId ? [approver.userId] : [],
    ),
    requiredCount: request.requiredCount,
    ordered: request.ordered,
  };
}

/**
 * A task's approval records and lock: the current request with its
 * approvers, a form to request approval (again), earlier requests, and for
 * a locked task the way to reopen it.
 */
export default function TaskApprovalDialog({
  open,
  onOpenChange,
  taskId,
  projectId,
  selfWhenAlone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  taskId: string;
  projectId: string;
  /** Offer yourself as approver when nobody else can (a change request). */
  selfWhenAlone?: boolean;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { data, isLoading } = useTaskApprovals(open ? taskId : undefined);
  const [requesting, setRequesting] = useState(false);
  const [reopening, setReopening] = useState(false);

  const current = data?.current ?? null;
  const pending = current?.status === "pending";
  const earlier = (data?.requests ?? []).filter(
    (request) => request.id !== current?.id,
  );
  const showRequestForm =
    Boolean(data?.can.request) && !pending && (requesting || !current);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setRequesting(false);
          setReopening(false);
        }
        onOpenChange(next);
      }}
    >
      <DialogPopup className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("approvals:dialog.title")}</DialogTitle>
          <DialogDescription>
            {t("approvals:dialog.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-5">
          {isLoading || !data ? (
            <div className="space-y-2">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : (
            <>
              {data.locked && (
                <Alert variant="warning">
                  <Lock />
                  <AlertTitle>
                    {t("approvals:lock.title", {
                      column: data.lockedColumnName ?? "",
                    })}
                  </AlertTitle>
                  <AlertDescription>
                    <p>{t("approvals:lock.description")}</p>
                    {data.can.reopen ? (
                      reopening ? (
                        <div className="mt-3 w-full">
                          <ReopenForm
                            taskId={taskId}
                            projectId={projectId}
                            onDone={() => setReopening(false)}
                            onCancel={() => setReopening(false)}
                          />
                        </div>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          className="mt-2"
                          onClick={() => setReopening(true)}
                        >
                          {t("approvals:lock.reopen")}
                        </Button>
                      )
                    ) : (
                      <p className="mt-1">{t("approvals:lock.noPermission")}</p>
                    )}
                  </AlertDescription>
                </Alert>
              )}

              {data.state === "approved" &&
                data.changedSinceApproval.length > 0 && (
                  <Alert variant="warning">
                    <TriangleAlert />
                    <AlertTitle>{t("approvals:badge.changed")}</AlertTitle>
                    <AlertDescription>
                      {t("approvals:changed.description", {
                        parts: changedPartsText(data.changedSinceApproval, t),
                      })}
                    </AlertDescription>
                  </Alert>
                )}

              {current ? (
                <ApprovalRecord
                  taskId={taskId}
                  request={current}
                  userId={user?.id}
                  canDecide={data.can.decide && !data.locked}
                  canCancel={data.can.cancel && !data.locked}
                  fingerprint={data.fingerprint}
                />
              ) : (
                !showRequestForm && (
                  <p className="text-muted-foreground text-sm">
                    {t("approvals:dialog.empty")}
                  </p>
                )
              )}

              {showRequestForm ? (
                <div className="space-y-3 border-t pt-4">
                  <h3 className="font-medium text-sm">
                    {t("approvals:request.title")}
                  </h3>
                  <ApprovalRequestForm
                    taskId={taskId}
                    projectId={projectId}
                    initial={current ? askAgain(current) : undefined}
                    selfWhenAlone={selfWhenAlone}
                    onDone={() => setRequesting(false)}
                  />
                </div>
              ) : (
                data.can.request &&
                !pending &&
                current && (
                  <Button variant="outline" onClick={() => setRequesting(true)}>
                    {t("approvals:request.again")}
                  </Button>
                )
              )}

              {earlier.length > 0 && (
                <details className="group border-t pt-4">
                  <summary className="cursor-pointer font-medium text-sm">
                    {t("approvals:history.title", { count: earlier.length })}
                  </summary>
                  <ul className="mt-3 space-y-2">
                    {earlier.map((request) => (
                      <li key={request.id}>
                        <details className="rounded-md border px-3 py-2">
                          <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
                            <Badge variant={STATUS_VARIANTS[request.status]}>
                              {t(`approvals:status.${request.status}`)}
                            </Badge>
                            <span className="min-w-0 flex-1 truncate">
                              {request.reason}
                            </span>
                            <span className="text-muted-foreground text-xs">
                              {formatDateShort(request.createdAt)}
                            </span>
                          </summary>
                          <div className="mt-3">
                            <ApprovalRecord
                              taskId={taskId}
                              request={request}
                              userId={user?.id}
                              canDecide={false}
                              canCancel={false}
                            />
                          </div>
                        </details>
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              <p className="text-muted-foreground text-xs">
                {t("approvals:dialog.note")}
              </p>
            </>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
