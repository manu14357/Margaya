import { Clock, LogIn, LogOut, MessageSquarePlus } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type Notice,
  NoticeBar,
  PRIMARY_BUTTON,
} from "@/components/inventory/scan-floor";
import { errorText } from "@/components/maintenance/maintenance-common";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Clock as ClockState } from "@/fetchers/people/attendance";
import { useClockMutation } from "@/hooks/mutations/people/use-attendance-mutations";
import { cn } from "@/lib/cn";
import { minutesOfDay, shiftTimeText } from "@/lib/hours";
import {
  dayOf,
  fromZonedInput,
  instantAt,
  toZonedInput,
} from "@/lib/schedule/zoned";
import { clockText, dayAndClockText, useHours } from "./hours-ui";

const MINUTE = 60_000;

/** The time on this device, moved to the server's clock; it ticks. */
function useServerClock(serverNow: string) {
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setOffset(Date.parse(serverNow) - Date.now());
    setNow(Date.now());
  }, [serverNow]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, []);
  return now + offset;
}

/**
 * When the shift somebody came in for was over: the first time the clock
 * showed its end after they came.
 */
export function shiftEndAfter(
  clockIn: string,
  endTime: string,
  timeZone: string,
): number {
  const from = Date.parse(clockIn);
  const [hour = 0, minute = 0] = endTime.split(":").map(Number);
  const end = hour * 60 + minute;
  const later = end <= minutesOfDay(from, timeZone) ? 24 * 60 : 0;
  return instantAt(dayOf(from, timeZone), end + later, timeZone);
}

/** One big button: in, or out. A forgotten clock-out is asked about first. */
export function ClockCard({
  workspaceId,
  clock,
}: {
  workspaceId: string;
  clock: ClockState;
}) {
  const { t } = useTranslation();
  const hours = useHours();
  const id = useId();
  const now = useServerClock(clock.serverNow);
  const change = useClockMutation(workspaceId);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [left, setLeft] = useState("");
  const { open, shift, timeZone } = clock;

  const go = async (to: "in" | "out", leftAt?: string) => {
    setNotice(null);
    try {
      const after = await change.mutateAsync({
        to,
        ...(note?.trim() ? { note: note.trim() } : {}),
        ...(leftAt ? { leftAt } : {}),
      });
      setNote(null);
      setLeft("");
      setNotice({
        tone: "success",
        text:
          to === "in" && after.open
            ? t("people:clock.doneIn", {
                time: clockText(after.open.clockIn, after.timeZone),
              })
            : t("people:clock.doneOut", { hours: hours(after.today.seconds) }),
      });
    } catch (caught) {
      setNotice({
        tone: "error",
        text: errorText(caught, t("people:clock.failed")),
      });
    }
  };

  if (open?.forgotten) {
    const leftAt = fromZonedInput(left, timeZone);
    const shiftEnd =
      shift && shiftEndAfter(open.clockIn, shift.endTime, timeZone);
    const fill = (instant: number) =>
      setLeft(toZonedInput(new Date(instant).toISOString(), timeZone));
    return (
      <section
        aria-labelledby={`${id}-title`}
        className="flex flex-col gap-4 rounded-xl border border-warning/40 bg-warning/8 p-4 sm:p-6"
      >
        <div className="space-y-1">
          <h2 id={`${id}-title`} className="font-semibold text-lg">
            {t("people:clock.forgot.title")}
          </h2>
          <p className="text-sm">
            {t("people:clock.forgot.description", {
              time: dayAndClockText(open.clockIn, timeZone),
            })}
          </p>
        </div>
        <FormField
          id={`${id}-left`}
          label={t("people:clock.forgot.when")}
          hint={t("people:clock.forgot.hint")}
        >
          <Input
            id={`${id}-left`}
            type="datetime-local"
            size="lg"
            min={toZonedInput(open.clockIn, timeZone)}
            max={toZonedInput(new Date(now).toISOString(), timeZone)}
            value={left}
            onChange={(event) => setLeft(event.target.value)}
          />
        </FormField>
        <div className="flex flex-wrap gap-2">
          {shiftEnd && shiftEnd < now && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => fill(shiftEnd)}
              className="pointer-coarse:min-h-11"
            >
              {t("people:clock.forgot.shiftEnd", {
                time: shiftTimeText(shift?.endTime ?? ""),
              })}
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => fill(now)}
            className="pointer-coarse:min-h-11"
          >
            {t("people:clock.forgot.now")}
          </Button>
        </div>
        <NoticeBar notice={notice} />
        <div className="grid gap-2 sm:grid-cols-2">
          <Button
            className={PRIMARY_BUTTON}
            disabled={!leftAt}
            loading={change.isPending}
            onClick={() => leftAt && void go("in", leftAt)}
          >
            <LogIn aria-hidden className="size-5" />
            {t("people:clock.forgot.saveAndIn")}
          </Button>
          <Button
            variant="outline"
            className={PRIMARY_BUTTON}
            disabled={!leftAt || change.isPending}
            onClick={() => leftAt && void go("out", leftAt)}
          >
            {t("people:clock.forgot.save")}
          </Button>
        </div>
      </section>
    );
  }

  const since = open ? Math.max(0, now - Date.parse(open.clockIn)) : 0;
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-6"
    >
      <div className="flex flex-col items-center gap-1 py-2 text-center">
        <Badge variant={open ? "success" : "secondary"} size="lg">
          {open ? t("people:clock.in") : t("people:clock.out")}
        </Badge>
        <p
          id={`${id}-title`}
          className="font-semibold text-4xl tabular-nums tracking-tight"
        >
          {clockText(new Date(now).toISOString(), timeZone)}
        </p>
        <p className="text-muted-foreground text-sm">
          {open
            ? since < MINUTE
              ? t("people:clock.inSince", {
                  time: clockText(open.clockIn, timeZone),
                })
              : t("people:clock.since", {
                  time: clockText(open.clockIn, timeZone),
                  hours: hours(Math.floor(since / MINUTE) * 60),
                })
            : shift
              ? t("people:clock.shift", {
                  name: shift.name,
                  from: shiftTimeText(shift.startTime),
                  to: shiftTimeText(shift.endTime),
                })
              : clock.person.name}
        </p>
      </div>
      <NoticeBar notice={notice} />
      {note === null ? (
        <Button
          variant="ghost"
          size="sm"
          className="self-center text-muted-foreground pointer-coarse:min-h-11"
          onClick={() => setNote("")}
        >
          <MessageSquarePlus aria-hidden />
          {t("people:clock.addNote")}
        </Button>
      ) : (
        <FormField id={`${id}-note`} label={t("people:clock.note")}>
          <Input
            id={`${id}-note`}
            autoFocus
            maxLength={500}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </FormField>
      )}
      <Button
        className={cn(PRIMARY_BUTTON, "h-16 sm:h-16")}
        variant={open ? "outline" : "default"}
        loading={change.isPending}
        onClick={() => void go(open ? "out" : "in")}
      >
        {open ? (
          <LogOut aria-hidden className="size-5" />
        ) : (
          <Clock aria-hidden className="size-5" />
        )}
        {open ? t("people:clock.clockOut") : t("people:clock.clockIn")}
      </Button>
    </section>
  );
}
