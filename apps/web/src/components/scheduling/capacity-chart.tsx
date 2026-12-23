import { Link } from "@tanstack/react-router";
import { CircleAlert } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import ChartTooltip, {
  type ChartReadout,
} from "@/components/charts/chart-tooltip";
import type {
  Capacity,
  CapacityCell,
  CapacityWorkCenter,
} from "@/fetchers/scheduling/schedule";
import { SINGLE_SERIES_COLOR } from "@/lib/charts/series-colors";
import { cn } from "@/lib/cn";
import { formatNumber } from "@/lib/format";
import { loadOf, TOP } from "@/lib/schedule/capacity";
import type { ScheduleFormat } from "./schedule-words";

// One column for every work center and week, all on the same scale: a full
// column is all the open hours of that week.

const FULL = 40;

/** "37.5": hours for a screen about weeks. */
export const asHours = (minutes: number, locale?: string) =>
  formatNumber(
    Math.round((minutes / 60) * 10) / 10,
    { maximumFractionDigits: 1 },
    locale,
  );

type Active = {
  readout: ChartReadout;
  anchor: { x: number; y: number; below: number };
};

function Column({ cell }: { cell: CapacityCell }) {
  const load = loadOf(cell);
  return (
    <span
      aria-hidden
      className="relative block w-6"
      style={{ height: FULL * TOP }}
    >
      {cell.availableMinutes > 0 && (
        <span
          className="absolute inset-x-0 bottom-0 rounded-t-sm bg-muted-foreground/15"
          style={{ height: FULL }}
        />
      )}
      {load.booked > 0 && (
        <span
          className={cn(
            "absolute inset-x-0 bottom-0",
            SINGLE_SERIES_COLOR.swatch,
            load.beyond === 0 && "rounded-t-sm",
          )}
          style={{ height: Math.max(2, FULL * load.booked) }}
        />
      )}
      {load.beyond > 0 && (
        <span
          className="absolute inset-x-0 rounded-t-sm bg-destructive"
          style={{
            // A gap of the surface keeps the two parts apart.
            bottom: cell.availableMinutes > 0 ? FULL + 2 : 0,
            height: Math.max(3, FULL * load.beyond - 2),
          }}
        />
      )}
      {load.staffed !== null && (
        <span
          className="absolute -inset-x-1 h-0.5 rounded-full bg-foreground"
          style={{ bottom: FULL * load.staffed - 1 }}
        />
      )}
    </span>
  );
}

/** What the marks mean. */
function Legend({ staffed }: { staffed: boolean }) {
  const { t } = useTranslation();
  const entry = "inline-flex items-center gap-1.5";
  const square = "size-2.5 shrink-0 rounded-[2px]";
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-xs">
      <li className={entry}>
        <span aria-hidden className={cn(square, SINGLE_SERIES_COLOR.swatch)} />
        {t("scheduling:capacity.booked")}
      </li>
      <li className={entry}>
        <span aria-hidden className={cn(square, "bg-muted-foreground/25")} />
        {t("scheduling:capacity.open")}
      </li>
      <li className={entry}>
        <span aria-hidden className={cn(square, "bg-destructive")} />
        {t("scheduling:capacity.over")}
      </li>
      {staffed && (
        <li className={entry}>
          <span aria-hidden className="h-0.5 w-3 rounded-full bg-foreground" />
          {t("scheduling:capacity.staffed")}
        </li>
      )}
    </ul>
  );
}

export function CapacityChart({
  workspaceId,
  capacity,
  workCenters,
  thisWeek,
  format,
}: {
  workspaceId: string;
  capacity: Capacity;
  workCenters: readonly CapacityWorkCenter[];
  /** The week today is in, by its first day. */
  thisWeek: string;
  format: ScheduleFormat;
}) {
  const { t, i18n } = useTranslation();
  const frame = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<Active | null>(null);
  const staffed = workCenters.some(({ cells }) =>
    cells.some(({ staffedMinutes }) => staffedMinutes !== null),
  );
  const hours = (minutes: number) =>
    t("scheduling:capacity.hours", {
      hours: asHours(minutes, i18n.resolvedLanguage),
    });
  const percent = (share: number) =>
    t("scheduling:capacity.percent", {
      value: formatNumber(Math.round(share * 100), {}, i18n.resolvedLanguage),
    });

  const show = (
    element: HTMLElement,
    center: CapacityWorkCenter,
    cell: CapacityCell,
  ) => {
    const box = frame.current?.getBoundingClientRect();
    const at = element.getBoundingClientRect();
    if (!box) return;
    setActive({
      anchor: {
        x: at.left - box.left + at.width / 2,
        y: at.top - box.top + 8,
        below: at.bottom - box.top,
      },
      readout: {
        title: `${center.name} · ${format.day(cell.week)}`,
        rows: [
          {
            key: "booked",
            label: t("scheduling:capacity.booked"),
            value: hours(cell.bookedMinutes),
            color: SINGLE_SERIES_COLOR,
          },
          {
            key: "open",
            label: t("scheduling:capacity.open"),
            value: hours(cell.availableMinutes),
          },
          ...(cell.staffedMinutes === null
            ? []
            : [
                {
                  key: "staffed",
                  label: t("scheduling:capacity.staffed"),
                  value: hours(cell.staffedMinutes),
                },
              ]),
        ],
      },
    });
  };
  const hide = () => setActive(null);

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2.5 sm:px-4">
        <h2 className="font-medium text-sm">
          {t("scheduling:capacity.title")}
        </h2>
        <Legend staffed={staffed} />
      </div>
      <div
        ref={frame}
        className="relative flex min-h-0 flex-1 flex-col border-border border-t"
      >
        <div
          className="min-h-0 flex-1 overflow-auto overscroll-x-contain"
          onScroll={hide}
          data-slot="capacity-chart"
        >
          <table
            className="w-full table-fixed border-separate border-spacing-0"
            style={{ minWidth: 136 + capacity.weeks.length * 84 }}
          >
            <colgroup>
              <col className="w-34 sm:w-52" />
              {capacity.weeks.map(({ start }) => (
                <col key={start} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th
                  scope="col"
                  className="sticky start-0 top-0 z-20 border-border border-e border-b bg-background px-3 py-2 text-start font-normal text-muted-foreground text-xs"
                >
                  {t("scheduling:capacity.workCenter")}
                </th>
                {capacity.weeks.map(({ start, end }) => (
                  <th
                    key={start}
                    scope="col"
                    title={`${format.day(start)} – ${format.day(end)}`}
                    className="sticky top-0 z-10 border-border border-b bg-background px-1 py-2 text-center font-normal text-muted-foreground text-xs tabular-nums"
                  >
                    <span
                      className={cn(
                        start === thisWeek &&
                          "rounded-full bg-(color:--today) px-1.5 py-px font-semibold text-background",
                      )}
                    >
                      {format.dayShort(start)}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {workCenters.map((center) => (
                <tr key={center.id}>
                  <th
                    scope="row"
                    className="sticky start-0 z-10 border-border border-e border-b bg-background px-3 py-2 text-start align-middle font-medium text-[13px] leading-[18px]"
                  >
                    <span className="line-clamp-3 break-words">
                      {center.name}
                    </span>
                    {center.site && (
                      <span className="block truncate font-normal text-[11px] text-muted-foreground">
                        {center.site.name}
                      </span>
                    )}
                  </th>
                  {center.cells.map((cell) => {
                    const load = loadOf(cell);
                    const words = [
                      t("scheduling:capacity.cell", {
                        workCenter: center.name,
                        week: format.day(cell.week),
                        booked: asHours(
                          cell.bookedMinutes,
                          i18n.resolvedLanguage,
                        ),
                        open: asHours(
                          cell.availableMinutes,
                          i18n.resolvedLanguage,
                        ),
                      }),
                      load.over && t("scheduling:capacity.over"),
                      cell.staffedMinutes !== null &&
                        t("scheduling:capacity.cellStaffed", {
                          hours: asHours(
                            cell.staffedMinutes,
                            i18n.resolvedLanguage,
                          ),
                        }),
                    ]
                      .filter(Boolean)
                      .join(". ");
                    return (
                      <td
                        key={cell.week}
                        className="border-border/70 border-b p-0"
                      >
                        <Link
                          to="/dashboard/workspace/$workspaceId/scheduling"
                          params={{ workspaceId }}
                          search={{ tab: "timeline", from: cell.week }}
                          aria-label={`${words}. ${t("scheduling:capacity.openTimeline")}`}
                          onPointerEnter={(event) =>
                            show(event.currentTarget, center, cell)
                          }
                          onPointerLeave={hide}
                          onFocus={(event) =>
                            show(event.currentTarget, center, cell)
                          }
                          onBlur={hide}
                          className="flex flex-col items-center gap-1 px-1 py-2 outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                        >
                          <Column cell={cell} />
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 text-xs tabular-nums",
                              load.over
                                ? "font-medium text-destructive-foreground"
                                : load.share === 0
                                  ? "text-muted-foreground"
                                  : "text-foreground",
                            )}
                          >
                            {load.over && (
                              <CircleAlert
                                aria-hidden
                                className="size-3 shrink-0"
                              />
                            )}
                            {load.share === null
                              ? t("scheduling:capacity.closed")
                              : load.share === 0
                                ? t("scheduling:capacity.free")
                                : percent(load.share)}
                          </span>
                        </Link>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {active && (
          <ChartTooltip
            readout={active.readout}
            anchor={active.anchor}
            bounds={{
              width: frame.current?.offsetWidth ?? 0,
              height: frame.current?.offsetHeight ?? 0,
            }}
          />
        )}
      </div>
    </>
  );
}

/** The same numbers as text. */
export function CapacityTable({
  capacity,
  workCenters,
  format,
}: {
  capacity: Capacity;
  workCenters: readonly CapacityWorkCenter[];
  format: ScheduleFormat;
}) {
  const { t, i18n } = useTranslation();
  const ends = new Map(capacity.weeks.map(({ start, end }) => [start, end]));
  const head =
    "sticky top-0 z-10 border-border border-b bg-background px-3 py-2 font-normal text-muted-foreground text-xs whitespace-nowrap";
  const number = "px-3 py-2 text-end tabular-nums whitespace-nowrap";
  const hours = (minutes: number | null) =>
    minutes === null
      ? "—"
      : t("scheduling:capacity.hours", {
          hours: asHours(minutes, i18n.resolvedLanguage),
        });
  return (
    <div
      className="min-h-0 flex-1 overflow-auto overscroll-x-contain"
      data-slot="capacity-table"
    >
      <table className="w-full border-separate border-spacing-0 text-sm">
        <caption className="sr-only">{t("scheduling:capacity.title")}</caption>
        <thead>
          <tr>
            <th scope="col" className={cn(head, "text-start")}>
              {t("scheduling:capacity.workCenter")}
            </th>
            <th scope="col" className={cn(head, "text-start")}>
              {t("scheduling:capacity.week")}
            </th>
            <th scope="col" className={cn(head, "text-end")}>
              {t("scheduling:capacity.booked")}
            </th>
            <th scope="col" className={cn(head, "text-end")}>
              {t("scheduling:capacity.open")}
            </th>
            <th scope="col" className={cn(head, "text-end")}>
              {t("scheduling:capacity.share")}
            </th>
            <th scope="col" className={cn(head, "text-end")}>
              {t("scheduling:capacity.staffed")}
            </th>
          </tr>
        </thead>
        {workCenters.map((center) => (
          <tbody key={center.id}>
            {center.cells.map((cell, index) => {
              const load = loadOf(cell);
              return (
                <tr
                  key={cell.week}
                  className="[&>*]:border-border/50 [&>*]:border-b"
                >
                  {index === 0 && (
                    <th
                      scope="rowgroup"
                      rowSpan={center.cells.length}
                      className="max-w-48 break-words px-3 py-2 text-start align-top font-medium"
                    >
                      {center.name}
                    </th>
                  )}
                  <th
                    scope="row"
                    className="whitespace-nowrap px-3 py-2 text-start font-normal text-muted-foreground tabular-nums"
                  >
                    {format.day(cell.week)} –{" "}
                    {format.day(ends.get(cell.week) ?? cell.week)}
                  </th>
                  <td className={number}>{hours(cell.bookedMinutes)}</td>
                  <td className={number}>{hours(cell.availableMinutes)}</td>
                  <td
                    className={cn(
                      number,
                      load.over && "text-destructive-foreground",
                    )}
                  >
                    <span className="inline-flex items-center gap-1">
                      {load.over && (
                        <CircleAlert aria-hidden className="size-3.5" />
                      )}
                      {load.over && (
                        <span className="sr-only">
                          {t("scheduling:capacity.over")}
                        </span>
                      )}
                      {load.share === null
                        ? t("scheduling:capacity.closed")
                        : t("scheduling:capacity.percent", {
                            value: formatNumber(
                              Math.round(load.share * 100),
                              {},
                              i18n.resolvedLanguage,
                            ),
                          })}
                    </span>
                  </td>
                  <td className={number}>{hours(cell.staffedMinutes)}</td>
                </tr>
              );
            })}
          </tbody>
        ))}
      </table>
    </div>
  );
}
