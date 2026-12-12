import { useNavigate } from "@tanstack/react-router";
import { BookOpenCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { errorText } from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type {
  AssignedInstruction,
  RunTarget,
} from "@/fetchers/production/instructions";
import {
  useAssignedInstruction,
  useStartRun,
} from "@/hooks/queries/production/use-instructions";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateTime } from "@/lib/format";
import { isCapturingOffline } from "@/lib/offline-tasks/runtime";
import { toast } from "@/lib/toast";

const BIG = "h-14 text-base sm:h-14 sm:text-base";

/** Starts or goes on with an instruction, then opens the player's page. */
export function useOpenInstruction(workspaceId: string, target: RunTarget) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const mutation = useStartRun(workspaceId, target);
  const openRun = (runId: string) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/production/floor/runs/$runId",
      params: { workspaceId, runId },
    });
  return {
    openRun,
    pending: mutation.isPending,
    /** `openId`: the open run, which needs no server to go on with. */
    start: (lotId?: string | null, openId?: string) => {
      if (openId && isCapturingOffline()) return openRun(openId);
      mutation.mutate(lotId, {
        onSuccess: (run) => openRun(run.id),
        onError: (caught) =>
          toast.error(
            errorText(
              caught,
              t("production:instructions.operation.startFailed"),
            ),
          ),
      });
    },
  };
}

/** Where the instruction stands, in one sentence. */
export function useInstructionStateText() {
  const { t, i18n } = useTranslation();
  return ({ open, finished, version, required }: AssignedInstruction) => {
    if (open) {
      return t("production:instructions.operation.inProgress", {
        name: open.startedBy ?? "—",
      });
    }
    if (finished?.finishedAt) {
      return t("production:instructions.operation.doneBy", {
        name: finished.finishedBy ?? "—",
        date: formatDateTime(finished.finishedAt, i18n.language),
      });
    }
    if (!version) return t("production:instructions.operation.notPublished");
    return required
      ? t("production:instructions.operation.required")
      : t("production:instructions.operation.optional");
  };
}

/**
 * The work instruction on an operation's floor screen: what it is, where it
 * stands, and one button that starts it or goes on with it. Nothing when the
 * operation has none.
 */
export function OperationInstruction({
  workspaceId,
  operationId,
  lotId,
}: {
  workspaceId: string;
  operationId: string;
  /** The piece in hand, for orders made one by one. */
  lotId?: string | null;
}) {
  const { t } = useTranslation();
  const target: RunTarget = { type: "operation", id: operationId };
  const { canReadWorkInstructions, canRunWorkInstructions } =
    useWorkspacePermission();
  const { data } = useAssignedInstruction(
    workspaceId,
    target,
    canReadWorkInstructions(),
  );
  const stateText = useInstructionStateText();
  const { start, openRun, pending } = useOpenInstruction(workspaceId, target);
  if (!data?.instruction) return null;
  const { instruction, version, open, finished } = data;
  const canRun = canRunWorkInstructions() && version !== null;
  const last = open ?? finished;
  return (
    <section
      aria-label={t("production:instructions.operation.title")}
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2">
          <BookOpenCheck
            aria-hidden
            className="mt-0.5 size-5 shrink-0 text-muted-foreground"
          />
          <div className="min-w-0">
            <p className="break-words font-medium text-base">
              {instruction.name}
            </p>
            <p className="break-words text-muted-foreground text-sm">
              {stateText(data)}
            </p>
          </div>
        </div>
        {last && (
          <Badge
            variant={open ? "info" : "success"}
            className="shrink-0 text-sm sm:text-sm"
          >
            {open
              ? t("production:instructions.runs.open")
              : t("production:instructions.runs.finished")}
          </Badge>
        )}
      </div>
      <div className="grid gap-3 sm:auto-cols-fr sm:grid-flow-col">
        {last && (finished === last || !canRun) && (
          <Button
            variant="outline"
            className={BIG}
            onClick={() => openRun(last.id)}
          >
            {t("production:instructions.operation.view")}
          </Button>
        )}
        {canRun && (
          <Button
            variant={finished && !open ? "outline" : "default"}
            className={BIG}
            loading={pending}
            onClick={() => start(lotId, open?.id)}
          >
            {open
              ? t("production:instructions.operation.resume")
              : finished
                ? t("production:instructions.operation.again")
                : t("production:instructions.operation.open")}
          </Button>
        )}
      </div>
    </section>
  );
}
