import { SearchX } from "lucide-react";
import { useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";
import ViewChoice from "@/components/calendar/view-choice";
import {
  EmptyState,
  ListToolbar,
  LoadError,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { useCapacity } from "@/hooks/queries/scheduling/use-schedule";
import type { ModuleTabProps } from "@/lib/module-search";
import { addDays, dayOf, isDay, startOfWeek } from "@/lib/schedule/zoned";
import { CapacityChart, CapacityTable } from "./capacity-chart";
import {
  NoWorkCenters,
  PeriodNav,
  SiteFilter,
  useMinute,
  usePlanZone,
  useSearchText,
} from "./schedule-ui";
import { useScheduleFormat } from "./schedule-words";

/** Capacity counts whole weeks from Monday, for everybody the same. */
const MONDAY = 1;
const WEEKS = 8;
/** Half of what shows stays in sight when moving on. */
const STEP = 4;

/** How full each work center is in the weeks to come. */
export function CapacityTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const now = useMinute();
  const [zone, takeZone] = usePlanZone();
  const format = useScheduleFormat(zone);
  const onQ = useCallback(
    (q: string) => onSearchChange({ q }),
    [onSearchChange],
  );
  const [text, setText] = useSearchText(search.q, onQ);

  const thisWeek = startOfWeek(dayOf(now, zone), MONDAY);
  const first = isDay(search.from)
    ? startOfWeek(search.from, MONDAY)
    : thisWeek;
  const capacity = useCapacity(workspaceId, {
    ...(search.siteId ? { siteId: search.siteId } : {}),
    from: first,
    weeks: String(WEEKS),
  });
  const { data } = capacity;
  const zoneOfAnswer = data?.timeZone;
  useEffect(() => takeZone(zoneOfAnswer), [takeZone, zoneOfAnswer]);

  const wanted = (search.q ?? "").trim().toLowerCase();
  const workCenters = (data?.workCenters ?? []).filter(
    ({ name }) => !wanted || name.toLowerCase().includes(wanted),
  );
  const asTable = search.view === "table";
  const move = (weeks: number) =>
    onSearchChange({ from: addDays(first, weeks * 7) });

  let body: React.ReactNode;
  if (capacity.isError && !data) {
    body = <LoadError onRetry={() => void capacity.refetch()} />;
  } else if (!data) {
    body = <RowsSkeleton rows={8} />;
  } else if (data.workCenters.length === 0) {
    body = <NoWorkCenters workspaceId={workspaceId} />;
  } else if (workCenters.length === 0) {
    body = (
      <EmptyState
        icon={<SearchX aria-hidden />}
        title={t("scheduling:capacity.noMatch.title")}
        description={t("scheduling:capacity.noMatch.description")}
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setText("");
              onSearchChange({ q: "" });
            }}
          >
            {t("scheduling:parts.clear")}
          </Button>
        }
      />
    );
  } else {
    body = (
      <div
        className="flex min-h-80 flex-1 flex-col transition-opacity data-loading:opacity-60"
        data-loading={capacity.isPlaceholderData || undefined}
      >
        {data.staffingRequired && (
          <p className="border-border/80 border-b px-3 py-2 text-muted-foreground text-sm sm:px-4">
            {t("scheduling:capacity.staffingRequired")}
          </p>
        )}
        {asTable ? (
          <CapacityTable
            capacity={data}
            workCenters={workCenters}
            format={format}
          />
        ) : (
          <CapacityChart
            workspaceId={workspaceId}
            capacity={data}
            workCenters={workCenters}
            thisWeek={thisWeek}
            format={format}
          />
        )}
      </div>
    );
  }

  return (
    <>
      <ListToolbar>
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("scheduling:capacity.search")}
        />
        <SiteFilter
          workspaceId={workspaceId}
          value={search.siteId}
          onChange={(siteId) => onSearchChange({ siteId })}
        />
        <PeriodNav
          label={`${format.day(first)} – ${format.day(addDays(first, WEEKS * 7 - 1))}`}
          onPrevious={() => move(-STEP)}
          onToday={() => onSearchChange({ from: "" })}
          onNext={() => move(STEP)}
        />
        <div className="ms-auto">
          <ViewChoice
            label={t("scheduling:capacity.view")}
            value={asTable ? "table" : "chart"}
            onChange={(next) =>
              onSearchChange({ view: next === "table" ? "table" : "" })
            }
            options={[
              { value: "chart", label: t("scheduling:capacity.chart") },
              { value: "table", label: t("scheduling:capacity.table") },
            ]}
          />
        </div>
      </ListToolbar>
      {body}
    </>
  );
}
