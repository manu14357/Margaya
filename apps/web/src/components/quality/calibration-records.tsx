import { Gauge } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { WorkspaceCalibrationsQuery } from "@/fetchers/quality/quality";
import { useWorkspaceCalibrations } from "@/hooks/queries/quality/use-quality";
import {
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
import { MetaLine } from "./quality-ui";

const SEARCH_DEBOUNCE_MS = 250;
type ResultFilter = "all" | "pass" | "fail";

/** The list query for the filters; empty values are left out. */
export function calibrationQuery(filters: {
  q: string;
  result: ResultFilter;
  from: string;
  to: string;
}): WorkspaceCalibrationsQuery {
  return {
    ...(filters.q ? { q: filters.q } : {}),
    ...(filters.result !== "all" ? { result: filters.result } : {}),
    ...(filters.from ? { from: filters.from } : {}),
    ...(filters.to ? { to: filters.to } : {}),
  };
}

/**
 * Calibration records of every gauge, newest first, with days, result and
 * text filters; a row opens its gauge.
 */
export function CalibrationRecords({
  workspaceId,
  switcher,
  onOpen,
}: {
  workspaceId: string;
  /** The "Show" choice between gauges and records. */
  switcher: ReactNode;
  onOpen: (registerItemId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const ids = { from: useId(), to: useId() };
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [result, setResult] = useState<ResultFilter>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  useEffect(() => {
    const timeout = setTimeout(() => setQ(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timeout);
  }, [search]);
  const query = calibrationQuery({ q, result, from, to });
  const records = useWorkspaceCalibrations(workspaceId, query);
  const rows = records.data?.records ?? [];
  const filtered = Object.keys(query).length > 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        {switcher}
        <ToolbarSearch
          value={search}
          onChange={setSearch}
          label={t("quality:calibrations.search")}
        />
        <FilterSelect<ResultFilter>
          label={t("quality:calibration.result")}
          value={result}
          onChange={setResult}
          options={[
            { value: "all", label: t("quality:calibrations.allResults") },
            { value: "pass", label: t("quality:calibrationResult.pass") },
            { value: "fail", label: t("quality:calibrationResult.fail") },
          ]}
        />
        <div className="flex items-center gap-1.5">
          <label htmlFor={ids.from} className="text-muted-foreground text-xs">
            {t("quality:calibrations.from")}
          </label>
          <Input
            id={ids.from}
            type="date"
            value={from}
            max={to || undefined}
            onChange={(event) => setFrom(event.target.value)}
            className="h-8 w-36 sm:h-7"
          />
          <label htmlFor={ids.to} className="text-muted-foreground text-xs">
            {t("quality:calibrations.to")}
          </label>
          <Input
            id={ids.to}
            type="date"
            value={to}
            min={from || undefined}
            onChange={(event) => setTo(event.target.value)}
            className="h-8 w-36 sm:h-7"
          />
        </div>
      </ListToolbar>
      {records.isPending ? (
        <QualityRowsSkeleton />
      ) : records.isError ? (
        <QualityLoadError onRetry={() => void records.refetch()} />
      ) : rows.length === 0 ? (
        <QualityEmpty
          icon={<Gauge aria-hidden />}
          title={
            filtered
              ? t("quality:calibrations.emptyFilteredTitle")
              : t("quality:calibrations.emptyTitle")
          }
          description={t("quality:calibrations.emptyDescription")}
          action={
            filtered ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSearch("");
                  setQ("");
                  setResult("all");
                  setFrom("");
                  setTo("");
                }}
              >
                {t("quality:list.clearFilters")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul aria-label={t("quality:calibrations.title")}>
          {rows.map((record) => (
            <li key={record.id}>
              <ListRow
                onClick={() => onOpen(record.registerItemId)}
                number={record.gaugeNumber ?? "–"}
                title={record.gaugeName}
                meta={
                  <>
                    <Badge
                      variant={record.result === "fail" ? "error" : "success"}
                    >
                      {record.result === "fail"
                        ? t("quality:calibrationResult.fail")
                        : t("quality:calibrationResult.pass")}
                    </Badge>
                    <MetaLine
                      parts={[
                        shortDate(record.calibratedAt, i18n.language),
                        record.standardUsed
                          ? t("quality:gauge.standardUsed", {
                              standard: record.standardUsed,
                            })
                          : null,
                        record.performedBy?.name ?? record.performedByText,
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
