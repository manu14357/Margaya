import { Layers } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { OperationExtras } from "@/fetchers/production/extras";
import { useStartBatch } from "@/hooks/mutations/production/use-extras-mutations";
import { useOperationBatches } from "@/hooks/queries/production/use-extras";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { aboutMember, FinishBatchDialog, warningCodes } from "./batches-tab";
import { useExplainPosting } from "./explain-posting";
import { BIG_BUTTON } from "./floor-ui";

type BatchRef = NonNullable<OperationExtras["batch"]>;

/**
 * The batch an operation runs in, at the operation: start it, then report
 * and finish every order of it at once. Planning and cancelling a batch stay
 * on Production › Batches; a shared device does only these two.
 */
export function OperationBatchCard({
  workspaceId,
  batch,
}: {
  workspaceId: string;
  batch: BatchRef;
}) {
  const { t } = useTranslation();
  const { canReportWorkOrders } = useWorkspacePermission();
  const open = batch.status === "planned" || batch.status === "running";
  const mayReport = canReportWorkOrders() && open;
  // The batch's orders, for finishing: running batches come first.
  const batches = useOperationBatches(workspaceId, undefined, mayReport);
  const full = batches.data?.batches.find((row) => row.id === batch.id) ?? null;
  const start = useStartBatch(workspaceId);
  const explain = useExplainPosting(aboutMember(full));
  // What the floor warned about; pressing again goes ahead.
  const [warnings, setWarnings] = useState<string[]>([]);
  const [finishing, setFinishing] = useState(false);
  const status = t(
    batch.status === "running"
      ? "production:batches.status.running"
      : batch.status === "done"
        ? "production:batches.status.done"
        : batch.status === "cancelled"
          ? "production:batches.status.cancelled"
          : "production:batches.status.planned",
  );

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="flex min-w-0 flex-col gap-0.5">
          <span className="flex items-start gap-2 font-medium text-base">
            <Layers
              aria-hidden
              className="mt-0.5 size-5 shrink-0 text-muted-foreground"
            />
            <span className="min-w-0 break-words">
              {t("production:extras.inBatch", { number: batch.number })}
            </span>
          </span>
          {full && (
            <span className="ps-7 text-muted-foreground text-sm">
              {t("production:batches.orders", { count: full.members.length })}
              {" · "}
              {full.members.map((member) => member.workOrderNumber).join(", ")}
            </span>
          )}
        </p>
        <Badge
          variant={batch.status === "running" ? "info" : "secondary"}
          className="shrink-0 text-sm sm:text-sm"
        >
          {status}
        </Badge>
      </div>
      {mayReport && batch.status === "planned" && (
        <Button
          className={BIG_BUTTON}
          loading={start.isPending}
          onClick={() =>
            start.mutate(
              { batchId: batch.id, acknowledgedWarnings: warnings },
              {
                onSuccess: () =>
                  toast.success(
                    t("production:batches.started", { number: batch.number }),
                  ),
                onError: (caught) => {
                  const codes = warningCodes(caught);
                  setWarnings((all) => [...new Set([...all, ...codes])]);
                  toast.error(explain(caught));
                },
              },
            )
          }
        >
          {warnings.length > 0
            ? t("production:batches.startAnyway")
            : t("production:batches.startBatch")}
        </Button>
      )}
      {mayReport && batch.status === "running" && (
        <Button
          className={BIG_BUTTON}
          disabled={!full}
          loading={batches.isPending}
          onClick={() => setFinishing(true)}
        >
          {t("production:batches.finishBatch")}
        </Button>
      )}
      <FinishBatchDialog
        workspaceId={workspaceId}
        batch={finishing ? full : null}
        onClose={() => setFinishing(false)}
      />
    </section>
  );
}
