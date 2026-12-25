import { Link } from "@tanstack/react-router";
import { ListChecks } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AiWords } from "@/components/ai-commercial/ai-words";
import {
  EmptyState,
  errorText,
  ListRows,
  ListToolbar,
  LoadError,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { SiteFilter, useSearchText } from "@/components/scheduling/schedule-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { ApplyResult, PlanningAction } from "@/fetchers/planning/planning";
import { usePlanningMutations } from "@/hooks/mutations/planning/use-planning-mutations";
import { usePlanningActions } from "@/hooks/queries/planning/use-planning";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import {
  LastRunLine,
  RefusalLine,
  RunPlanningAction,
  refusalsOf,
  useMadeOrders,
} from "./planning-ui";
import {
  ACTION_KINDS,
  type ActionKind,
  useDay,
  usePlanningWords,
  useQuantity,
} from "./planning-words";

const STATUSES = ["open", "dismissed", "applied"] as const;
type Status = (typeof STATUSES)[number];

const KIND_VARIANT: Record<
  ActionKind,
  "info" | "success" | "warning" | "secondary" | "error"
> = {
  order: "info",
  make: "success",
  expedite: "warning",
  defer: "secondary",
  cancel: "error",
};

/** One toast for a bulk apply: how many went through, and the first refusal. */
export function applySummary(results: readonly ApplyResult[]) {
  const applied = results.filter((one) => one.outcome === "applied").length;
  const refused = results.filter((one) => one.outcome !== "applied");
  return {
    applied,
    refused: refused.length,
    firstMessage: refused[0]?.message ?? null,
  };
}

/** The planner's worklist: what to order, make, move or cancel, and why. */
export function WorklistTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const [q, setQ] = useSearchText(search.q, (value) =>
    onSearchChange({ q: value }),
  );
  const status: Status =
    STATUSES.find((one) => one === search.status) ?? "open";
  const kind = ACTION_KINDS.find((one) => one === search.kind);
  const list = usePlanningActions(workspaceId, {
    status,
    kind,
    siteId: search.siteId,
    q: search.q,
  });
  const { apply, decide } = usePlanningMutations(workspaceId);
  const mayApply = useWorkspacePermission().canApplyPlanning();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [refusals, setRefusals] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );
  const { kinds } = usePlanningWords();

  const rows = list.data?.actions ?? [];
  const chosen = rows
    .filter((row) => selected.has(row.id))
    .map((row) => row.id);
  const clear = () => setSelected(new Set());

  const madeOrders = useMadeOrders(workspaceId);
  const runApply = (ids: string[]) =>
    apply.mutate(ids, {
      onSuccess: (results) => {
        const { applied, refused, firstMessage } = applySummary(results);
        setRefusals(refusalsOf(results));
        if (applied > 0)
          toast.success(
            t("planning:worklist.applied", { count: applied }),
            madeOrders(results),
          );
        if (refused > 0) {
          toast.error(
            firstMessage
              ? t("planning:worklist.refusedWhy", {
                  count: refused,
                  message: firstMessage,
                })
              : t("planning:worklist.refused", { count: refused }),
          );
        }
        clear();
      },
      onError: (error) =>
        toast.error(errorText(error, t("planning:worklist.applyFailed"))),
    });
  const runDecide = (ids: string[], decision: "dismissed" | "reopened") =>
    decide.mutate(
      { ids, decision },
      {
        onSuccess: ({ changed, left, error }) => {
          toast.success(
            decision === "dismissed"
              ? t("planning:worklist.dismissed", { count: changed })
              : t("planning:worklist.reopened", { count: changed }),
          );
          if (left > 0) {
            toast.error(
              t("planning:worklist.refusedWhy", {
                count: left,
                message: errorText(error, t("planning:worklist.applyFailed")),
              }),
            );
          }
          clear();
        },
        onError: (error) =>
          toast.error(errorText(error, t("planning:worklist.applyFailed"))),
      },
    );
  const busy = apply.isPending || decide.isPending;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <RunPlanningAction workspaceId={workspaceId} />
      <ListToolbar
        trailing={
          mayApply && chosen.length > 0 ? (
            <>
              {status === "open" && (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => runApply(chosen)}
                >
                  {t("planning:worklist.applySelected", {
                    count: chosen.length,
                  })}
                </Button>
              )}
              {status === "open" && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => runDecide(chosen, "dismissed")}
                >
                  {t("planning:worklist.dismissSelected", {
                    count: chosen.length,
                  })}
                </Button>
              )}
              {status === "dismissed" && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => runDecide(chosen, "reopened")}
                >
                  {t("planning:worklist.reopenSelected", {
                    count: chosen.length,
                  })}
                </Button>
              )}
            </>
          ) : undefined
        }
      >
        <ToolbarSearch
          value={q}
          onChange={setQ}
          label={t("planning:worklist.search")}
        />
        <OptionSelect
          size="sm"
          label={t("planning:worklist.status")}
          value={status}
          onChange={(next) => {
            clear();
            onSearchChange({ status: next === "open" ? "" : (next ?? "") });
          }}
          options={[
            {
              value: "open",
              label: t("planning:worklist.statusOpen", {
                count: list.data?.counts.open ?? 0,
              }),
            },
            {
              value: "dismissed",
              label: t("planning:worklist.statusDismissed", {
                count: list.data?.counts.dismissed ?? 0,
              }),
            },
            { value: "applied", label: t("planning:worklist.statusApplied") },
          ]}
        />
        <OptionSelect
          size="sm"
          label={t("planning:worklist.kind")}
          noneLabel={t("planning:worklist.anyKind")}
          value={kind ?? null}
          onChange={(next) => onSearchChange({ kind: next ?? "" })}
          options={ACTION_KINDS.map((value) => ({
            value,
            label: kinds[value],
          }))}
        />
        <SiteFilter
          workspaceId={workspaceId}
          value={search.siteId}
          onChange={(siteId) => onSearchChange({ siteId })}
        />
      </ListToolbar>
      <LastRunLine workspaceId={workspaceId} />
      {list.isPending ? (
        <RowsSkeleton />
      ) : list.isError ? (
        <LoadError onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<ListChecks aria-hidden />}
          title={
            status === "open"
              ? t("planning:worklist.emptyTitle")
              : t("planning:worklist.emptyOther")
          }
          description={t("planning:worklist.emptyDescription")}
        />
      ) : (
        <>
          {mayApply && status !== "applied" && (
            <div className="flex items-center gap-2 border-border/50 border-b px-3 py-1.5 sm:px-4">
              <Checkbox
                aria-label={t("planning:worklist.selectAll")}
                checked={chosen.length > 0 && chosen.length === rows.length}
                indeterminate={chosen.length > 0 && chosen.length < rows.length}
                onCheckedChange={(next) =>
                  setSelected(
                    next ? new Set(rows.map((row) => row.id)) : new Set(),
                  )
                }
              />
              <span className="text-muted-foreground text-xs">
                {t("planning:worklist.selectAll")}
              </span>
            </div>
          )}
          <ListRows label={t("planning:tabs.worklist")}>
            {rows.map((row) => (
              <ActionRow
                key={row.id}
                workspaceId={workspaceId}
                row={row}
                selectable={mayApply && status !== "applied"}
                selected={selected.has(row.id)}
                refusal={refusals.get(row.id)}
                onSelect={(next) =>
                  setSelected((before) => {
                    const after = new Set(before);
                    if (next) after.add(row.id);
                    else after.delete(row.id);
                    return after;
                  })
                }
                busy={busy}
                onApply={
                  mayApply && status === "open"
                    ? () => runApply([row.id])
                    : undefined
                }
                onDismiss={
                  mayApply && status === "open"
                    ? () => runDecide([row.id], "dismissed")
                    : undefined
                }
                onReopen={
                  mayApply && status === "dismissed"
                    ? () => runDecide([row.id], "reopened")
                    : undefined
                }
              />
            ))}
          </ListRows>
          {list.data?.more && (
            <p className="px-3 py-3 text-muted-foreground text-xs sm:px-4">
              {t("planning:common.more")}
            </p>
          )}
        </>
      )}
    </div>
  );
}

function ActionRow({
  workspaceId,
  row,
  selectable,
  selected,
  refusal,
  onSelect,
  busy,
  onApply,
  onDismiss,
  onReopen,
}: {
  workspaceId: string;
  row: PlanningAction;
  selectable: boolean;
  selected: boolean;
  /** Why the last try left this line as it is. */
  refusal?: string;
  onSelect: (selected: boolean) => void;
  busy: boolean;
  onApply?: () => void;
  onDismiss?: () => void;
  onReopen?: () => void;
}) {
  const { t } = useTranslation();
  const { kinds, reason } = usePlanningWords();
  const quantity = useQuantity();
  const day = useDay();
  const moves = row.kind === "expedite" || row.kind === "defer";
  const when = moves
    ? t("planning:worklist.move", {
        from: day(row.currentDate),
        to: day(row.suggestedDate),
      })
    : row.kind === "cancel"
      ? t("planning:worklist.dueOn", { day: day(row.currentDate) })
      : t("planning:worklist.dueOn", { day: day(row.suggestedDate) });
  const { target } = row;
  return (
    <li className="flex min-w-0 items-start gap-2 px-3 py-2 hover:bg-accent/40 max-sm:flex-wrap sm:px-4">
      {selectable && (
        <Checkbox
          className="mt-1"
          aria-label={t("planning:worklist.select", { item: row.item.number })}
          checked={selected}
          onCheckedChange={(next) => onSelect(next === true)}
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <Badge variant={KIND_VARIANT[row.kind]}>{kinds[row.kind]}</Badge>
          <span className="font-mono text-[11px] text-muted-foreground">
            {row.item.number}
          </span>
          <span className="min-w-0 truncate font-medium text-[13px]">
            {row.item.name}
          </span>
          <span className="text-[13px] tabular-nums">
            {quantity(row.quantity)} {row.item.unit}
          </span>
        </div>
        <p className="text-[13px] text-foreground/90">
          {reason(row.reason, row.kind === "make")}
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-muted-foreground text-xs">
          <span>{when}</span>
          {row.latestOrderDate && row.target?.type === "planned_order" && (
            <span>
              {row.kind === "make"
                ? t("planning:worklist.startBy", {
                    day: day(row.latestOrderDate),
                  })
                : t("planning:worklist.orderBy", {
                    day: day(row.latestOrderDate),
                  })}
            </span>
          )}
          <span>{row.site.name}</span>
          {row.supplier && <span>{row.supplier.name}</span>}
          {row.kind === "order" && !row.supplier && (
            <span className="text-warning-foreground">
              {t("planning:worklist.noSupplier")}
            </span>
          )}
          {target?.number &&
            (target.type === "work_order" ? (
              <Link
                to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
                params={{ workspaceId, orderId: target.id }}
                className="font-mono underline-offset-2 hover:underline"
              >
                {target.number}
              </Link>
            ) : (
              target.type === "purchase_order" && (
                <Link
                  to="/dashboard/workspace/$workspaceId/purchasing/orders/$orderId"
                  params={{ workspaceId, orderId: target.id }}
                  className="font-mono underline-offset-2 hover:underline"
                >
                  {target.number}
                </Link>
              )
            ))}
          {!row.appliable && row.status === "open" && (
            <span>{t("planning:worklist.onOrder")}</span>
          )}
          {row.status === "open" && (
            <AiWords
              workspaceId={workspaceId}
              app="planning"
              topic={{ kind: "planning_action", actionId: row.id }}
              label={t("ai:commercial.explain")}
              // On the line of facts: a row is no taller for it until asked.
              compact
            />
          )}
        </div>
        <RefusalLine message={refusal} />
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1 max-sm:w-full max-sm:justify-start max-sm:pl-7">
        {onApply && row.appliable && (
          <Button size="xs" variant="outline" disabled={busy} onClick={onApply}>
            {row.kind === "order" || row.kind === "make"
              ? t("planning:worklist.convert")
              : t("planning:worklist.apply")}
          </Button>
        )}
        {onDismiss && (
          <Button size="xs" variant="ghost" disabled={busy} onClick={onDismiss}>
            {t("planning:worklist.dismiss")}
          </Button>
        )}
        {onReopen && (
          <Button size="xs" variant="ghost" disabled={busy} onClick={onReopen}>
            {t("planning:worklist.reopen")}
          </Button>
        )}
      </div>
    </li>
  );
}
