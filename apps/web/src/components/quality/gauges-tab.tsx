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
import { useGaugeTypes } from "@/hooks/queries/quality/use-gauge-types";
import { useGauges } from "@/hooks/queries/quality/use-quality";
import { CalibrationRecords } from "./calibration-records";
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

type Show = "gauges" | "records";

/**
 * Gauges, soonest due first, with a count per calibration status, or the
 * calibration records of all gauges. An asset becomes a gauge from its own
 * page (Assets and locations) or "Add gauge".
 */
export function GaugesTab(props: {
  workspaceId: string;
  /** Opens "Add gauge"; absent without the permission. */
  onAdd?: () => void;
  onOpen: (registerItemId: string) => void;
}) {
  const { t } = useTranslation();
  const [show, setShow] = useState<Show>("gauges");
  const switcher = (
    <FilterSelect<Show>
      label={t("quality:calibrations.show")}
      value={show}
      onChange={setShow}
      options={[
        { value: "gauges", label: t("quality:tabs.gauges") },
        { value: "records", label: t("quality:calibrations.title") },
      ]}
    />
  );
  return show === "records" ? (
    <CalibrationRecords
      workspaceId={props.workspaceId}
      switcher={switcher}
      onOpen={props.onOpen}
    />
  ) : (
    <GaugeList {...props} switcher={switcher} />
  );
}

function GaugeList({
  workspaceId,
  onAdd,
  onOpen,
  switcher,
}: {
  workspaceId: string;
  onAdd?: () => void;
  onOpen: (registerItemId: string) => void;
  switcher: React.ReactNode;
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
  const [typeId, setTypeId] = useState<string>(ALL);
  const types = useGaugeTypes(workspaceId).data?.types ?? [];
  const query = {
    ...(q ? { q } : {}),
    ...(status !== ALL ? { status } : {}),
    ...(retired ? { retired: "true" as const } : {}),
    ...(typeId !== ALL ? { typeId } : {}),
  };
  const gauges = useGauges(workspaceId, query);
  const rows = gauges.data?.gauges ?? [];
  const counts = gauges.data?.counts;
  const filtered = Boolean(q || status !== ALL || retired || typeId !== ALL);
  const retiredCount = gauges.data?.retiredCount ?? 0;
  const statusText = (value: GaugeStatus | typeof ALL) =>
    value === ALL ? t("quality:gauges.statusAll") : labels.gaugeStatus[value];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        {switcher}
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
        {/* Only once the workspace has gauge types. */}
        {(types.length > 0 || typeId !== ALL) && (
          <FilterSelect<string>
            label={t("quality:gaugeTypes.filter")}
            value={typeId}
            onChange={setTypeId}
            options={[
              { value: ALL, label: t("quality:gaugeTypes.all") },
              ...types.map((type) => ({ value: type.id, label: type.name })),
            ]}
          />
        )}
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
                  setTypeId(ALL);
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
                        gauge.gaugeType?.name,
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
