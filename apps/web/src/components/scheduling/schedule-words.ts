import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type {
  Deadline,
  HoursSource,
  PlanDelay,
  StaffingWarning,
  StaleReason,
} from "@/fetchers/scheduling/schedule";
import { formatDate } from "@/lib/format";
import { dayOf, weekdayOf } from "@/lib/schedule/zoned";

// The schedule stores codes; these are their words, and its times in the
// plan's own zone.

const asDay = (day: string) => new Date(`${day}T00:00:00Z`);

/** Dates and times as people at the site read them. */
export function useScheduleFormat(timeZone: string) {
  const { i18n } = useTranslation();
  return useMemo(() => {
    const locale = i18n.resolvedLanguage;
    const thisYear = dayOf(Date.now(), timeZone).slice(0, 4);
    const year = (day: string) =>
      day.startsWith(thisYear) ? {} : { year: "numeric" as const };
    return {
      /** "Mon, Dec 14, 2:30 PM" */
      when: (iso: string | number) =>
        formatDate(
          iso,
          {
            weekday: "short",
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
            ...year(dayOf(new Date(iso).getTime(), timeZone)),
            timeZone,
          },
          locale,
        ),
      /** "2:30 PM" */
      time: (iso: string | number) =>
        formatDate(
          iso,
          { hour: "numeric", minute: "2-digit", timeZone },
          locale,
        ),
      /** "2 PM", for an axis. */
      hour: (instant: number) =>
        formatDate(instant, { hour: "numeric", timeZone }, locale),
      /** "Dec 14" for a calendar day. */
      day: (day: string) =>
        formatDate(
          asDay(day),
          { month: "short", day: "numeric", ...year(day), timeZone: "UTC" },
          locale,
        ),
      /** "Dec 14", where the year is said beside it. */
      dayShort: (day: string) =>
        formatDate(
          asDay(day),
          { month: "short", day: "numeric", timeZone: "UTC" },
          locale,
        ),
      /** "Mon, Dec 14" */
      weekday: (day: string) =>
        formatDate(
          asDay(day),
          {
            weekday: "short",
            month: "short",
            day: "numeric",
            ...year(day),
            timeZone: "UTC",
          },
          locale,
        ),
      /** "Mon" */
      weekdayName: (day: string) =>
        formatDate(asDay(day), { weekday: "short", timeZone: "UTC" }, locale),
      /** "Mon, Tue, Wed", from 0 for Sunday. */
      weekdays: (days: readonly number[]) =>
        days
          .map((weekday) =>
            // 2023-01-01 was a Sunday.
            formatDate(
              asDay(`2023-01-0${weekday + 1}`),
              { weekday: "short", timeZone: "UTC" },
              locale,
            ),
          )
          .join(", "),
      /** "14" */
      dayNumber: (day: string) =>
        formatDate(asDay(day), { day: "numeric", timeZone: "UTC" }, locale),
      /** "December 2026" */
      month: (day: string) =>
        formatDate(
          asDay(day),
          { month: "long", year: "numeric", timeZone: "UTC" },
          locale,
        ),
      /** The day an instant falls on: "Dec 14". */
      dayOfInstant: (iso: string | number) => {
        const day = dayOf(new Date(iso).getTime(), timeZone);
        return formatDate(
          asDay(day),
          { month: "short", day: "numeric", ...year(day), timeZone: "UTC" },
          locale,
        );
      },
    };
  }, [i18n.resolvedLanguage, timeZone]);
}

export type ScheduleFormat = ReturnType<typeof useScheduleFormat>;

export const isWeekend = (day: string) => [0, 6].includes(weekdayOf(day));

/** Why an operation can't start earlier, as one sentence. */
export function useDescribeDelay(format: Pick<ScheduleFormat, "when">) {
  const { t } = useTranslation();
  return (delay: PlanDelay, orderId?: string): string => {
    const until = delay.until ? format.when(delay.until) : null;
    const workCenter =
      delay.workCenter?.name ?? t("scheduling:reasons.theWorkCenter");
    const order =
      delay.order && delay.order.id !== orderId ? delay.order.number : null;
    const operation = delay.operation?.name ?? null;
    switch (delay.code) {
      case "queued_behind":
        if (order && until) {
          return t("scheduling:reasons.delay.behindOrder", {
            workCenter,
            order,
            until,
          });
        }
        return delay.count
          ? t("scheduling:reasons.delay.behindCount", {
              workCenter,
              count: delay.count,
            })
          : t("scheduling:reasons.delay.behind", { workCenter });
      case "waits_for_operation":
        if (!operation) return t("scheduling:reasons.delay.earlierWork");
        if (order) {
          return until
            ? t("scheduling:reasons.delay.otherOrderUntil", {
                order,
                operation,
                until,
              })
            : t("scheduling:reasons.delay.otherOrder", { order, operation });
        }
        return until
          ? t("scheduling:reasons.delay.operationUntil", { operation, until })
          : t("scheduling:reasons.delay.operation", { operation });
      case "no_operator":
        return until
          ? t("scheduling:reasons.delay.noOperatorUntil", {
              workCenter,
              until,
            })
          : t("scheduling:reasons.delay.noOperator", { workCenter });
      case "closed":
        return until
          ? t("scheduling:reasons.delay.closedUntil", { workCenter, until })
          : t("scheduling:reasons.delay.closed", { workCenter });
      case "maintenance":
        return until
          ? t("scheduling:reasons.delay.maintenanceUntil", {
              workCenter,
              until,
            })
          : t("scheduling:reasons.delay.maintenance", { workCenter });
      case "too_little_time":
        return t("scheduling:reasons.delay.tooLittleTime");
      case "no_work_center":
        return t("scheduling:reasons.delay.noWorkCenter");
      case "beyond_horizon":
        return t("scheduling:reasons.delay.beyondHorizon");
      case "start_date":
        return until
          ? t("scheduling:reasons.delay.startDateUntil", { until })
          : t("scheduling:reasons.delay.startDate");
      case "pinned":
        return t("scheduling:reasons.delay.pinned");
      case "waits_for_material":
        return until
          ? t("scheduling:reasons.delay.materialUntil", { until })
          : t("scheduling:reasons.delay.material");
    }
  };
}

/** Which rule gives a work center its hours. */
export function useHoursSourceLabels(): Record<HoursSource, string> {
  const { t } = useTranslation();
  return {
    always_on: t("scheduling:reasons.hours.always_on"),
    own_shifts: t("scheduling:reasons.hours.own_shifts"),
    site_shifts: t("scheduling:reasons.hours.site_shifts"),
    site_calendar: t("scheduling:reasons.hours.site_calendar"),
    workspace: t("scheduling:reasons.hours.workspace"),
  };
}

/** What changed since the plan was made. */
export function useStaleReasonLabels(): Record<StaleReason, string> {
  const { t } = useTranslation();
  return {
    order: t("scheduling:reasons.stale.order"),
    progress: t("scheduling:reasons.stale.progress"),
    calendar: t("scheduling:reasons.stale.calendar"),
    people: t("scheduling:reasons.stale.people"),
    maintenance: t("scheduling:reasons.stale.maintenance"),
    machine: t("scheduling:reasons.stale.machine"),
    material: t("scheduling:reasons.stale.material"),
    settings: t("scheduling:reasons.stale.settings"),
  };
}

export function useStaffingWarningLabels(): Record<StaffingWarning, string> {
  const { t } = useTranslation();
  return {
    away: t("scheduling:reasons.staffing.away"),
    no_skill: t("scheduling:reasons.staffing.no_skill"),
    other_shift: t("scheduling:reasons.staffing.other_shift"),
    too_many_hours: t("scheduling:reasons.staffing.too_many_hours"),
    closed_day: t("scheduling:reasons.staffing.closed_day"),
  };
}

export const DEADLINES = ["hard", "soft", "asap", "none"] as const;

export function useDeadlineLabels(): Record<Deadline, string> {
  const { t } = useTranslation();
  return {
    none: t("scheduling:reasons.deadline.none"),
    asap: t("scheduling:reasons.deadline.asap"),
    soft: t("scheduling:reasons.deadline.soft"),
    hard: t("scheduling:reasons.deadline.hard"),
  };
}
