import { FileDown, History } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCreateCostExport } from "@/hooks/mutations/costing/use-costing-mutations";
import {
  useCostExports,
  useCostingSettings,
} from "@/hooks/queries/costing/use-costing";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { todayIso } from "@/lib/costing/money";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import {
  CostingEmpty,
  CostingLoadError,
  CostingRowsSkeleton,
} from "./costing-states";
import { lockWarningText } from "./lock-warning-text";
import { useCostDate } from "./use-cost-date";
import { useMoney } from "./use-money";

type Format = "detail" | "summary";

function firstOfMonth(today: string) {
  return `${today.slice(0, 8)}01`;
}

/**
 * Cost export: a CSV of the ledger for a date range, with or without
 * moving the lock date to its end, and the history of earlier exports.
 */
export function CostingExportsTab({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const { day, fullDay } = useCostDate();
  const ids = {
    from: useId(),
    to: useId(),
    format: useId(),
    lock: useId(),
    lockHint: useId(),
  };
  const { canManageWebhooks } = useWorkspacePermission();
  const canLock = canManageWebhooks();
  const settings = useCostingSettings(workspaceId);
  const exports = useCostExports(workspaceId);
  const run = useCreateCostExport(workspaceId);
  const preflight = usePreflight();
  const { money } = useMoney(settings.data?.currency);
  const today = todayIso();
  const [from, setFrom] = useState(firstOfMonth(today));
  const [to, setTo] = useState(today);
  const [format, setFormat] = useState<Format>("detail");
  const [advanceLock, setAdvanceLock] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (to < from) {
      toast.error(t("costing:exports.rangeInvalid"));
      return;
    }
    void preflight
      .run((acknowledgedWarnings) =>
        run.mutateAsync(
          {
            from,
            to,
            format,
            ...(advanceLock ? { advanceLock: true, acknowledgedWarnings } : {}),
          },
          {
            onSuccess: () => toast.success(t("costing:exports.done")),
            onError: (failure) => {
              // The preflight dialog answers 409s itself.
              if (failure instanceof HttpError && failure.status === 409)
                return;
              toast.error(
                failure instanceof HttpError && failure.message
                  ? failure.message
                  : t("costing:exports.error"),
              );
            },
          },
        ),
      )
      .catch(() => undefined);
  };

  let history: React.ReactNode;
  if (exports.isPending) {
    history = <CostingRowsSkeleton rows={3} />;
  } else if (exports.isError) {
    history = <CostingLoadError onRetry={() => exports.refetch()} />;
  } else if (exports.data.length === 0) {
    history = (
      <CostingEmpty
        icon={<History aria-hidden />}
        title={t("costing:exports.emptyTitle")}
        description={t("costing:exports.emptyDescription")}
      />
    );
  } else {
    history = (
      <ul aria-label={t("costing:exports.historyLabel")}>
        {exports.data.map((item) => (
          <li
            key={item.id}
            className="flex items-center gap-3 border-border/50 border-b px-3 py-2.5 sm:px-4"
          >
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-medium text-sm">
                {t("costing:exports.range", {
                  from: day(item.fromDate),
                  to: day(item.toDate),
                })}
              </p>
              <p className="line-clamp-2 text-muted-foreground text-xs sm:line-clamp-1">
                {[
                  item.format === "summary"
                    ? t("costing:exports.summary")
                    : t("costing:exports.detail"),
                  t("costing:exports.rows", { count: item.rowCount }),
                  t("costing:exports.ranBy", {
                    name: item.createdByName ?? t("costing:formerMember"),
                    date: day(item.createdAt),
                  }),
                  item.lockedThrough
                    ? t("costing:exports.locked", {
                        date: fullDay(item.lockedThrough),
                      })
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <span className="shrink-0 text-right font-medium text-sm tabular-nums">
              {money(item.totalMinor)}
            </span>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div>
      <form
        onSubmit={submit}
        className="space-y-3 border-border/60 border-b px-3 py-4 sm:px-4"
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:max-w-3xl">
          <div className="space-y-1.5">
            <Label htmlFor={ids.from}>{t("costing:exports.from")}</Label>
            <Input
              id={ids.from}
              type="date"
              required
              value={from}
              max={to}
              onChange={(event) => setFrom(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={ids.to}>{t("costing:exports.to")}</Label>
            <Input
              id={ids.to}
              type="date"
              required
              value={to}
              min={from}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
          <div className="col-span-2 space-y-1.5 sm:col-span-1">
            <Label htmlFor={ids.format}>{t("costing:exports.format")}</Label>
            <Select
              value={format}
              onValueChange={(value) =>
                setFormat(value === "summary" ? "summary" : "detail")
              }
            >
              <SelectTrigger id={ids.format} className="w-full">
                <SelectValue>
                  {format === "summary"
                    ? t("costing:exports.summary")
                    : t("costing:exports.detail")}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="detail">
                  {t("costing:exports.detail")}
                </SelectItem>
                <SelectItem value="summary">
                  {t("costing:exports.summary")}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="flex flex-wrap items-start gap-x-4 gap-y-3 lg:max-w-3xl">
          {canLock && (
            <div className="flex min-w-0 flex-1 basis-64 items-start gap-2">
              <Checkbox
                id={ids.lock}
                checked={advanceLock}
                onCheckedChange={(checked) => setAdvanceLock(checked === true)}
                aria-describedby={ids.lockHint}
                className="mt-0.5"
              />
              <div className="min-w-0 space-y-0.5">
                <Label htmlFor={ids.lock}>
                  {t("costing:exports.advanceLock")}
                </Label>
                <p id={ids.lockHint} className="text-muted-foreground text-xs">
                  {settings.data?.lockDate
                    ? t("costing:exports.lockHintCurrent", {
                        date: fullDay(settings.data.lockDate),
                      })
                    : t("costing:exports.lockHint")}
                </p>
              </div>
            </div>
          )}
          <Button
            type="submit"
            className="ms-auto max-sm:w-full"
            loading={run.isPending || preflight.pending}
          >
            <FileDown aria-hidden />
            {t("costing:exports.run")}
          </Button>
        </div>
      </form>
      <h2 className="px-3 pt-4 pb-1 font-medium text-sm sm:px-4">
        {t("costing:exports.history")}
      </h2>
      {history}
      <PreflightDialog
        {...preflight.dialogProps}
        describe={(problem) => lockWarningText(t, problem)}
      />
    </div>
  );
}
