import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, CircleAlert, Factory } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  EmptyState,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/toggle";
import { useSites } from "@/hooks/queries/site/use-sites";
import { cn } from "@/lib/cn";

// The parts every tab of the schedule shares.

const MINUTE_MS = 60_000;

/** The time, moving every minute. */
export function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * The zone the plan is read in. Its first answer brings it; until then the
 * browser's, which is the same for most people. Call the second with each
 * answer.
 */
export function usePlanZone(): [string, (fromAnswer?: string) => void] {
  const [zone, setZone] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  );
  const take = useCallback((fromAnswer?: string) => {
    if (fromAnswer) setZone(fromAnswer);
  }, []);
  return [zone, take];
}

/** What is typed in the search box; the address follows a moment later. */
export function useSearchText(
  value: string | undefined,
  onChange: (q: string) => void,
): [string, (text: string) => void] {
  const [text, setText] = useState(value ?? "");
  useEffect(() => setText(value ?? ""), [value]);
  useEffect(() => {
    const q = text.trim();
    if (q === (value ?? "")) return;
    const timer = setTimeout(() => onChange(q), 250);
    return () => clearTimeout(timer);
  }, [text, value, onChange]);
  return [text, setText];
}

/** Earlier, today, later, and the days that are shown. */
export function PeriodNav({
  label,
  onPrevious,
  onToday,
  onNext,
}: {
  label: string;
  onPrevious: () => void;
  onToday: () => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  const step = (
    name: string,
    icon: React.ReactNode,
    onClick: () => void,
  ): React.ReactNode => (
    <Button
      variant="outline"
      size="icon-xs"
      className="touch-manipulation"
      aria-label={name}
      title={name}
      onClick={onClick}
    >
      {icon}
    </Button>
  );
  return (
    <div className="flex min-w-0 items-center gap-2">
      {/* The wider gap on touch keeps the hit areas from overlapping. */}
      <div className="flex shrink-0 items-center gap-1 pointer-coarse:gap-4">
        {step(t("scheduling:parts.previous"), <ChevronLeft />, onPrevious)}
        <Button
          variant="outline"
          size="xs"
          className="touch-manipulation"
          onClick={onToday}
        >
          {t("scheduling:parts.today")}
        </Button>
        {step(t("scheduling:parts.next"), <ChevronRight />, onNext)}
      </div>
      <span
        aria-live="polite"
        className="min-w-0 truncate font-medium text-xs tabular-nums"
        data-slot="schedule-period"
      >
        {label}
      </span>
    </div>
  );
}

/** Only where there is more than one site to choose from. */
export function SiteFilter({
  workspaceId,
  value,
  onChange,
}: {
  workspaceId: string;
  value: string | undefined;
  onChange: (siteId: string) => void;
}) {
  const { t } = useTranslation();
  const { data: sites } = useSites(workspaceId);
  if ((sites?.length ?? 0) < 2 && !value) return null;
  return (
    <OptionSelect
      size="sm"
      label={t("scheduling:parts.site")}
      noneLabel={t("scheduling:parts.anySite")}
      value={value ?? null}
      onChange={(next) => onChange(next ?? "")}
      options={(sites ?? []).map(({ id, name }) => ({
        value: id,
        label: name,
      }))}
    />
  );
}

/** Late orders only, with how many there are. */
export function LateToggle({
  count,
  pressed,
  onChange,
}: {
  count: number;
  pressed: boolean;
  onChange: (pressed: boolean) => void;
}) {
  const { t } = useTranslation();
  if (count === 0 && !pressed) return null;
  return (
    <Toggle
      size="sm"
      pressed={pressed}
      onPressedChange={onChange}
      className="h-6 gap-1 px-2 text-xs"
    >
      <CircleAlert
        aria-hidden
        className="size-3.5 text-destructive-foreground"
      />
      {t("scheduling:timeline.late", { count })}
    </Toggle>
  );
}

/** "Finish Dec 18", red with an icon when that is after the due date. */
export function ProjectedFinish({
  date,
  late,
  short = false,
}: {
  /** Written out already. */
  date: string;
  late: boolean;
  /** The date alone, where the column is narrow. */
  short?: boolean;
}) {
  const { t } = useTranslation();
  const words = late
    ? t("scheduling:parts.finishLate", { date })
    : t("scheduling:parts.finish", { date });
  return (
    <span
      title={short ? words : undefined}
      className={cn(
        "inline-flex items-center gap-1",
        late && "text-destructive-foreground",
      )}
    >
      {late && <CircleAlert aria-hidden className="size-3.5 shrink-0" />}
      {short ? (
        <>
          <span aria-hidden>{date}</span>
          <span className="sr-only">{words}</span>
        </>
      ) : (
        words
      )}
    </span>
  );
}

/** Every tab needs somewhere to put work. */
export function NoWorkCenters({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  return (
    <EmptyState
      icon={<Factory aria-hidden />}
      title={t("scheduling:timeline.noCenters.title")}
      description={t("scheduling:timeline.noCenters.description")}
      action={
        <Button
          variant="outline"
          size="sm"
          render={
            <Link
              to="/dashboard/workspace/$workspaceId/maintenance"
              params={{ workspaceId }}
              search={{ tab: "workCenters" }}
            />
          }
        >
          {t("scheduling:timeline.noCenters.action")}
        </Button>
      }
    />
  );
}
