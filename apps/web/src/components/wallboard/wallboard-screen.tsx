import { CloudOff, MonitorX, Wrench } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { MachineLine } from "@/components/maintenance/machine-state";
import PageTitle from "@/components/page-title";
import type {
  WallboardScreen as ScreenData,
  WallboardSlideContent,
} from "@/fetchers/wallboard/wallboards";
import {
  isGoneError,
  useWallboardScreen,
  useWallboardSlide,
} from "@/hooks/queries/wallboard/use-wallboards";
import { useIsOnline } from "@/hooks/use-is-online";
import { cn } from "@/lib/cn";
import {
  calendarDays,
  dayIn,
  dwellMs,
  followSlide,
  formatClock,
  formatTileValue,
  nextPosition,
} from "@/lib/wallboard/rotation";
import { useWrappedRows } from "./fit-rows";
import { MaintenanceSlide } from "./maintenance-slide";
import { ScheduleSlide } from "./schedule-slide";

// The wall screen: read-only, no interaction needed. It rotates through the
// slides, reloads the summary every 30 seconds and each slide while it shows,
// keeps the last data while offline and comes back on its own.

type Slide = ScreenData["slides"][number];
type Group = WallboardSlideContent["groups"][number];
type ScreenTask = Group["tasks"][number];

const SLIDE_REFRESH_MS = 30_000;

/** Which slide shows now; advances after its dwell time. */
export function useSlideRotation(slides: readonly Slide[]) {
  // The shown slide and where it was, so a changed list keeps showing it.
  const [shown, setShown] = useState<{
    index: number | null;
    position: number;
  }>({ index: null, position: 0 });
  const position = followSlide(slides, shown.index, shown.position);
  const current = slides[position];
  const slidesRef = useRef(slides);
  slidesRef.current = slides;

  // Keyed on plain values: a refetch hands over a new list, and restarting
  // the timer on each one would hold a long slide forever.
  const count = slides.length;
  const dwell = dwellMs(current);
  useEffect(() => {
    if (count < 2) return;
    const timer = window.setTimeout(() => {
      const next = nextPosition(position, count);
      setShown({
        index: slidesRef.current[next]?.index ?? null,
        position: next,
      });
    }, dwell);
    return () => window.clearTimeout(timer);
  }, [position, count, dwell]);

  return { position, current };
}

/**
 * The wallboard's own theme, whatever the device's: the page's tokens live
 * on <html>, so it sets the class there while the screen is open.
 */
function useScreenTheme(theme: "dark" | "light" | undefined) {
  useEffect(() => {
    if (!theme) return;
    const root = document.documentElement;
    const hadDark = root.classList.contains("dark");
    const hadLight = root.classList.contains("light");
    root.classList.toggle("dark", theme === "dark");
    root.classList.toggle("light", theme === "light");
    return () => {
      root.classList.toggle("dark", hadDark);
      root.classList.toggle("light", hadLight);
    };
  }, [theme]);
}

function useNow(stepMs = 15_000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), stepMs);
    return () => window.clearInterval(timer);
  }, [stepMs]);
  return now;
}

const STATUS_CLASS: Record<string, string> = {
  good: "border-[var(--status-completed)] text-[var(--status-completed)]",
  warn: "border-[var(--priority-high)] text-[var(--priority-high)]",
  alert: "border-destructive text-destructive",
  neutral: "border-border text-foreground",
};

function TileStatusWord({ status }: { status: string }) {
  const { t } = useTranslation();
  // Never colour alone: each coloured state is also written out.
  if (status === "good") return <>{t("wallboard:screen.status.good")}</>;
  if (status === "warn") return <>{t("wallboard:screen.status.warn")}</>;
  if (status === "alert") return <>{t("wallboard:screen.status.alert")}</>;
  return null;
}

function Tiles({
  tiles,
  locale,
}: {
  tiles: ScreenData["tiles"];
  locale: string;
}) {
  const { t } = useTranslation();
  if (tiles.length === 0) return null;
  return (
    <ul
      // Two tiles a row on phones, up to four from sm up. A wall takes five,
      // and halves more than that, to leave the slide its room.
      className="grid grid-cols-2 gap-2 sm:grid-cols-(--wallboard-tiles) lg:gap-[1vw] lg:grid-cols-(--wallboard-tiles-wide)"
      style={
        {
          "--wallboard-tiles": `repeat(${Math.min(tiles.length, 4)}, minmax(0, 1fr))`,
          "--wallboard-tiles-wide": `repeat(${tiles.length > 5 ? Math.ceil(tiles.length / 2) : tiles.length}, minmax(0, 1fr))`,
        } as CSSProperties
      }
      aria-label={t("wallboard:screen.tiles")}
    >
      {tiles.map((tile, position) => (
        <li
          // Tiles have no ids on the screen; their order is stable.
          // biome-ignore lint/suspicious/noArrayIndexKey: order is the identity
          key={position}
          className={cn(
            "flex min-w-0 flex-col rounded-xl border-4 bg-card px-[1.2vw] py-[0.8vw]",
            STATUS_CLASS[tile.status],
          )}
        >
          <span className="line-clamp-2 break-words text-[clamp(14px,1.4vw,40px)] font-medium text-muted-foreground leading-tight">
            {tile.label}
          </span>
          <span className="font-semibold tabular-nums leading-none text-[clamp(32px,4.2vw,140px)]">
            {formatTileValue(tile.value, locale)}
            {tile.unit && (
              <span className="ms-[0.4vw] text-[0.45em] font-medium">
                {tile.unit}
              </span>
            )}
          </span>
          <span className="flex flex-wrap gap-x-[1vw] text-[clamp(12px,1.1vw,32px)] text-muted-foreground">
            {tile.target !== null && (
              <span>
                {t("wallboard:screen.target", {
                  value: formatTileValue(tile.target, locale),
                })}
              </span>
            )}
            <span className="font-semibold">
              <TileStatusWord status={tile.status} />
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function usePriorityLabel() {
  const { t } = useTranslation();
  return (priority: string) => {
    switch (priority) {
      case "urgent":
        return t("wallboard:screen.priority.urgent");
      case "high":
        return t("wallboard:screen.priority.high");
      case "medium":
        return t("wallboard:screen.priority.medium");
      case "low":
        return t("wallboard:screen.priority.low");
      default:
        return t("wallboard:screen.priority.none");
    }
  };
}

function useGroupLabel(groupBy: string | null) {
  const { t } = useTranslation();
  const priority = usePriorityLabel();
  return (group: Group) => {
    if (group.name) return group.name;
    if (groupBy === "priority") return priority(group.key);
    if (groupBy === "status" && group.key === "planned") {
      return t("wallboard:screen.backlog");
    }
    if (groupBy === "group") {
      switch (group.key) {
        case "backlog":
          return t("wallboard:screen.columnGroup.backlog");
        case "unstarted":
          return t("wallboard:screen.columnGroup.unstarted");
        case "started":
          return t("wallboard:screen.columnGroup.started");
        case "completed":
          return t("wallboard:screen.columnGroup.completed");
        case "cancelled":
          return t("wallboard:screen.columnGroup.cancelled");
      }
    }
    if (group.key === "all") return t("wallboard:screen.allTasks");
    return t("wallboard:screen.noValue");
  };
}

function TaskCard({
  task,
  timeZone,
  locale,
}: {
  task: ScreenTask;
  timeZone: string;
  locale: string;
}) {
  const { t } = useTranslation();
  const priority = usePriorityLabel();
  return (
    <li
      className={cn(
        "w-full rounded-lg border-2 border-border bg-card px-[0.8vw] py-[0.5vw]",
        task.overdue && "border-destructive",
      )}
    >
      <div className="flex items-baseline gap-[0.5vw]">
        {task.key && (
          <span className="shrink-0 font-mono text-muted-foreground text-[0.8em]">
            {task.key}
          </span>
        )}
        <span className="line-clamp-2 font-medium">{task.title}</span>
      </div>
      <div className="mt-[0.3vw] flex flex-wrap items-center gap-x-[0.8vw] gap-y-[0.2vw] text-[0.75em] text-muted-foreground">
        {task.status && <span>{task.status}</span>}
        {task.priority && task.priority !== "no-priority" && (
          <span>{priority(task.priority)}</span>
        )}
        {task.dueDate && (
          <span
            className={cn(task.overdue && "font-semibold text-destructive")}
          >
            {task.overdue
              ? t("wallboard:screen.overdue", {
                  date: new Date(task.dueDate).toLocaleDateString(locale, {
                    timeZone,
                    month: "short",
                    day: "numeric",
                  }),
                })
              : new Date(task.dueDate).toLocaleDateString(locale, {
                  timeZone,
                  month: "short",
                  day: "numeric",
                })}
          </span>
        )}
        {task.assignees && task.assignees.length > 0 && (
          <span className="truncate">{task.assignees.join(", ")}</span>
        )}
        {task.labels?.map((label) => (
          <span
            key={label.name}
            className="rounded-full border border-border px-[0.4vw]"
          >
            {label.name}
          </span>
        ))}
      </div>
    </li>
  );
}

function MoreCount({ more }: { more: number }) {
  const { t } = useTranslation();
  if (more <= 0) return null;
  return (
    <p className="text-[0.75em] text-muted-foreground">
      {t("wallboard:screen.more", { count: more })}
    </p>
  );
}

function BoardColumn({
  group,
  name,
  timeZone,
  locale,
}: {
  group: Group;
  name: string;
  timeZone: string;
  locale: string;
}) {
  const list = useRef<HTMLUListElement>(null);
  // Cards the column has no room for are as hidden as those never sent.
  const wrapped = useWrappedRows(list, group.tasks);
  return (
    <section className="flex min-h-0 flex-col gap-2 overflow-hidden rounded-xl bg-muted/50 p-2 lg:gap-[0.5vw] lg:p-[0.6vw]">
      <h3 className="flex items-baseline justify-between gap-2 font-semibold">
        <span className="truncate">{name}</span>
        <span className="tabular-nums text-muted-foreground">
          {group.count}
        </span>
      </h3>
      <ul
        ref={list}
        // What doesn't fit whole wraps into a column out of sight, so no card
        // is ever cut in half.
        className="flex min-h-0 flex-1 flex-col flex-wrap content-start gap-x-8 gap-y-[0.5vw] overflow-hidden"
      >
        {group.tasks.map((task, position) => (
          <TaskCard
            // biome-ignore lint/suspicious/noArrayIndexKey: screen rows carry no ids
            key={position}
            task={task}
            timeZone={timeZone}
            locale={locale}
          />
        ))}
      </ul>
      <MoreCount more={group.count - group.tasks.length + wrapped} />
    </section>
  );
}

function BoardSlide({
  content,
  timeZone,
  locale,
}: {
  content: WallboardSlideContent;
  timeZone: string;
  locale: string;
}) {
  const label = useGroupLabel(content.groupBy);
  return (
    <div
      // Below lg the columns keep a readable width and scroll sideways;
      // a wall screen fits them all.
      className="grid h-full min-h-0 gap-2 overflow-x-auto overscroll-x-contain [--wallboard-column:15rem] lg:gap-[1vw] lg:overflow-x-hidden lg:[--wallboard-column:0px]"
      style={{
        gridTemplateColumns: `repeat(${Math.max(content.groups.length, 1)}, minmax(var(--wallboard-column), 1fr))`,
      }}
      data-slot="wallboard-columns"
    >
      {content.groups.map((group) => (
        <BoardColumn
          key={group.key}
          group={group}
          name={label(group)}
          timeZone={timeZone}
          locale={locale}
        />
      ))}
    </div>
  );
}

function ListSlide({
  content,
  timeZone,
  locale,
}: {
  content: WallboardSlideContent;
  timeZone: string;
  locale: string;
}) {
  const { t } = useTranslation();
  const label = useGroupLabel(content.groupBy);
  const priority = usePriorityLabel();
  const columns = content.columns;
  const heading: Record<string, string> = {
    key: t("wallboard:screen.columns.key"),
    status: t("wallboard:screen.columns.status"),
    priority: t("wallboard:screen.columns.priority"),
    assignee: t("wallboard:screen.columns.assignee"),
    labels: t("wallboard:screen.columns.labels"),
    startDate: t("wallboard:screen.columns.startDate"),
    dueDate: t("wallboard:screen.columns.dueDate"),
  };
  const date = (value: string | null | undefined) =>
    value
      ? new Date(value).toLocaleDateString(locale, {
          timeZone,
          month: "short",
          day: "numeric",
        })
      : "";
  const cell = (task: ScreenTask, column: string) => {
    switch (column) {
      case "key":
        return task.key ?? "";
      case "status":
        return task.status ?? "";
      case "priority":
        return task.priority && task.priority !== "no-priority"
          ? priority(task.priority)
          : "";
      case "assignee":
        return (task.assignees ?? []).join(", ");
      case "labels":
        return (task.labels ?? []).map((item) => item.name).join(", ");
      case "startDate":
        return date(task.startDate);
      case "dueDate":
        return date(task.dueDate);
      default:
        return "";
    }
  };
  return (
    <div className="h-full min-h-0 overflow-x-auto overflow-y-hidden lg:overflow-x-hidden">
      <table className="w-full min-w-[40rem] table-fixed border-collapse lg:min-w-0">
        <thead>
          <tr className="text-left text-[0.8em] text-muted-foreground">
            <th className="w-[40%] py-[0.3vw] font-medium">
              {t("wallboard:screen.columns.title")}
            </th>
            {columns.map((column) => (
              <th key={column} className="py-[0.3vw] font-medium">
                {heading[column]}
              </th>
            ))}
          </tr>
        </thead>
        {content.groups.map((group) => (
          <tbody key={group.key}>
            {content.groupBy && (
              <tr>
                <th
                  colSpan={columns.length + 1}
                  className="pt-[0.8vw] text-left font-semibold"
                >
                  {label(group)}{" "}
                  <span className="text-muted-foreground tabular-nums">
                    {group.count}
                  </span>
                </th>
              </tr>
            )}
            {group.tasks.map((task, position) => (
              <tr
                // biome-ignore lint/suspicious/noArrayIndexKey: screen rows carry no ids
                key={position}
                className={cn(
                  "border-border border-b",
                  task.overdue && "text-destructive",
                )}
              >
                <td className="truncate py-[0.35vw] pe-[0.6vw] font-medium">
                  {task.title}
                </td>
                {columns.map((column) => (
                  <td key={column} className="truncate py-[0.35vw] pe-[0.6vw]">
                    {cell(task, column)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

function CalendarSlide({
  content,
  timeZone,
  locale,
}: {
  content: WallboardSlideContent;
  timeZone: string;
  locale: string;
}) {
  const days = calendarDays(content.today, 14);
  const tasks = content.groups.flatMap((group) => group.tasks);
  const byDay = new Map<string, ScreenTask[]>();
  for (const task of tasks) {
    if (!task.dueDate) continue;
    const day = dayIn(task.dueDate, timeZone);
    byDay.set(day, [...(byDay.get(day) ?? []), task]);
  }
  return (
    <ol className="grid h-full min-h-0 min-w-[48rem] grid-cols-7 grid-rows-2 gap-2 lg:min-w-0 lg:gap-[0.6vw]">
      {days.map((day) => (
        <li
          key={day}
          className={cn(
            "flex min-h-0 flex-col overflow-hidden rounded-lg bg-muted/50 p-[0.5vw]",
            day === content.today && "ring-4 ring-primary",
          )}
        >
          <span className="font-semibold text-[0.85em]">
            {new Date(`${day}T12:00:00Z`).toLocaleDateString(locale, {
              timeZone: "UTC",
              weekday: "short",
              day: "numeric",
            })}
          </span>
          <ul className="mt-[0.3vw] flex min-h-0 flex-col gap-[0.25vw] overflow-hidden text-[0.75em]">
            {(byDay.get(day) ?? []).map((task, position) => (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: screen rows carry no ids
                key={position}
                className="truncate rounded bg-card px-[0.3vw]"
              >
                {task.key ? `${task.key} ` : ""}
                {task.title}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}

type Queue = NonNullable<WallboardSlideContent["queue"]>;

/** One operation at a work center: the order, the piece count and its day. */
function QueueRow({
  card,
  locale,
  children,
}: {
  card: Queue["running"][number] | Queue["next"][number];
  locale: string;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const day =
    card.dueDate &&
    new Date(`${card.dueDate}T12:00:00Z`).toLocaleDateString(locale, {
      timeZone: "UTC",
      month: "short",
      day: "numeric",
    });
  return (
    <li
      className={cn(
        "rounded-lg border-2 border-border bg-card px-3 py-2 lg:px-[0.8vw] lg:py-[0.5vw]",
        card.late && "border-destructive",
      )}
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate font-medium">
          {card.operation}
          <span className="text-muted-foreground"> · {card.itemName}</span>
        </span>
        <span className="shrink-0 font-semibold tabular-nums">
          {t("wallboard:screen.queue.pieces", {
            good: formatTileValue(Number(card.good), locale),
            target: formatTileValue(Number(card.target), locale),
            unit: card.unit,
          })}
        </span>
      </div>
      <div className="flex flex-wrap gap-x-3 text-[0.8em] text-muted-foreground lg:gap-x-[0.8vw]">
        <span>{card.order}</span>
        {(card.priority === "urgent" || card.priority === "high") && (
          <span className="font-semibold text-foreground">
            {card.priority === "urgent"
              ? t("wallboard:screen.priority.urgent")
              : t("wallboard:screen.priority.high")}
          </span>
        )}
        {day && (
          <span className={cn(card.late && "font-semibold text-destructive")}>
            {card.late
              ? t("wallboard:screen.queue.late", { date: day })
              : t("wallboard:screen.queue.due", { date: day })}
          </span>
        )}
        {children}
      </div>
    </li>
  );
}

/** A work center: what runs there now and what comes next. */
function QueueSlide({
  queue,
  timeZone,
  locale,
}: {
  queue: Queue;
  timeZone: string;
  locale: string;
}) {
  const { t } = useTranslation();
  const more = queue.waitingCount - queue.next.length;
  const list =
    "flex min-h-0 flex-1 flex-col gap-2 overflow-hidden lg:gap-[0.5vw]";
  const none = (text: string) => (
    <p className="text-muted-foreground">{text}</p>
  );
  return (
    <div className="flex h-full min-h-0 flex-col gap-3 lg:gap-[1vw]">
      {(queue.down || queue.maintained) && (
        <p
          className={cn(
            "flex items-center gap-2 rounded-xl border-4 px-3 py-2 font-semibold text-[1.4em]",
            queue.down
              ? "border-destructive text-destructive"
              : "border-[var(--priority-high)] text-[var(--priority-high)]",
          )}
        >
          <Wrench className="size-[1em]" aria-hidden />
          {queue.down
            ? t("wallboard:screen.queue.down")
            : t("wallboard:screen.queue.maintained")}
        </p>
      )}
      {queue.machine && (
        <MachineLine state={queue.machine.state}>
          {queue.machine.since &&
            t("wallboard:screen.queue.since", {
              time: formatClock(
                new Date(queue.machine.since),
                timeZone,
                locale,
              ),
            })}
        </MachineLine>
      )}
      <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto lg:grid-cols-2 lg:gap-[1vw] lg:overflow-hidden">
        <section className="flex min-h-0 flex-col gap-2 lg:gap-[0.5vw]">
          <h2 className="font-semibold text-[1.2em]">
            {t("wallboard:screen.queue.now")}
          </h2>
          {queue.running.length === 0
            ? none(t("wallboard:screen.queue.nothingRuns"))
            : null}
          <ul className={list}>
            {queue.running.map((card, position) => (
              <QueueRow
                // biome-ignore lint/suspicious/noArrayIndexKey: screen rows carry no ids
                key={position}
                card={card}
                locale={locale}
              >
                {card.since && (
                  <span>
                    {t("wallboard:screen.queue.since", {
                      time: formatClock(new Date(card.since), timeZone, locale),
                    })}
                  </span>
                )}
                {card.people.length > 0 && (
                  <span className="truncate">{card.people.join(", ")}</span>
                )}
              </QueueRow>
            ))}
          </ul>
        </section>
        <section className="flex min-h-0 flex-col gap-2 lg:gap-[0.5vw]">
          <h2 className="font-semibold text-[1.2em]">
            {t("wallboard:screen.queue.next")}{" "}
            <span className="text-muted-foreground tabular-nums">
              {queue.waitingCount}
            </span>
          </h2>
          {queue.next.length === 0
            ? none(t("wallboard:screen.queue.nothingNext"))
            : null}
          <ul className={list}>
            {queue.next.map((card, position) => (
              <QueueRow
                // biome-ignore lint/suspicious/noArrayIndexKey: screen rows carry no ids
                key={position}
                card={card}
                locale={locale}
              >
                {!card.ready && (
                  <span>{t("wallboard:screen.queue.waits")}</span>
                )}
              </QueueRow>
            ))}
          </ul>
          {more > 0 && (
            <p className="text-[0.75em] text-muted-foreground">
              {t("wallboard:screen.more", { count: more })}
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

function SlideBody({
  content,
  timeZone,
  locale,
}: {
  content: WallboardSlideContent;
  timeZone: string;
  locale: string;
}) {
  const { t } = useTranslation();
  if (content.queue) {
    return (
      <QueueSlide queue={content.queue} timeZone={timeZone} locale={locale} />
    );
  }
  if (content.schedule) {
    return <ScheduleSlide schedule={content.schedule} locale={locale} />;
  }
  if (content.scoreboard) {
    return (
      <MaintenanceSlide
        scoreboard={content.scoreboard}
        timeZone={timeZone}
        locale={locale}
      />
    );
  }
  if (content.totalCount === 0 && content.layout !== "board") {
    return (
      <p className="m-auto text-muted-foreground">
        {t("wallboard:screen.empty")}
      </p>
    );
  }
  if (content.layout === "board") {
    return <BoardSlide content={content} timeZone={timeZone} locale={locale} />;
  }
  if (content.layout === "calendar") {
    return (
      <div className="h-full min-h-0 overflow-x-auto overflow-y-hidden lg:overflow-x-hidden">
        <CalendarSlide content={content} timeZone={timeZone} locale={locale} />
      </div>
    );
  }
  return <ListSlide content={content} timeZone={timeZone} locale={locale} />;
}

function GoneScreen() {
  const { t } = useTranslation();
  return (
    <main className="dark flex min-h-dvh w-full flex-col items-center justify-center gap-4 bg-background p-8 text-center text-foreground">
      <MonitorX className="size-16 text-muted-foreground" aria-hidden />
      <h1 className="font-semibold text-[clamp(24px,3vw,64px)]">
        {t("wallboard:screen.goneTitle")}
      </h1>
      <p className="max-w-2xl text-[clamp(16px,1.6vw,36px)] text-muted-foreground">
        {t("wallboard:screen.goneBody")}
      </p>
    </main>
  );
}

export default function WallboardScreen({ token }: { token: string }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const online = useIsOnline();
  const screen = useWallboardScreen(token);
  const data = screen.data;
  const slides = data?.slides ?? [];
  const { position, current } = useSlideRotation(slides);
  const slide = useWallboardSlide(
    token,
    current?.index ?? null,
    SLIDE_REFRESH_MS,
  );
  const now = useNow();
  useScreenTheme(data?.theme);
  const offline =
    !online ||
    (screen.isError && !isGoneError(screen.error)) ||
    (slide.isError && !isGoneError(slide.error));
  const lastUpdated = useMemo(
    () => (screen.dataUpdatedAt ? new Date(screen.dataUpdatedAt) : null),
    [screen.dataUpdatedAt],
  );

  // A slide that went away refreshes the summary, which drops it.
  const slideGone = slide.isError && isGoneError(slide.error);
  const { refetch } = screen;
  useEffect(() => {
    if (slideGone) void refetch();
  }, [slideGone, refetch]);

  if (isGoneError(screen.error) && !screen.isFetching) return <GoneScreen />;
  if (!data) {
    return (
      <main
        className="dark flex min-h-dvh w-full items-center justify-center bg-background text-muted-foreground"
        aria-busy="true"
      >
        {screen.isError
          ? t("wallboard:screen.connecting")
          : t("wallboard:screen.loading")}
      </main>
    );
  }

  const timeZone = data.timeZone;
  return (
    <main
      className={cn(
        data.theme === "dark" && "dark",
        "flex h-dvh w-full min-w-0 flex-col gap-3 overflow-hidden bg-background p-3 text-foreground lg:gap-[1vw] lg:p-[1.5vw] text-[clamp(14px,1.25vw,40px)]",
      )}
      data-testid="wallboard-screen"
    >
      <PageTitle title={data.name} />
      <header className="flex items-center gap-3 lg:gap-[1.5vw]">
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-semibold text-[clamp(20px,2.2vw,72px)] leading-tight">
            {data.name}
          </h1>
          <p className="truncate text-muted-foreground">
            {data.project.name}
            {current && (
              <>
                {" · "}
                {current.name ??
                  (current.source === "schedule"
                    ? t("wallboard:screen.schedule.title")
                    : current.source === "maintenance"
                      ? t("wallboard:screen.scoreboard.title")
                      : t("wallboard:screen.projectBoard"))}
              </>
            )}
          </p>
        </div>
        {offline && (
          <span
            role="status"
            className="flex items-center gap-2 rounded-full border-2 border-destructive px-[0.8vw] py-[0.2vw] font-semibold text-destructive"
          >
            <CloudOff className="size-[1.2em]" aria-hidden />
            {t("wallboard:screen.offline")}
          </span>
        )}
        <div className="text-right">
          {data.showClock && (
            <p className="font-semibold tabular-nums text-[clamp(24px,3vw,96px)] leading-none">
              {formatClock(now, timeZone, locale)}
            </p>
          )}
          {lastUpdated && (
            <p className="text-muted-foreground text-[0.8em]">
              {t("wallboard:screen.updated", {
                time: formatClock(lastUpdated, timeZone, locale),
              })}
            </p>
          )}
        </div>
      </header>

      <Tiles tiles={data.tiles} locale={locale} />

      <section className="flex min-h-0 flex-1 flex-col" aria-live="off">
        {slides.length === 0 ? null : slide.data ? (
          <SlideBody content={slide.data} timeZone={timeZone} locale={locale} />
        ) : (
          <p className="m-auto text-muted-foreground">
            {t("wallboard:screen.loading")}
          </p>
        )}
      </section>

      {slides.length > 1 && (
        <footer className="flex justify-center gap-[0.5vw]">
          <span className="sr-only">
            {t("wallboard:screen.slidePosition", {
              current: position + 1,
              total: slides.length,
            })}
          </span>
          {slides.map((item, dot) => (
            <span
              key={item.index}
              aria-hidden
              className={cn(
                "h-[0.5vw] min-h-1.5 w-[2vw] rounded-full bg-muted",
                dot === position && "bg-primary",
              )}
            />
          ))}
        </footer>
      )}
    </main>
  );
}
