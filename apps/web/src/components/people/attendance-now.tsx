import { CircleAlert, UserRoundX } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  EmptyState,
  ListRowStatic,
  ListRows,
  LoadError,
  MetaLine,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import type { PersonNow } from "@/fetchers/people/attendance";
import { useAttendanceNow } from "@/hooks/queries/people/use-attendance";
import { shiftSpanText } from "@/lib/hours";
import { clockText, dayAndClockText, PersonName, useHours } from "./hours-ui";

type State = PersonNow["state"];
/** The people in first, then those somebody may wonder about. */
const ORDER: readonly State[] = [
  "forgotten",
  "in",
  "expected",
  "out",
  "away",
  "off",
];

export function useStateLabels(): Record<State, string> {
  const { t } = useTranslation();
  return {
    in: t("people:attendance.state.in"),
    forgotten: t("people:attendance.state.forgotten"),
    expected: t("people:attendance.state.expected"),
    out: t("people:attendance.state.out"),
    away: t("people:attendance.state.away"),
    off: t("people:attendance.state.off"),
  };
}

/** Who is in now, who left, who is away and who isn't here yet. */
export function AttendanceNowView({
  workspaceId,
  departmentId,
}: {
  workspaceId: string;
  departmentId: string | undefined;
}) {
  const { t } = useTranslation();
  const hours = useHours();
  const labels = useStateLabels();
  const query = useAttendanceNow(workspaceId, departmentId);

  if (query.isError && !query.data) {
    return <LoadError onRetry={() => void query.refetch()} />;
  }
  if (!query.data) return <RowsSkeleton />;
  const { people } = query.data;
  if (people.length === 0) {
    return (
      <EmptyState
        icon={<UserRoundX aria-hidden />}
        title={t("people:attendance.nobody.title")}
        description={t("people:attendance.nobody.description")}
      />
    );
  }
  return (
    <>
      {ORDER.map((state) => {
        const group = people.filter((person) => person.state === state);
        if (group.length === 0) return null;
        return (
          <section key={state} aria-label={labels[state]}>
            <h2 className="sticky top-0 z-10 flex items-center gap-2 border-border/80 border-b bg-muted/60 md:top-[47px] px-3 py-1.5 font-medium text-xs backdrop-blur sm:px-4">
              {state === "forgotten" && (
                <CircleAlert
                  aria-hidden
                  className="size-3.5 text-warning-foreground"
                />
              )}
              {labels[state]}
              <Badge variant="secondary" size="sm">
                {group.length}
              </Badge>
            </h2>
            <ListRows label={labels[state]}>
              {group.map((row) => (
                <li key={row.person.id}>
                  <ListRowStatic
                    title={<PersonName person={row.person} />}
                    meta={
                      <MetaLine
                        parts={[
                          row.since &&
                            t("people:attendance.since", {
                              time:
                                state === "forgotten"
                                  ? dayAndClockText(row.since, row.timeZone)
                                  : clockText(row.since, row.timeZone),
                            }),
                          state === "out" &&
                            row.lastOut &&
                            t("people:attendance.leftAt", {
                              time: clockText(row.lastOut, row.timeZone),
                            }),
                          row.shift &&
                            `${row.shift.name} ${shiftSpanText(row.shift.startTime, row.shift.endTime)}`,
                          row.seconds > 0 && hours(row.seconds),
                        ]}
                      />
                    }
                  />
                </li>
              ))}
            </ListRows>
          </section>
        );
      })}
    </>
  );
}
