import { ChevronLeft, ChevronRight } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  FILTER_SELECT,
  LoadError,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { PersonAvatar } from "@/components/module/module-people";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type { HoursHistory } from "@/fetchers/people/attendance";
import { useDepartments } from "@/hooks/queries/people/use-people";
import { cn } from "@/lib/cn";
import { formatDate, formatDateTime } from "@/lib/format";
import { thisMonday } from "@/lib/hours";
import { addDays } from "@/lib/schedule/zoned";
import { formatLoggedTime } from "@/lib/time-entry/format";

// What the clock, the attendance lists and the weeks share.

/** "7h 30m"; below zero with a minus; nothing is a dash. */
export function useHours() {
  const { t } = useTranslation();
  return (seconds: number) => {
    if (Math.abs(seconds) < 60 && seconds !== 0) return t("people:hours.less");
    if (seconds === 0) return "–";
    const text = formatLoggedTime(Math.abs(seconds), t);
    return seconds < 0 ? `−${text}` : text;
  };
}

/** As a figure or in a sentence, zero reads as zero, not as a dash. */
export function useHoursFigure() {
  const { t } = useTranslation();
  const hours = useHours();
  return (seconds: number) =>
    seconds === 0
      ? t("tasks:timeTracking.hours", { hours: 0 })
      : hours(seconds);
}

/** A calendar day, which belongs to no time zone. */
export const dayText = (
  day: string,
  options: Intl.DateTimeFormatOptions = {
    weekday: "short",
    month: "short",
    day: "numeric",
  },
) => formatDate(`${day}T00:00:00Z`, { ...options, timeZone: "UTC" });

/** A time of day where the person works, not where the reader sits. */
export const clockText = (at: string, timeZone: string) =>
  formatDate(at, { hour: "2-digit", minute: "2-digit", timeZone });

export const dayAndClockText = (at: string, timeZone: string) =>
  formatDate(at, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });

export const weekText = (monday: string) =>
  `${dayText(monday, { month: "short", day: "numeric" })} – ${dayText(
    addDays(monday, 6),
    { month: "short", day: "numeric", year: "numeric" },
  )}`;

/** One week back, one forward, and back to this one. */
export function WeekNav({
  weekStart,
  onChange,
}: {
  weekStart: string;
  onChange: (weekStart: string) => void;
}) {
  const { t } = useTranslation();
  const current = thisMonday();
  return (
    <fieldset className="flex min-w-0 items-center gap-1">
      <legend className="sr-only">{t("people:hours.week")}</legend>
      <Button
        variant="outline"
        size="icon-xs"
        aria-label={t("people:hours.previousWeek")}
        title={t("people:hours.previousWeek")}
        onClick={() => onChange(addDays(weekStart, -7))}
      >
        <ChevronLeft aria-hidden className="rtl:rotate-180" />
      </Button>
      <span
        aria-live="polite"
        className="whitespace-nowrap px-1 font-medium text-xs tabular-nums"
      >
        {weekText(weekStart)}
      </span>
      <Button
        variant="outline"
        size="icon-xs"
        aria-label={t("people:hours.nextWeek")}
        title={t("people:hours.nextWeek")}
        disabled={weekStart >= current}
        onClick={() => onChange(addDays(weekStart, 7))}
      >
        <ChevronRight aria-hidden className="rtl:rotate-180" />
      </Button>
      {weekStart !== current && (
        <Button variant="ghost" size="xs" onClick={() => onChange(current)}>
          {t("people:hours.thisWeek")}
        </Button>
      )}
    </fieldset>
  );
}

type PersonLike = { name: string; image: string | null };

export function PersonName({
  person,
  className,
}: {
  person: PersonLike;
  className?: string;
}) {
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      <PersonAvatar person={person} className="size-6 shrink-0" />
      <span className="min-w-0 truncate font-medium text-[13px]">
        {person.name}
      </span>
    </span>
  );
}

/** Everyone, or the people of one department and those below it. */
export function DepartmentFilter({
  workspaceId,
  value,
  onChange,
}: {
  workspaceId: string;
  value: string | undefined;
  onChange: (departmentId: string) => void;
}) {
  const { t } = useTranslation();
  const { data: departments = [] } = useDepartments(workspaceId);
  if (departments.length === 0) return null;
  return (
    <OptionSelect
      label={t("people:hours.department")}
      value={value ?? null}
      onChange={(next) => onChange(next ?? "")}
      noneLabel={t("people:hours.allDepartments")}
      options={departments.map(({ id, name }) => ({ value: id, label: name }))}
      className={FILTER_SELECT}
      size="sm"
    />
  );
}

/** One number with what it is, for the strip above a week. */
export function Figure({
  label,
  value,
  tone,
}: {
  label: string;
  value: ReactNode;
  tone?: "warning";
}) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-muted-foreground text-xs">{label}</dt>
      <dd
        className={cn(
          "font-semibold text-base tabular-nums",
          tone === "warning" && "text-warning-foreground",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

export const FIGURES =
  "grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4 rounded-lg border border-border bg-card p-3 sm:p-4";

/** Asks why before something that stays in the history. */
export function ReasonDialog({
  open,
  title,
  description,
  label,
  submitLabel,
  destructive,
  pending,
  onClose,
  onSubmit,
}: {
  open: boolean;
  title: string;
  description: string;
  label?: string;
  submitLabel: string;
  destructive?: boolean;
  pending: boolean;
  onClose: () => void;
  onSubmit: (reason: string) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setReason("");
    setError(null);
    onClose();
  };
  const submit = async () => {
    setError(null);
    try {
      await onSubmit(reason.trim());
      close();
    } catch (caught) {
      setError(errorText(caught, t("people:hours.failed")));
    }
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => !next && close()}
      title={title}
      description={description}
      submitLabel={submitLabel}
      submitDisabled={!reason.trim()}
      destructive={destructive}
      pending={pending}
      error={error}
      onSubmit={() => void submit()}
    >
      <FormField id={id} label={label ?? t("people:hours.reason")}>
        <Textarea
          id={id}
          autoFocus
          required
          rows={3}
          maxLength={500}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** What happened, who did it, when and why; newest first. */
export function HistoryList({
  query,
  describe,
}: {
  query: {
    data?: HoursHistory;
    isError: boolean;
    refetch: () => unknown;
  };
  describe: (event: HoursHistory[number]) => {
    title: string;
    details?: string[];
  };
}) {
  const { t } = useTranslation();
  if (query.isError) return <LoadError onRetry={() => void query.refetch()} />;
  if (!query.data) return <Skeleton className="h-16 w-full" />;
  if (query.data.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        {t("people:hours.noHistory")}
      </p>
    );
  }
  return (
    <ol className="flex flex-col gap-3">
      {query.data.map((event) => {
        const { title, details = [] } = describe(event);
        return (
          <li key={event.id} className="min-w-0 text-sm">
            <p className="break-words">
              <span className="font-medium">{title}</span>{" "}
              <span className="text-muted-foreground text-xs">
                {event.actor?.name ? `${event.actor.name} · ` : ""}
                <time dateTime={event.at}>{formatDateTime(event.at)}</time>
              </span>
            </p>
            {details.map((line) => (
              <p key={line} className="text-muted-foreground text-xs">
                {line}
              </p>
            ))}
            {event.reason && (
              <p className="mt-0.5 break-words text-xs">
                {t("people:hours.because", { reason: event.reason })}
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
