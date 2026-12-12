import { BadgeDollarSign, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useRoleLabel } from "@/components/team/invite-role-select";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { CostRate } from "@/fetchers/costing/costing";
import { useDeleteCostRate } from "@/hooks/mutations/costing/use-costing-mutations";
import {
  useCostingSettings,
  useCostRates,
} from "@/hooks/queries/costing/use-costing";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import {
  CostingEmpty,
  CostingLoadError,
  CostingRowsSkeleton,
} from "./costing-states";
import { ExchangeRatesSection } from "./exchange-rates-section";
import { RateFormDialog } from "./rate-form-dialog";
import { useRateLabels } from "./rate-labels";
import { useCostDate } from "./use-cost-date";
import { useMoney } from "./use-money";

/**
 * Hourly rates with their dates. Time is priced at the rate in force on
 * the day it was worked: a person's rate, else their role's, else the
 * workspace default.
 */
export function CostingRatesTab({
  workspaceId,
  adding,
  onAddingChange,
}: {
  workspaceId: string;
  /** A new rate's dialog, opened from the top bar. */
  adding: boolean;
  onAddingChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { day } = useCostDate();
  const labels = useRateLabels();
  const roleLabel = useRoleLabel();
  const { canManageCostRates, canReadCosts } = useWorkspacePermission();
  const canManage = canManageCostRates();
  const settings = useCostingSettings(workspaceId);
  const currency = settings.data?.currency ?? "USD";
  const { money } = useMoney(currency);
  const rates = useCostRates(workspaceId);
  const remove = useDeleteCostRate(workspaceId);
  const [editing, setEditing] = useState<CostRate | null>(null);
  const [deleting, setDeleting] = useState<CostRate | null>(null);
  const subject = (rate: CostRate) =>
    rate.subjectType === "default"
      ? labels.subject.default
      : t("costing:rates.subject", {
          type: labels.subject[rate.subjectType],
          name:
            rate.subjectName ??
            (rate.subjectType === "role" && rate.subjectId
              ? roleLabel(rate.subjectId)
              : (rate.subjectId ?? "")),
        });

  const confirmDelete = () => {
    if (!deleting) return;
    remove.mutate(deleting.id, {
      onSuccess: () => {
        setDeleting(null);
        toast.success(t("costing:rates.deleted"));
      },
      onError: (failure) =>
        toast.error(
          failure instanceof HttpError && failure.message
            ? failure.message
            : t("costing:rates.deleteError"),
        ),
    });
  };

  let content: React.ReactNode;
  if (rates.isPending) {
    content = <CostingRowsSkeleton />;
  } else if (rates.isError) {
    content = <CostingLoadError onRetry={() => rates.refetch()} />;
  } else if (rates.data.length === 0) {
    content = (
      <CostingEmpty
        icon={<BadgeDollarSign aria-hidden />}
        title={t("costing:rates.emptyTitle")}
        description={t("costing:rates.emptyDescription")}
        action={
          canManage ? (
            <Button size="sm" onClick={() => onAddingChange(true)}>
              <Plus aria-hidden />
              {t("costing:rates.add")}
            </Button>
          ) : undefined
        }
      />
    );
  } else {
    content = (
      <ul aria-label={t("costing:rates.listLabel")}>
        {rates.data.map((rate) => (
          <li
            key={rate.id}
            className="flex items-center gap-3 border-border/50 border-b px-3 py-2.5 sm:px-4"
          >
            <div className="min-w-0 flex-1 space-y-1">
              <p className="line-clamp-2 break-words font-medium text-sm">
                {subject(rate)}
              </p>
              <p className="line-clamp-2 text-muted-foreground text-xs sm:line-clamp-1">
                <Badge
                  variant="outline"
                  size="sm"
                  className="me-1.5 align-middle"
                >
                  {labels.kind[rate.kind]}
                </Badge>
                {[
                  rate.validTo
                    ? t("costing:rates.range", {
                        from: day(rate.validFrom),
                        to: day(rate.validTo),
                      })
                    : t("costing:rates.from", { from: day(rate.validFrom) }),
                  rate.used ? t("costing:rates.used") : null,
                  rate.note,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <span className="shrink-0 text-right font-medium text-sm tabular-nums">
              {t("costing:rates.perHour", { amount: money(rate.rateMinor) })}
            </span>
            {canManage && (
              <div className="flex w-14 shrink-0 justify-end gap-0.5">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t("costing:rates.edit", { name: subject(rate) })}
                  title={t("costing:rates.edit", { name: subject(rate) })}
                  onClick={() => setEditing(rate)}
                >
                  <Pencil aria-hidden />
                </Button>
                {!rate.used && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t("costing:rates.delete", {
                      name: subject(rate),
                    })}
                    title={t("costing:rates.delete", { name: subject(rate) })}
                    onClick={() => setDeleting(rate)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div>
      <p className="border-border/60 border-b px-3 py-2 text-muted-foreground text-xs sm:px-4">
        {t("costing:rates.precedence")}
      </p>
      {content}
      {canReadCosts() && <ExchangeRatesSection workspaceId={workspaceId} />}
      <RateFormDialog
        workspaceId={workspaceId}
        currency={currency}
        rate={editing}
        open={adding || editing !== null}
        onOpenChange={(open) => {
          if (open) return;
          setEditing(null);
          onAddingChange(false);
        }}
      />
      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && !remove.isPending && setDeleting(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("costing:rates.deleteTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("costing:rates.deleteDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={remove.isPending}
              onClick={() => setDeleting(null)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              loading={remove.isPending}
              onClick={confirmDelete}
            >
              {t("common:actions.delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
