import { Coins, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useTaskCosts } from "@/hooks/queries/costing/use-costing";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import type { TaskPropertySlotProps } from "@/lib/task-property-slots";
import { ExpenseFormDialog } from "./expense-form-dialog";
import { useMoney } from "./use-money";

/**
 * The task sidebar's "Cost" row, while Costing is on: what the task and its
 * subtasks cost, for people with cost:read. Without it nothing about money
 * shows; people who may submit expenses still get "Add expense".
 */
export default function TaskCostCard(props: TaskPropertySlotProps["sidebar"]) {
  const { workspaceId } = props;
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const { canReadCosts, canCreateExpenses, isCheckingPermissions } =
    useWorkspacePermission();
  if (!isEnabled("costing") || isCheckingPermissions) return null;
  if (canReadCosts()) return <TaskCosts {...props} />;
  if (canCreateExpenses()) return <AddExpenseOnly {...props} />;
  return null;
}

function TaskCosts({
  task,
  layout,
  projectId,
  workspaceId,
}: TaskPropertySlotProps["sidebar"]) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const { canCreateExpenses } = useWorkspacePermission();
  const costs = useTaskCosts(workspaceId, task.id);
  const { money, hours } = useMoney(costs.data?.currency);
  const total = costs.data ? money(costs.data.totalMinor) : null;
  const kindLabel = {
    labour: t("costing:kinds.labour"),
    expense: t("costing:kinds.expense"),
    material: t("costing:kinds.material"),
  } as const;

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            title={t("costing:task.label")}
            aria-label={
              total
                ? t("costing:task.aria", { total })
                : t("costing:task.label")
            }
            className={cn(
              "h-7 justify-start gap-1.5 px-1.5",
              layout === "stack" && "w-full",
            )}
          >
            <Coins className="size-3.5 text-muted-foreground" aria-hidden />
            <span
              className={cn(
                "truncate font-semibold text-xs tabular-nums",
                (!costs.data || costs.data.totalMinor === 0) &&
                  "text-muted-foreground",
              )}
            >
              {costs.isPending
                ? t("costing:states.loadingShort")
                : costs.isError
                  ? t("costing:task.unavailable")
                  : total}
            </span>
          </Button>
        </PopoverTrigger>
        <PopoverContent
          className="w-72 max-w-[calc(100vw-1.5rem)] p-3"
          align="start"
        >
          {costs.isError ? (
            <p role="alert" className="text-destructive text-xs">
              {t("costing:states.loadError")}
            </p>
          ) : costs.data ? (
            <div className="grid gap-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium">{t("costing:task.label")}</span>
                <span className="font-semibold tabular-nums">{total}</span>
              </div>
              {/* Only when the subtasks actually add to the total. */}
              {costs.data.subtaskCount > 0 &&
                costs.data.ownMinor !== costs.data.totalMinor && (
                  <p className="text-muted-foreground">
                    {t("costing:task.ownAndSubtasks", {
                      own: money(costs.data.ownMinor),
                      count: costs.data.subtaskCount,
                    })}
                  </p>
                )}
              <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 border-border border-t pt-2">
                {costs.data.byKind.map((row) => (
                  <div key={row.kind} className="contents">
                    <dt className="text-muted-foreground">
                      {kindLabel[row.kind]}
                    </dt>
                    <dd className="text-right tabular-nums">
                      {money(row.amountMinor)}
                    </dd>
                  </div>
                ))}
                {costs.data.productionMinor > 0 && (
                  <div className="contents">
                    <dt className="text-muted-foreground">
                      {t("costing:task.production")}
                    </dt>
                    <dd className="text-right tabular-nums">
                      {money(costs.data.productionMinor)}
                    </dd>
                  </div>
                )}
                <dt className="text-muted-foreground">
                  {t("costing:task.hours")}
                </dt>
                <dd className="text-right tabular-nums">
                  {t("costing:ledger.hours", {
                    hours: hours(costs.data.seconds),
                  })}
                </dd>
                <dt className="text-muted-foreground">
                  {t("costing:billable.value")}
                </dt>
                <dd className="text-right tabular-nums">
                  {money(costs.data.billableMinor)}
                </dd>
              </dl>
              {canCreateExpenses() && (
                <Button
                  size="xs"
                  variant="outline"
                  className="justify-self-start"
                  onClick={() => {
                    setOpen(false);
                    setAdding(true);
                  }}
                >
                  <Plus aria-hidden />
                  {t("costing:expenses.add")}
                </Button>
              )}
            </div>
          ) : null}
        </PopoverContent>
      </Popover>
      <ExpenseFormDialog
        workspaceId={workspaceId}
        projectId={projectId}
        taskId={task.id}
        open={adding}
        onOpenChange={setAdding}
      />
    </>
  );
}

function AddExpenseOnly({
  task,
  layout,
  projectId,
  workspaceId,
}: TaskPropertySlotProps["sidebar"]) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className={cn(
          "h-7 justify-start gap-1.5 px-1.5 text-muted-foreground",
          layout === "stack" && "w-full",
        )}
        onClick={() => setAdding(true)}
      >
        <Coins className="size-3.5" aria-hidden />
        <span className="truncate text-xs">{t("costing:expenses.add")}</span>
      </Button>
      <ExpenseFormDialog
        workspaceId={workspaceId}
        projectId={projectId}
        taskId={task.id}
        open={adding}
        onOpenChange={setAdding}
      />
    </>
  );
}
