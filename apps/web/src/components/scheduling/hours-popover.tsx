import { useTranslation } from "react-i18next";
import { DownBadge } from "@/components/maintenance/maintenance-common";
import {
  Popover,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { PlanWorkCenter } from "@/fetchers/scheduling/schedule";
import type { TimelineScale } from "@/lib/schedule/timeline";
import { mergeSpans } from "@/lib/schedule/timeline";
import { type ScheduleFormat, useHoursSourceLabels } from "./schedule-words";

const DAYS_SHOWN = 7;

/** A work center's name on the timeline; pressing it shows its hours. */
export function WorkCenterName({
  workCenter,
  scale,
  format,
  today,
}: {
  workCenter: PlanWorkCenter;
  scale: TimelineScale;
  format: ScheduleFormat;
  today: string;
}) {
  const { t } = useTranslation();
  const sources = useHoursSourceLabels();
  const open = mergeSpans(
    workCenter.windows.map(({ start, end }) => ({
      start: Date.parse(start),
      end: Date.parse(end),
    })),
  );
  const at = Math.max(
    0,
    scale.days.findIndex(({ day }) => day === today),
  );
  const days = scale.days.slice(at, at + DAYS_SHOWN);
  return (
    <>
      <Popover>
        <PopoverTrigger
          className="min-w-0 rounded-sm text-start outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-9"
          title={t("scheduling:timeline.hoursOf", { name: workCenter.name })}
        >
          <span className="line-clamp-2 break-words font-medium text-[13px] leading-[18px]">
            {workCenter.name}
          </span>
        </PopoverTrigger>
        <PopoverPopup align="start" className="w-72">
          <PopoverTitle className="text-sm">{workCenter.name}</PopoverTitle>
          <p className="mt-0.5 text-muted-foreground text-xs">
            {[workCenter.site?.name, sources[workCenter.hoursFrom]]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <dl className="mt-3 space-y-1.5 text-sm">
            {days.map(({ day, start, end }) => {
              const windows = open
                .filter((window) => window.start < end && window.end > start)
                .map((window) => ({
                  start: Math.max(start, window.start),
                  end: Math.min(end, window.end),
                }));
              const whole =
                windows.length === 1 &&
                windows[0]?.start === start &&
                windows[0]?.end === end;
              return (
                <div key={day} className="flex items-baseline gap-3">
                  <dt className="w-24 shrink-0 text-muted-foreground text-xs">
                    {format.weekday(day)}
                  </dt>
                  <dd className="min-w-0 tabular-nums">
                    {windows.length === 0
                      ? t("scheduling:timeline.closed")
                      : whole
                        ? t("scheduling:timeline.open24")
                        : windows.map((window) => (
                            <span key={window.start} className="block">
                              {`${format.time(window.start)} – ${format.time(window.end)}`}
                            </span>
                          ))}
                  </dd>
                </div>
              );
            })}
          </dl>
        </PopoverPopup>
      </Popover>
      {workCenter.down ? (
        <span className="mt-0.5">
          <DownBadge down />
        </span>
      ) : (
        workCenter.site && (
          <span className="truncate text-[11px] text-muted-foreground max-sm:hidden">
            {workCenter.site.name}
          </span>
        )
      )}
    </>
  );
}
