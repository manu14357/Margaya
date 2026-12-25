"use client";

import {
  CalendarRange,
  ChartColumn,
  ChartGantt,
  Columns3,
  RefreshCw,
  TriangleAlert,
  Users,
  Wrench,
} from "lucide-react";
import { useMemo } from "react";
import { useLandingCopy } from "../../copy";
import {
  type DemoScene,
  DemoStage,
  type SceneRenderProps,
  step,
} from "../../demo";
import { cn } from "../../lib/cn";
import {
  IconRail,
  ReplicaShell,
  ToneBadge,
  TopBar,
  ViewTabs,
} from "../../replica";
import { VIEW_STAGE_COMPACT, VIEW_STAGE_SIZE } from "../views-shared/data";
import {
  type CenterId,
  DOWN,
  initialScheduleState,
  type JobTone,
  NOW,
  SCHEDULE_CENTERS,
  SCHEDULE_DAYS,
  type ScheduleAction,
  type ScheduleState,
  scheduleReducer,
} from "./state";

const WEEK = ["wed", "thu", "fri", "sat", "sun", "mon", "tue"] as const;
/** Wednesday, October 14, 2026: the same "today" as the other views. */
const FIRST_DATE = 14;
const isWeekend = (day: number) => day === 3 || day === 4;

const TONE: Record<JobTone, string> = {
  progress: "var(--status-started)",
  ready: "var(--status-unstarted)",
  waiting: "var(--status-backlog)",
};

/** The app's stripes for a work center that is out. */
const STRIPES =
  "repeating-linear-gradient(-45deg, color-mix(in srgb, var(--status-started) 34%, transparent) 0 2px, transparent 2px 9px)";

/**
 * The machine schedule: work orders on the work centers that do them. A
 * machine stops, and planning again moves its jobs, and the ones that wait
 * for them, to when it is back.
 */
export function createScheduleViewScene(): DemoScene<
  ScheduleState,
  ScheduleAction
> {
  return {
    id: "viewSchedule",
    initialState: initialScheduleState,
    reducer: scheduleReducer,
    script: [
      step.wait(1100),
      step.set({ type: "down" }),
      step.wait(1500),
      step.click("schedule-plan-again", { type: "replan" }),
      step.wait(3000),
    ],
    render: (props) => <ScheduleView {...props} />,
  };
}

function ScheduleView({
  state,
  dispatch,
  compact,
}: SceneRenderProps<ScheduleState, ScheduleAction>) {
  const demo = useLandingCopy().demo;
  const copy = demo.schedule;
  // A phone shows the first four days; the rest is off to the side.
  const days = compact ? 4 : SCHEDULE_DAYS;
  const percent = (value: number) => `${(value / days) * 100}%`;
  const stale = state.down && !state.replanned;
  const centerNames: Record<CenterId, string> = {
    ...demo.plant.centers.names,
    ...copy.names,
  };
  const rail = compact ? "w-32" : "w-52";

  return (
    <ReplicaShell
      rail={
        compact ? undefined : (
          <IconRail
            active="scheduling"
            user={demo.people.adam.name}
            inboxCount={2}
            plant
          />
        )
      }
    >
      <TopBar
        compact={compact}
        place={
          <>
            <CalendarRange
              aria-hidden
              className="size-4 shrink-0 text-(--area-scheduling)"
            />
            <span className="truncate">{copy.place}</span>
          </>
        }
        actions={
          <button
            type="button"
            data-demo="schedule-plan-again"
            onClick={() => dispatch({ type: "replan" })}
            className="inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-input bg-popover px-2.5 font-medium text-foreground text-xs shadow-xs/5 outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-input/32"
          >
            <RefreshCw aria-hidden className="size-3.5 opacity-80" />
            {copy.planAgain}
          </button>
        }
      />
      <ViewTabs
        active="timeline"
        tabs={[
          { id: "timeline", label: copy.tabs.timeline, icon: ChartGantt },
          { id: "board", label: copy.tabs.board, icon: Columns3 },
          { id: "staffing", label: copy.tabs.staffing, icon: Users },
          { id: "capacity", label: copy.tabs.capacity, icon: ChartColumn },
        ]}
      />
      <p
        className={cn(
          "flex h-10 shrink-0 items-center gap-2 border-border/80 border-b px-4 text-xs",
          stale ? "text-warning-foreground" : "text-muted-foreground",
        )}
      >
        {stale && <TriangleAlert aria-hidden className="size-3.5" />}
        {stale ? copy.changed : copy.planned}
      </p>

      <div className="flex h-11 shrink-0 border-border border-b text-xs">
        <span
          className={cn(
            "flex shrink-0 items-center border-border border-r px-4 font-medium text-muted-foreground",
            rail,
          )}
        >
          <span className="truncate">{copy.centers}</span>
        </span>
        <div className="flex min-w-0 flex-1">
          {WEEK.slice(0, days).map((day, index) => (
            <span
              key={day}
              className={cn(
                "flex min-w-0 flex-1 items-center justify-center gap-1.5 border-border/70 border-r text-muted-foreground",
                isWeekend(index) && "bg-(--weekend-tint)",
              )}
            >
              {demo.viewCalendar.weekdays[day]}
              <span
                className={cn(
                  "flex h-5 min-w-5 items-center justify-center rounded-full px-1 font-medium tabular-nums",
                  index === 0
                    ? "bg-(--today) text-background"
                    : "text-foreground",
                )}
              >
                {FIRST_DATE + index}
              </span>
            </span>
          ))}
        </div>
      </div>

      <ul className="flex min-h-0 flex-1 flex-col">
        {SCHEDULE_CENTERS.map((center) => {
          const out = state.down && center === DOWN.center;
          return (
            <li
              key={center}
              data-demo={`schedule-row-${center}`}
              className="flex min-h-0 flex-1 border-border/70 border-b"
            >
              <span
                className={cn(
                  "flex shrink-0 flex-col items-start justify-center gap-1 border-border border-r px-4",
                  rail,
                )}
              >
                <span className="max-w-full truncate font-medium text-foreground text-sm">
                  {centerNames[center]}
                </span>
                {out && (
                  <ToneBadge tone="error" icon={Wrench}>
                    {demo.plant.centers.states.down}
                  </ToneBadge>
                )}
              </span>
              <div className="relative min-w-0 flex-1 overflow-hidden">
                <span aria-hidden className="absolute inset-0 flex">
                  {WEEK.slice(0, days).map((day, index) => (
                    <span
                      key={day}
                      className={cn(
                        "h-full flex-1 border-border/60 border-r",
                        isWeekend(index) && "bg-(--weekend-tint)",
                      )}
                    />
                  ))}
                </span>
                <span
                  aria-hidden
                  className="absolute inset-y-0 w-0.5 bg-(--today)"
                  style={{ left: percent(NOW) }}
                />
                {center === DOWN.center && (
                  <span
                    className={cn(
                      "absolute inset-y-1.5 flex items-end overflow-hidden rounded-md border border-(--status-started)/50 px-2 pb-1 font-medium text-[11px] text-warning-foreground transition-opacity duration-500 motion-reduce:transition-none",
                      out ? "opacity-100" : "opacity-0",
                    )}
                    aria-hidden={!out}
                    style={{
                      left: percent(DOWN.start),
                      width: percent(DOWN.end - DOWN.start),
                      backgroundImage: STRIPES,
                    }}
                  >
                    <span className="truncate rounded bg-background/85 px-1">
                      {copy.down}
                    </span>
                  </span>
                )}
                {state.jobs
                  .filter((item) => item.center === center)
                  .map((item) => (
                    <span
                      key={item.id}
                      className="absolute top-1/2 flex h-9 -translate-y-1/2 items-center overflow-hidden rounded-lg border px-2 font-medium text-foreground text-xs shadow-xs/5 transition-[left] duration-700 ease-out motion-reduce:transition-none"
                      style={{
                        left: percent(item.start),
                        width: percent(item.end - item.start),
                        borderColor: `color-mix(in srgb, ${TONE[item.tone]} 55%, transparent)`,
                        backgroundColor: `color-mix(in srgb, ${TONE[item.tone]} 14%, var(--card))`,
                        boxShadow: `inset 0 -3px 0 ${TONE[item.tone]}`,
                      }}
                    >
                      <span className="truncate">
                        {item.order} {copy.jobs[item.kind]}
                      </span>
                    </span>
                  ))}
              </div>
            </li>
          );
        })}
      </ul>

      <div className="flex h-10 shrink-0 items-center gap-4 px-4 text-muted-foreground text-xs">
        {(["ready", "progress", "waiting"] as const).map((tone) => (
          <span key={tone} className="inline-flex items-center gap-1.5">
            <span
              aria-hidden
              className="h-1.5 w-4 rounded-full"
              style={{ backgroundColor: TONE[tone] }}
            />
            {copy.legend[tone]}
          </span>
        ))}
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden
            className="h-3 w-4 rounded-sm border border-border bg-(--weekend-tint)"
          />
          {copy.legend.closed}
        </span>
      </div>
    </ReplicaShell>
  );
}

/** The machine schedule scene, ready to drop into a page. */
export function ScheduleViewDemo({ className }: { className?: string }) {
  const copy = useLandingCopy().scenes.viewSchedule;
  const scene = useMemo(() => createScheduleViewScene(), []);
  return (
    <DemoStage
      scene={scene}
      caption={copy.caption}
      description={copy.description}
      size={VIEW_STAGE_SIZE}
      compactSize={VIEW_STAGE_COMPACT}
      className={className}
    />
  );
}
