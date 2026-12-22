import { ListOrdered, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  SettingsEmptyState,
  SettingsGroup,
  SettingsGroupMessage,
  SettingsSection,
} from "@/components/settings-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { PrintJob } from "@/fetchers/printing/printing";
import { useRetryPrintJob } from "@/hooks/mutations/printing/use-printing-mutations";
import { usePrintJobs } from "@/hooks/queries/printing/use-printing";
import { authClient } from "@/lib/auth-client";
import { formatDateTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import { JOB_STATUS_KEYS, KIND_KEYS, printErrorKey } from "./printing-labels";

const STATUS_VARIANT = {
  queued: "outline",
  sending: "info",
  printed: "success",
  failed: "error",
} as const;

/**
 * Labels sent to printers in the last 30 days; failed ones can be resent.
 * The API lists only your own jobs unless you manage printing.
 */
export function PrintQueueTab({
  workspaceId,
  canManage,
}: {
  workspaceId: string;
  canManage: boolean;
}) {
  const { t, i18n } = useTranslation();
  const jobs = usePrintJobs(workspaceId);
  const retry = useRetryPrintJob(workspaceId);
  const { data: session } = authClient.useSession();
  const userId = session?.user?.id;

  const resend = (job: PrintJob) =>
    retry.mutate(job.id, {
      onSuccess: (next) =>
        next.status === "printed"
          ? toast.success(t("printing:queue.resent"))
          : toast.error(t(printErrorKey(next.error))),
      onError: () => toast.error(t("printing:queue.retryFailed")),
    });

  const list = jobs.data?.jobs ?? [];
  return (
    <SettingsSection
      title={t("printing:queue.title")}
      description={t(
        canManage
          ? "printing:queue.description"
          : "printing:queue.ownDescription",
      )}
    >
      {jobs.isPending ? (
        <SettingsGroup>
          <SettingsGroupMessage>{t("printing:loading")}</SettingsGroupMessage>
        </SettingsGroup>
      ) : jobs.isError ? (
        <SettingsGroup>
          <SettingsGroupMessage tone="error">
            {t("printing:loadFailed")}
          </SettingsGroupMessage>
        </SettingsGroup>
      ) : list.length === 0 ? (
        <SettingsEmptyState
          icon={<ListOrdered />}
          title={t("printing:queue.empty")}
          description={t(
            canManage
              ? "printing:queue.emptyHint"
              : "printing:queue.ownEmptyHint",
          )}
        />
      ) : (
        <SettingsGroup>
          {list.map((job) => (
            <div
              key={job.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm"
              data-testid="print-job"
            >
              <div className="min-w-0 flex-1 basis-48">
                <p className="truncate font-medium">
                  {job.recordLabel ?? t(KIND_KEYS[job.labelKind])}
                </p>
                <p className="text-muted-foreground text-xs">
                  {[
                    t(KIND_KEYS[job.labelKind]),
                    ...(job.automatic ? [t("printing:queue.automatic")] : []),
                    job.printerName,
                    t("printing:queue.copies", { count: job.copies }),
                    formatDateTime(job.createdAt, i18n.language),
                  ].join(" · ")}
                </p>
                {job.status === "failed" && (
                  <p className="text-destructive text-xs">
                    {t(printErrorKey(job.error))}
                  </p>
                )}
              </div>
              <Badge variant={STATUS_VARIANT[job.status]}>
                {t(JOB_STATUS_KEYS[job.status])}
              </Badge>
              {job.status === "failed" &&
                (canManage || job.createdBy === userId) && (
                  <Button
                    size="sm"
                    variant="outline"
                    loading={retry.isPending && retry.variables === job.id}
                    onClick={() => resend(job)}
                  >
                    <RotateCcw aria-hidden />
                    {t("printing:queue.retry")}
                  </Button>
                )}
            </div>
          ))}
        </SettingsGroup>
      )}
    </SettingsSection>
  );
}
