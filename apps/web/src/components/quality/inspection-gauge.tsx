import { ChevronsUpDown, Gauge, Search } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type {
  AnswerInput,
  InspectionAnswer,
} from "@/fetchers/inspection/inspection";
import type { GaugeSummary } from "@/fetchers/quality/quality";
import { useGauges } from "@/hooks/queries/quality/use-quality";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import type { PostingProblem } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { GAUGE_STATUSES, type GaugeStatus } from "./quality-labels";
import { errorText } from "./quality-states";
import { GaugeStatusChip } from "./quality-ui";

const gaugeName = (gauge: GaugeSummary) => `${gauge.number} · ${gauge.name}`;

/**
 * The gauge behind a measured answer: a picker while the inspection runs,
 * the gauge and its status at the time once it is done. Nothing without the
 * Quality app or gauge:read, so plain inspections look as they always did.
 */
export function InspectionGauge({
  workspaceId,
  answer,
  editable,
  onPick,
}: {
  workspaceId: string;
  answer: InspectionAnswer | undefined;
  editable: boolean;
  /** Saves the answer's gauge; rejects with the API's preflight answer. */
  onPick: (
    input: Pick<AnswerInput, "gaugeId" | "acknowledgedWarnings">,
  ) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const { canReadGauges } = useWorkspacePermission();
  const gaugeId = answer?.gaugeId ?? null;
  const readable =
    useWorkspaceApps(workspaceId).isEnabled("quality") && canReadGauges();
  const inUse = useGauges(workspaceId, {}, readable);
  const listed = inUse.data?.gauges ?? [];
  const known = listed.find((gauge) => gauge.registerItemId === gaugeId);
  // A gauge retired since it measured this is not in the list of live ones.
  const retired = useGauges(
    workspaceId,
    { retired: "true" },
    readable && Boolean(gaugeId) && inUse.isSuccess && !known,
  );
  const chosen =
    known ??
    retired.data?.gauges.find((gauge) => gauge.registerItemId === gaugeId);
  const preflight = usePreflight();
  if (!readable) return null;

  const describe = (problem: PostingProblem): string => {
    switch (problem.code) {
      case "gauge_retired":
        return t("inspections:run.gaugeRetired");
      case "gauge_overdue":
        return t("inspections:run.gaugeOverdue");
      case "gauge_failed":
        return t("inspections:run.gaugeFailed");
      case "gauge_pending":
        return t("inspections:run.gaugePending");
      default:
        return problem.message;
    }
  };

  if (!editable) {
    if (!gaugeId) return null;
    const used = GAUGE_STATUSES.find((value) => value === answer?.gaugeStatus);
    return (
      <p className="flex items-start gap-2 text-muted-foreground text-sm">
        <Gauge aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0 break-words">
          {t("inspections:run.gaugeUsed", {
            gauge: chosen
              ? gaugeName(chosen)
              : t("inspections:run.gaugeUnknown"),
          })}{" "}
          {used && <GaugeStatusChip status={used as GaugeStatus} />}
        </span>
      </p>
    );
  }
  // No gauges in this workspace: nothing to ask.
  if (listed.length === 0 && !gaugeId) return null;

  const pick = async (next: string | null) => {
    if (next === gaugeId) return;
    try {
      await preflight.run((acknowledgedWarnings) =>
        onPick({
          gaugeId: next,
          ...(acknowledgedWarnings.length ? { acknowledgedWarnings } : {}),
        }),
      );
    } catch (caught) {
      toast.error(errorText(caught, t("inspections:run.answerError")));
    }
  };

  return (
    <>
      <GaugePicker
        gauges={listed}
        chosen={chosen ?? null}
        hasValue={Boolean(gaugeId)}
        pending={preflight.pending}
        onPick={(next) => void pick(next)}
      />
      <PreflightDialog {...preflight.dialogProps} describe={describe} />
    </>
  );
}

/** Search-as-you-type list of the workspace's gauges, sized for a thumb. */
function GaugePicker({
  gauges,
  chosen,
  hasValue,
  pending,
  onPick,
}: {
  gauges: readonly GaugeSummary[];
  chosen: GaugeSummary | null;
  hasValue: boolean;
  pending: boolean;
  onPick: (registerItemId: string | null) => void;
}) {
  const { t } = useTranslation();
  const labelId = useId();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const q = search.trim().toLocaleLowerCase();
  const shown = q
    ? gauges.filter((gauge) =>
        `${gauge.number} ${gauge.code} ${gauge.name}`
          .toLocaleLowerCase()
          .includes(q),
      )
    : gauges;
  const row =
    "flex min-h-11 w-full items-center gap-2 px-3 py-1.5 text-start text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none";
  const choose = (id: string | null) => {
    setOpen(false);
    setSearch("");
    onPick(id);
  };
  const value = chosen
    ? gaugeName(chosen)
    : hasValue
      ? t("inspections:run.gaugeUnknown")
      : t("inspections:run.gaugeNone");

  return (
    <div className="flex flex-col gap-1">
      <span id={labelId} className="text-muted-foreground text-sm">
        {t("inspections:run.gauge")}
      </span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            loading={pending}
            aria-label={`${t("inspections:run.gauge")}: ${value}`}
            className="min-h-11 w-full justify-between gap-2 font-normal"
          >
            <span className="flex min-w-0 items-center gap-2">
              <Gauge aria-hidden className="size-4 text-muted-foreground" />
              <span
                className={cn("truncate", !hasValue && "text-muted-foreground")}
              >
                {value}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              {chosen && chosen.status !== "in_calibration" && (
                <GaugeStatusChip status={chosen.status} />
              )}
              <ChevronsUpDown
                aria-hidden
                className="size-3.5 text-muted-foreground"
              />
            </span>
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-[min(24rem,calc(100vw-2rem))] p-0"
        >
          <div className="relative border-b p-2">
            <Search
              aria-hidden
              className="-translate-y-1/2 pointer-events-none absolute start-4.5 top-1/2 z-10 size-4 text-muted-foreground"
            />
            <Input
              type="search"
              aria-label={t("quality:gauges.search")}
              placeholder={t("quality:gauges.search")}
              className="[&_[data-slot=input]]:ps-8"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div
            role="listbox"
            aria-labelledby={labelId}
            className="max-h-64 overflow-y-auto py-1"
          >
            {!q && (
              <button
                type="button"
                role="option"
                aria-selected={!hasValue}
                className={cn(row, "text-muted-foreground")}
                onClick={() => choose(null)}
              >
                {t("inspections:run.gaugeNone")}
              </button>
            )}
            {shown.map((gauge) => (
              <button
                key={gauge.registerItemId}
                type="button"
                role="option"
                aria-selected={gauge.registerItemId === chosen?.registerItemId}
                className={cn(
                  row,
                  gauge.registerItemId === chosen?.registerItemId &&
                    "bg-accent",
                )}
                onClick={() => choose(gauge.registerItemId)}
              >
                <span className="shrink-0 font-mono text-muted-foreground text-xs">
                  {gauge.number}
                </span>
                <span className="min-w-0 flex-1 truncate">{gauge.name}</span>
                <GaugeStatusChip status={gauge.status} />
              </button>
            ))}
            {q && shown.length === 0 && (
              <p className="px-3 py-3 text-muted-foreground text-sm">
                {t("quality:gauges.emptyFilteredTitle")}
              </p>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
