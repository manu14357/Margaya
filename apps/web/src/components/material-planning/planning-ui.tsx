import { useNavigate } from "@tanstack/react-router";
import { Play } from "lucide-react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
import { errorText } from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import type { ApplyResult } from "@/fetchers/planning/planning";
import { usePlanningMutations } from "@/hooks/mutations/planning/use-planning-mutations";
import { usePlanningRuns } from "@/hooks/queries/planning/use-planning";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";

/** "5 minutes ago" in the reader's language. */
export function useAgo() {
  const { i18n } = useTranslation();
  const format = new Intl.RelativeTimeFormat(i18n.language, {
    numeric: "auto",
  });
  return (at: string | Date | null | undefined) => {
    if (!at) return "";
    const seconds = Math.round((new Date(at).getTime() - Date.now()) / 1000);
    const steps: [Intl.RelativeTimeFormatUnit, number][] = [
      ["day", 86_400],
      ["hour", 3_600],
      ["minute", 60],
    ];
    for (const [unit, size] of steps) {
      if (Math.abs(seconds) >= size)
        return format.format(Math.round(seconds / size), unit);
    }
    return format.format(0, "minute");
  };
}

/** "Run planning" in the top bar, for people who may start a run. */
export function RunPlanningAction({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const mayRun = useWorkspacePermission().canRunPlanning();
  const runs = usePlanningRuns(workspaceId);
  const { run } = usePlanningMutations(workspaceId);
  if (!mayRun) return null;
  const busy = run.isPending || Boolean(runs.data?.running);
  return (
    <PageActions>
      <Button
        size="sm"
        disabled={busy}
        data-tip="page.primary"
        onClick={() =>
          run.mutate(undefined, {
            onSuccess: (result) =>
              result.status === "done"
                ? toast.success(
                    t("planning:runs.done", {
                      orders: result.plannedOrders,
                      actions: result.actions,
                    }),
                  )
                : toast.error(result.error ?? t("planning:runs.failed")),
            onError: (error) =>
              toast.error(errorText(error, t("planning:runs.failed"))),
          })
        }
      >
        <Play aria-hidden />
        {busy ? t("planning:runs.running") : t("planning:runs.run")}
      </Button>
    </PageActions>
  );
}

/** The rows a bulk action left alone, with the server's reason for each. */
export function refusalsOf(
  results: readonly { id: string; outcome: string; message: string | null }[],
): ReadonlyMap<string, string> {
  return new Map(
    results.flatMap(({ id, outcome, message }) =>
      message && outcome !== "applied" && outcome !== "converted"
        ? [[id, message] as const]
        : [],
    ),
  );
}

/** Why this row was left as it is, on the row itself. */
export function RefusalLine({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="text-destructive-foreground text-xs">{message}</p>;
}

/** Why what is typed in a field can't be saved, under the field. */
export function FieldProblem({ children }: { children: string }) {
  return (
    <p role="alert" className="text-destructive-foreground text-xs">
      {children}
    </p>
  );
}

/** When planning last ran, under a tab's toolbar. */
export function LastRunLine({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const ago = useAgo();
  const runs = usePlanningRuns(workspaceId);
  if (!runs.data) return null;
  const last = runs.data.lastRun;
  return (
    <p
      className="border-border/50 border-b px-3 py-1.5 text-muted-foreground text-xs sm:px-4"
      aria-live="polite"
    >
      {runs.data.running
        ? t("planning:runs.runningNow")
        : last
          ? t("planning:runs.lastRun", {
              ago: ago(last.finishedAt ?? last.startedAt),
            })
          : t("planning:runs.never")}
    </p>
  );
}

type MadeOrder = Pick<ApplyResult, "order">;

/**
 * What a toast adds after suggestions became orders: their numbers, and the
 * way to the order when it is one.
 */
export function useMadeOrders(workspaceId: string) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (results: readonly MadeOrder[]) => {
    // Several suggestions can go on one purchase order.
    const orders = [
      ...new Map(
        results.flatMap(({ order }) =>
          order ? [[order.id, order] as const] : [],
        ),
      ).values(),
    ];
    const [first] = orders;
    if (!first) return undefined;
    const open = () =>
      first.type === "work_order"
        ? navigate({
            to: "/dashboard/workspace/$workspaceId/production/orders/$orderId",
            params: { workspaceId, orderId: first.id },
          })
        : navigate({
            to: "/dashboard/workspace/$workspaceId/purchasing/orders/$orderId",
            params: { workspaceId, orderId: first.id },
          });
    return {
      description: orders
        .slice(0, 5)
        .map(({ number }) => number)
        .join(", "),
      ...(orders.length === 1 && {
        action: {
          label: t("planning:worklist.openOrder"),
          onClick: () => void open(),
        },
      }),
    };
  };
}
