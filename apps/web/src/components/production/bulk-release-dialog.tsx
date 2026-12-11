import { AlertTriangle, Ban } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { Checkbox } from "@/components/ui/checkbox";
import type { BulkReleaseResult } from "@/fetchers/production/work-orders";
import { useWorkOrderListMutations } from "@/hooks/mutations/production/use-work-order-mutations";
import { useWorkOrderOptions } from "@/hooks/queries/production/use-work-orders";
import { type PostingProblem, warningCodes } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { itemLabel, useDay, useOrderError, useOrderProblem } from "./order-ui";

type Result = BulkReleaseResult["results"][number];
const MAX = 100;

/**
 * Releases several drafts at once. Each order is checked on its own: the
 * ones without a question go; the rest say why and can be released anyway
 * when nothing blocks them.
 */
export function BulkReleaseDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const format = useFormatQuantity();
  const explain = useOrderError();
  const describe = useOrderProblem();
  const { release } = useWorkOrderListMutations(workspaceId);
  const drafts = useWorkOrderOptions(
    workspaceId,
    { status: "draft", sort: "due" },
    { limit: MAX, enabled: open },
  );
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [held, setHeld] = useState<ReadonlyMap<string, Result>>(new Map());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setChosen(new Set());
    setHeld(new Map());
    setError(null);
  }, [open]);

  const orders = drafts.data?.orders ?? [];
  const picked = orders.filter((order) => chosen.has(order.id));
  // The warnings on screen are what "release anyway" says yes to.
  const shown = picked.flatMap((order) => held.get(order.id)?.problems ?? []);
  const blocks = (problems: readonly PostingProblem[]) =>
    problems.some((problem) => problem.severity === "block");
  const asking = picked.length > 0 && shown.length > 0 && !blocks(shown);

  const toggle = (id: string) =>
    setChosen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const submit = () => {
    setError(null);
    release.mutate(
      {
        orderIds: picked.map((order) => order.id),
        acknowledgedWarnings: asking ? warningCodes(shown) : undefined,
      },
      {
        onSuccess: (results) => {
          const released = results.filter((one) => one.released);
          const left = results.filter((one) => !one.released);
          if (released.length > 0) {
            toast.success(
              t("production:orders.bulk.released", { count: released.length }),
            );
          }
          if (left.length === 0) {
            onOpenChange(false);
            return;
          }
          setHeld(new Map(left.map((one) => [one.orderId, one])));
          setChosen(
            new Set(
              left
                .filter((one) => !one.error && !blocks(one.problems))
                .map((one) => one.orderId),
            ),
          );
        },
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("production:orders.bulk.title")}
      description={t("production:orders.bulk.description")}
      submitLabel={
        asking
          ? t("production:orders.bulk.anyway", { count: picked.length })
          : picked.length === 0
            ? t("production:orders.actions.release")
            : t("production:orders.bulk.submit", { count: picked.length })
      }
      submitDisabled={picked.length === 0}
      pending={release.isPending}
      error={
        error ?? (drafts.isError ? t("production:orders.picker.error") : null)
      }
      onSubmit={submit}
    >
      {drafts.isPending ? (
        <p role="status" className="text-muted-foreground text-sm">
          {t("production:orders.picker.loading")}
        </p>
      ) : orders.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("production:orders.bulk.empty")}
        </p>
      ) : (
        <>
          <label
            htmlFor="release-all"
            className="flex min-h-8 items-center gap-2.5 px-3 text-sm pointer-coarse:min-h-11"
          >
            <Checkbox
              id="release-all"
              checked={picked.length === orders.length}
              indeterminate={picked.length > 0 && picked.length < orders.length}
              onCheckedChange={(checked) =>
                setChosen(
                  new Set(checked ? orders.map((order) => order.id) : []),
                )
              }
            />
            {t("production:orders.bulk.all", { count: orders.length })}
          </label>
          <ul className="divide-y overflow-hidden rounded-lg border bg-card">
            {orders.map((order) => {
              const result = held.get(order.id);
              return (
                <li key={order.id}>
                  <label
                    htmlFor={`release-${order.id}`}
                    className="flex min-h-11 items-start gap-2.5 px-3 py-2 text-sm hover:bg-accent/40"
                  >
                    <Checkbox
                      id={`release-${order.id}`}
                      className="mt-0.5"
                      checked={chosen.has(order.id)}
                      onCheckedChange={() => toggle(order.id)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        <span className="font-mono text-muted-foreground text-xs">
                          {order.number}
                        </span>
                        <span className="min-w-0 break-words">
                          {itemLabel(order.item)} {order.item.name}
                        </span>
                      </span>
                      <span className="block text-muted-foreground text-xs">
                        {format(order.quantity, order.item.unit)}
                        {order.dueDate &&
                          ` · ${t("production:orders.due", { date: day(order.dueDate) })}`}
                      </span>
                      {result?.error && (
                        <span className="block text-destructive-foreground text-xs">
                          {result.error}
                        </span>
                      )}
                      {result?.problems.map((problem, index) => {
                        const Icon =
                          problem.severity === "block" ? Ban : AlertTriangle;
                        return (
                          <span
                            key={`${problem.code}-${problem.target?.id ?? index}`}
                            className="mt-1 flex items-start gap-1.5 text-xs"
                          >
                            <Icon
                              aria-hidden
                              className={
                                problem.severity === "block"
                                  ? "mt-0.5 size-3.5 shrink-0 text-destructive"
                                  : "mt-0.5 size-3.5 shrink-0 text-warning"
                              }
                            />
                            <span className="min-w-0 break-words">
                              {describe(problem)}
                            </span>
                          </span>
                        );
                      })}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </FormDialog>
  );
}
