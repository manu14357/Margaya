import { Ban, ShieldCheck, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { LoadError } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import type { SalesOrder } from "@/fetchers/sales/orders";
import type { SalesOrderMutations } from "@/hooks/mutations/sales/use-sales-order-mutations";
import { useSalesOrderCheck } from "@/hooks/queries/sales/use-sales-orders";
import { readPreflight, warningCodes } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { useSalesOrderError, useSalesOrderProblem } from "./order-ui";

/**
 * What confirming will do, before it happens: what stops it, what to check
 * first, and whether somebody has to approve it.
 */
export function SalesOrderConfirmDialog({
  workspaceId,
  order,
  confirm,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  order: SalesOrder;
  confirm: SalesOrderMutations["confirm"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const describe = useSalesOrderProblem();
  const explain = useSalesOrderError();
  const check = useSalesOrderCheck(workspaceId, order.id, open);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const problems = check.data?.problems ?? [];
  const blocks = problems.filter((problem) => problem.severity === "block");
  const warnings = problems.filter((problem) => problem.severity === "warn");
  const approval = check.data?.approval ?? null;
  // An open order is confirmed again when its new lines need approval.
  const again = order.status !== "draft";

  const submit = () => {
    setError(null);
    confirm.mutate(warningCodes(warnings), {
      onSuccess: ({ outcome }) => {
        toast.success(
          outcome === "in_approval"
            ? t("sales:orders.toast.sentForApproval")
            : t("sales:orders.toast.confirmed", { number: order.number }),
        );
        onOpenChange(false);
      },
      onError: (caught) => {
        // Something changed since the check: show what it says now.
        if (readPreflight(caught)) void check.refetch();
        else setError(explain(caught));
      },
    });
  };

  const list = (items: typeof problems) => (
    <ul className="space-y-1">
      {items.map((problem) => (
        <li key={`${problem.code}-${problem.target?.id ?? ""}`}>
          {describe(problem)}
        </li>
      ))}
    </ul>
  );

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("sales:orders.confirm.title", { number: order.number })}
      description={
        again
          ? t("sales:orders.confirm.descriptionAgain")
          : t("sales:orders.confirm.description")
      }
      submitLabel={
        approval
          ? t("sales:orders.confirm.ask")
          : t("sales:orders.confirm.submit")
      }
      submitDisabled={!check.data || check.isFetching || blocks.length > 0}
      pending={confirm.isPending}
      error={error}
      onSubmit={submit}
    >
      {check.isError ? (
        <LoadError onRetry={() => void check.refetch()} />
      ) : !check.data ? (
        <div className="space-y-2" aria-busy="true">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : (
        <>
          {blocks.length > 0 && (
            <Alert variant="error">
              <Ban aria-hidden />
              <AlertTitle>{t("sales:orders.confirm.blocked")}</AlertTitle>
              <AlertDescription>{list(blocks)}</AlertDescription>
            </Alert>
          )}
          {warnings.length > 0 && (
            <Alert variant="warning">
              <TriangleAlert aria-hidden />
              <AlertTitle>{t("sales:orders.confirm.checks")}</AlertTitle>
              <AlertDescription>{list(warnings)}</AlertDescription>
            </Alert>
          )}
          {approval && (
            <Alert variant="info">
              <ShieldCheck aria-hidden />
              <AlertTitle>{t("sales:orders.confirm.needs")}</AlertTitle>
              <AlertDescription>
                {t("sales:orders.confirm.needsWhy", {
                  policy: approval.policyName,
                })}
              </AlertDescription>
            </Alert>
          )}
          {problems.length === 0 && !approval && (
            <p className="text-muted-foreground text-sm">
              {t("sales:orders.confirm.ready")}
            </p>
          )}
        </>
      )}
    </FormDialog>
  );
}
