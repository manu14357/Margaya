import { useTranslation } from "react-i18next";
import { useDay } from "@/components/purchasing/quote-ui";
import type { Absence, Overtime } from "@/fetchers/people/people";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { addDays, daysBetween, weekdayOf } from "@/lib/schedule/zoned";
import { PersonLine, useAbsenceKindLabels } from "./people-ui";

type Person = Absence["person"];
type Row = { person: Person; absences: Absence[]; overtime: Overtime[] };

/** One row per person who is away or works longer, by name. */
export function absenceRows(
  absences: readonly Absence[],
  overtime: readonly Overtime[],
): Row[] {
  const rows = new Map<string, Row>();
  const rowOf = (person: Person) => {
    const row = rows.get(person.id) ?? { person, absences: [], overtime: [] };
    rows.set(person.id, row);
    return row;
  };
  for (const one of absences) rowOf(one.person).absences.push(one);
  for (const one of overtime) rowOf(one.person).overtime.push(one);
  return [...rows.values()].sort((a, b) =>
    a.person.name.localeCompare(b.person.name),
  );
}

const NAME = "sticky start-0 z-10 bg-card";

/** A month: people down, days across. Scrolls sideways where it is narrow. */
export function AbsenceCalendar({
  from,
  to,
  today,
  absences,
  overtime,
  onOpen,
}: {
  from: string;
  to: string;
  today: string;
  absences: readonly Absence[];
  overtime: readonly Overtime[];
  onOpen: (absence: Absence) => void;
}) {
  const { t } = useTranslation();
  const dayText = useDay();
  const kinds = useAbsenceKindLabels();
  const count = daysBetween(from, to) + 1;
  const days = Array.from({ length: count }, (_, index) =>
    addDays(from, index),
  );
  const grid = {
    gridTemplateColumns: `minmax(7.5rem, 11rem) repeat(${count}, minmax(1.75rem, 1fr))`,
  };
  const column = (day: string) =>
    Math.min(Math.max(daysBetween(from, day), 0), count - 1) + 2;
  const shade = (day: string) =>
    cn(
      [0, 6].includes(weekdayOf(day)) && "bg-muted/50",
      day === today && "bg-primary/10",
    );
  const background = days.map((day, index) => (
    <span
      key={day}
      aria-hidden
      className={cn("border-border/40 border-s", shade(day))}
      style={{ gridColumn: index + 2 }}
    />
  ));

  return (
    <section
      aria-label={t("people:absences.calendar")}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: scrolls sideways by keyboard
      tabIndex={0}
      className="overflow-x-auto border-border/50 border-b outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <div className="min-w-max">
        <div
          aria-hidden
          className="grid border-border border-b text-center text-[11px] text-muted-foreground"
          style={grid}
        >
          <span className={NAME} />
          {days.map((day) => (
            <span
              key={day}
              className={cn(
                "flex flex-col border-border/40 border-s py-1 leading-4",
                shade(day),
                day === today && "font-semibold text-foreground",
              )}
            >
              <span>
                {formatDate(`${day}T00:00:00Z`, {
                  weekday: "narrow",
                  timeZone: "UTC",
                })}
              </span>
              <span className="tabular-nums">{Number(day.slice(8))}</span>
            </span>
          ))}
        </div>
        <ul className="divide-y divide-border/50">
          {absenceRows(absences, overtime).map((row) => (
            <li
              key={row.person.id}
              className="relative grid min-h-10 grid-flow-row-dense items-center"
              style={grid}
            >
              <div aria-hidden className="absolute inset-0 grid" style={grid}>
                {background}
              </div>
              <span
                className={cn(
                  NAME,
                  "flex h-full min-w-0 items-center px-3 py-1.5 font-medium text-[13px] sm:px-4",
                )}
                style={{ gridColumn: 1, gridRow: 1 }}
              >
                <PersonLine person={row.person} />
              </span>
              {row.absences.map((absence) => {
                const what = absence.kind
                  ? kinds[absence.kind]
                  : t("people:absences.away");
                const when =
                  absence.startsOn === absence.endsOn
                    ? dayText(absence.startsOn)
                    : t("people:absences.range", {
                        from: dayText(absence.startsOn),
                        to: dayText(absence.endsOn),
                      });
                const part =
                  absence.hours !== null &&
                  t("people:absences.hoursADay", { count: absence.hours });
                const label = [what, when, part].filter(Boolean).join(", ");
                const bar = cn(
                  "z-[1] mx-0.5 flex h-6 min-w-0 items-center overflow-hidden rounded-sm px-1.5 text-start font-medium text-[11px]",
                  absence.hours === null
                    ? "bg-info/15 text-info-foreground"
                    : "border border-info/50 border-dashed bg-card text-info-foreground",
                );
                const style = {
                  gridColumn: `${column(absence.startsOn)} / ${column(absence.endsOn) + 1}`,
                };
                const short =
                  absence.startsOn === absence.endsOn && absence.hours === null
                    ? null
                    : absence.hours === null
                      ? what
                      : part;
                return absence.editable ? (
                  <button
                    key={absence.id}
                    type="button"
                    title={label}
                    aria-label={label}
                    className={cn(
                      bar,
                      "cursor-pointer outline-none hover:bg-info/25 focus-visible:ring-2 focus-visible:ring-ring",
                    )}
                    style={style}
                    onClick={() => onOpen(absence)}
                  >
                    <span className="truncate">{short}</span>
                  </button>
                ) : (
                  <span
                    key={absence.id}
                    title={label}
                    className={bar}
                    style={style}
                  >
                    <span className="sr-only">{label}</span>
                    <span aria-hidden className="truncate">
                      {short}
                    </span>
                  </span>
                );
              })}
              {row.overtime.map((extra) => {
                const label = t("people:absences.overtime.on", {
                  date: dayText(extra.day),
                  workCenter: extra.workCenter.name,
                });
                return (
                  <span
                    key={extra.id}
                    title={label}
                    className="z-[1] mx-0.5 flex h-6 items-center justify-center rounded-sm bg-warning/15 font-medium text-[11px] text-warning-foreground tabular-nums"
                    style={{ gridColumn: column(extra.day) }}
                  >
                    <span className="sr-only">{label}</span>
                    <span aria-hidden>
                      {extra.hours === null ? "+" : `+${extra.hours}`}
                    </span>
                  </span>
                );
              })}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
