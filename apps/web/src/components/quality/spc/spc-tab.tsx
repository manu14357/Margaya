import { useNavigate } from "@tanstack/react-router";
import { ChartSpline } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSpcCharacteristics } from "@/hooks/queries/quality/use-analysis";
import { formatNumber } from "@/lib/format";
import { ListRow, ListToolbar, ToolbarSearch } from "../quality-list";
import {
  QualityEmpty,
  QualityLoadError,
  QualityRowsSkeleton,
  shortDate,
} from "../quality-states";
import { MetaLine } from "../quality-ui";
import { SpcView } from "./spc-view";

/**
 * Control charts: the measured characteristics of the inspection plans, and
 * the chart of the one that is open. `chart` is part of the address, so a
 * link or the Back button lands on it.
 */
export function SpcTab({
  workspaceId,
  chart,
}: {
  workspaceId: string;
  /** "<plan family>:<characteristic key>" */
  chart?: string;
}) {
  const navigate = useNavigate();
  const open = (next: string | undefined) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/quality",
      params: { workspaceId },
      search: { tab: "spc", chart: next },
    });
  const split = chart?.indexOf(":") ?? -1;
  if (chart && split > 0) {
    return (
      <SpcView
        key={chart}
        workspaceId={workspaceId}
        familyId={chart.slice(0, split)}
        characteristicKey={chart.slice(split + 1)}
        onBack={() => open(undefined)}
      />
    );
  }
  return <CharacteristicList workspaceId={workspaceId} onOpen={open} />;
}

/** A characteristic's limits with its unit, or null when it has none. */
function limitsText(row: {
  lowerLimit: number | null;
  upperLimit: number | null;
  unit: string | null;
}): string | null {
  const number = (value: number) =>
    formatNumber(value, { maximumFractionDigits: 6 });
  const unit = row.unit ? ` ${row.unit}` : "";
  if (row.lowerLimit !== null && row.upperLimit !== null) {
    return `${number(row.lowerLimit)} – ${number(row.upperLimit)}${unit}`;
  }
  if (row.upperLimit !== null) return `≤ ${number(row.upperLimit)}${unit}`;
  if (row.lowerLimit !== null) return `≥ ${number(row.lowerLimit)}${unit}`;
  return null;
}

function CharacteristicList({
  workspaceId,
  onOpen,
}: {
  workspaceId: string;
  onOpen: (chart: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const characteristics = useSpcCharacteristics(workspaceId, q);
  const rows = characteristics.data?.characteristics ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        <ToolbarSearch
          value={search}
          onChange={setSearch}
          label={t("quality:spc.search")}
        />
      </ListToolbar>
      {characteristics.isPending ? (
        <QualityRowsSkeleton />
      ) : characteristics.isError ? (
        <QualityLoadError onRetry={() => void characteristics.refetch()} />
      ) : rows.length === 0 ? (
        <QualityEmpty
          icon={<ChartSpline aria-hidden />}
          title={
            q
              ? t("quality:spc.emptyFilteredTitle")
              : t("quality:spc.emptyTitle")
          }
          description={
            q
              ? t("quality:spc.emptyFilteredDescription")
              : t("quality:spc.emptyDescription")
          }
        />
      ) : (
        <ul aria-label={t("quality:tabs.spc")}>
          {rows.map((row) => (
            <li key={`${row.familyId}:${row.key}`}>
              <ListRow
                number={row.itemNumber ?? row.planNumber}
                title={row.name}
                onClick={() => onOpen(`${row.familyId}:${row.key}`)}
                meta={
                  <MetaLine
                    parts={[
                      row.planName,
                      limitsText(row),
                      t("quality:spc.readingCount", { count: row.readings }),
                      t("quality:spc.lotCount", { count: row.lots }),
                      shortDate(row.lastMeasuredAt, i18n.language),
                    ]}
                  />
                }
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
