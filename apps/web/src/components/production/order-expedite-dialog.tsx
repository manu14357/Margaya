import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { usePlanZone } from "@/components/scheduling/schedule-ui";
import { useScheduleFormat } from "@/components/scheduling/schedule-words";
import { WhatIfResult } from "@/components/scheduling/what-if";
import { Skeleton } from "@/components/ui/skeleton";
import type { WorkOrder } from "@/fetchers/production/work-orders";
import { useWorkOrderMutations } from "@/hooks/mutations/production/use-work-order-mutations";
import { usePlanMutations } from "@/hooks/mutations/scheduling/use-schedule-mutations";
import { toast } from "@/lib/toast";
import { useOrderError } from "./order-ui";

/**
 * Expedite: first the schedule's answer for this order going first, then,
 * only when confirmed, the order becomes urgent.
 */
export function OrderExpediteDialog({
  workspaceId,
  order,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  order: Pick<WorkOrder, "id" | "number" | "project">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const explain = useOrderError();
  const [zone] = usePlanZone();
  const format = useScheduleFormat(zone);
  const { whatIf } = usePlanMutations(workspaceId);
  const { update } = useWorkOrderMutations({
    workspaceId,
    orderId: order.id,
  });
  const [error, setError] = useState<string | null>(null);
  const ask = whatIf.mutate;
  const forget = whatIf.reset;

  // Asked each time it opens: the plan changes all day.
  useEffect(() => {
    if (open) {
      setError(null);
      ask(order.id);
    } else {
      forget();
    }
  }, [open, order.id, ask, forget]);

  const submit = () => {
    setError(null);
    update.mutate(
      { priority: "urgent" },
      {
        onSuccess: () => {
          toast.success(
            t("production:orders.expedite.done", { number: order.number }),
          );
          onOpenChange(false);
        },
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  const result = whatIf.data;
  return (
    <FormDialog
      className="sm:max-w-lg"
      open={open}
      onOpenChange={onOpenChange}
      title={t("production:orders.expedite.title", { number: order.number })}
      description={t("production:orders.expedite.description")}
      submitLabel={t("production:orders.expedite.submit")}
      submitDisabled={!result || whatIf.isPending}
      pending={update.isPending}
      error={error}
      onSubmit={submit}
    >
      <div aria-live="polite" className="text-sm">
        {whatIf.isPending && (
          <div className="flex flex-col gap-2">
            <span className="sr-only">
              {t("production:orders.expedite.asking")}
            </span>
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        )}
        {whatIf.isError && (
          <p className="text-destructive-foreground">
            {errorText(whatIf.error, t("scheduling:why.whatIfFailed"))}
          </p>
        )}
        {result && !whatIf.isPending && (
          <WhatIfResult
            workspaceId={workspaceId}
            order={{
              id: order.id,
              number: order.number,
              projectId: order.project.id,
            }}
            result={result}
            format={format}
          />
        )}
      </div>
    </FormDialog>
  );
}
