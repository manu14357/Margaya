import { Gauge, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import ExportCsvButton from "@/components/app-record/export-csv-button";
import { ImportCsvButton } from "@/components/module-help/csv-import-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useGauges } from "@/hooks/queries/quality/use-quality";
import {
  GAUGE_STATUSES,
  type GaugeStatus,
  useQualityLabels,
} from "./quality-labels";
import {
  FILTER_SELECT,
  FilterSelect,
  ListRow,
  ListToolbar,
  ToolbarSearch,
} from "./quality-list";
import {
  QualityEmpty,
  QualityLoadError,
  QualityRowsSkeleton,
  shortDate,
} from "./quality-states";
import { GaugeStatusChip, MetaLine } from "./quality-ui";

const ALL = "all";
const SEARCH_DEBOUNCE_MS = 250;

/**
 * Gauges, soonest due first, with a count per calibration status. An asset
 * becomes a gauge from its own page (Assets and locations) or "Add gauge".
 */
export function GaugesTab({
  workspaceId,
  onAdd,
  onOpen,
}: {
  workspaceId: string;
  /** Opens "Add gauge"; absent without the permission. */
  onAdd?: () => void;
  onOpen: (registerItemId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const labels = useQualityLabels();
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<GaugeStatus | typeof ALL>(ALL);

  useEffect(() => {
    const timeout = setTimeout(() => setQ(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timeout);
  }, [search]);

  const [retired, setRetired] = useState(false);
  const query = {
    ...(q ? { q } : {}),
    ...(status !== ALL ? { status } : {}),
    ...(retired ? { retired: "true" as const } : {}),
  };
  const gauges = useGauges(workspaceId, query);
  const rows = gauges.data?.gauges ?? [];
  const counts = gauges.data?.counts;
  const filtered = Boolean(q || status !== ALL || retired);
  const retiredCount = gauges.data?.retiredCount ?? 0;
  const statusText = (value: GaugeStatus | typeof ALL) =>
    value === ALL ? t("quality:gauges.statusAll") : labels.gaugeStatus[value];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        <ToolbarSearch
          value={search}
          onChange={setSearch}
          label={t("quality:gauges.search")}
        />
        <Select
          value={status}
          onValueChange={(value) =>
            setStatus((value as GaugeStatus | typeof ALL) ?? ALL)
          }
        >
          <SelectTrigger
            size="sm"
            className={FILTER_SELECT}
            aria-label={t("quality:gauges.statusFilter")}
          >
            <SelectValue>{statusText(status)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{statusText(ALL)}</SelectItem>
            {GAUGE_STATUSES.map((value) => (
              <SelectItem key={value} value={value}>
                <span className="flex w-full items-center justify-between gap-4">
                  {labels.gaugeStatus[value]}
                  {counts && (
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {counts[value] ?? 0}
                    </span>
                  )}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {/* Only once something was retired: most lists never need it. */}
        {(retiredCount > 0 || retired) && (
          <FilterSelect<"inUse" | "retired">
            label={t("quality:gauges.useFilter")}
            value={retired ? "retired" : "inUse"}
            onChange={(value) => setRetired(value === "retired")}
            options={[
              { value: "inUse", label: t("quality:gauges.inUse") },
              {
                value: "retired",
                label: t("quality:gauges.retired", { count: retiredCount }),
              },
            ]}
          />
        )}
        <div className="ms-auto flex items-center gap-1.5">
          {onAdd && <ImportCsvButton workspaceId={workspaceId} kind="gauges" />}
          <ExportCsvButton
            workspaceId={workspaceId}
            recordType="gauge"
            query={query}
          />
        </div>
      </ListToolbar>
      {gauges.isPending ? (
        <QualityRowsSkeleton />
      ) : gauges.isError ? (
        <QualityLoadError onRetry={() => void gauges.refetch()} />
      ) : rows.length === 0 ? (
        <QualityEmpty
          icon={<Gauge aria-hidden />}
          title={
            filtered
              ? t("quality:gauges.emptyFilteredTitle")
              : t("quality:gauges.emptyTitle")
          }
          description={
            filtered
              ? t("quality:gauges.emptyFilteredDescription")
              : t("quality:gauges.emptyDescription")
          }
          action={
            filtered ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSearch("");
                  setQ("");
                  setStatus(ALL);
                  setRetired(false);
                }}
              >
                {t("quality:list.clearFilters")}
              </Button>
            ) : onAdd ? (
              <Button size="sm" onClick={onAdd}>
                <Plus aria-hidden />
                {t("quality:gauges.add")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul aria-label={t("quality:tabs.gauges")}>
          {rows.map((gauge) => (
            <li key={gauge.registerItemId}>
              <ListRow
                onClick={() => onOpen(gauge.registerItemId)}
                number={gauge.number}
                title={gauge.name}
                muted={gauge.registerStatus === "retired"}
                meta={
                  <>
                    {gauge.registerStatus === "retired" ? (
                      <Badge variant="outline">
                        {t("quality:gauges.retiredBadge")}
                      </Badge>
                    ) : (
                      <GaugeStatusChip status={gauge.status} />
                    )}
                    <MetaLine
                      parts={[
                        <span key="code" className="font-mono text-[11px]">
                          {gauge.code}
                        </span>,
                        gauge.location?.name,
                        gauge.owner?.name,
                        gauge.registerStatus === "retired"
                          ? null
                          : gauge.nextCalibrationDue
                            ? t("quality:gauges.dueOn", {
                                date: shortDate(
                                  gauge.nextCalibrationDue,
                                  i18n.language,
                                ),
                              })
                            : t("quality:gauges.noDueDate"),
                      ]}
                    />
                  </>
                }
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
