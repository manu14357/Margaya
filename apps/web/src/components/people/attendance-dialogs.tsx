import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  type AttendanceEntry,
  exportAttendance,
  type HoursHistory,
} from "@/fetchers/people/attendance";
import { useAttendanceMutations } from "@/hooks/mutations/people/use-attendance-mutations";
import {
  useAttendanceHistory,
  useAttendanceNow,
} from "@/hooks/queries/people/use-attendance";
import { saveFile } from "@/lib/save-file";
import { addDays, fromZonedInput, toZonedInput } from "@/lib/schedule/zoned";
import { toast } from "@/lib/toast";
import { dayAndClockText, HistoryList } from "./hours-ui";

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * Corrects one entry, or writes one for a day somebody couldn't clock. Times
 * are typed where the person works. The old ones stay in the history.
 */
export function HoursDialog({
  workspaceId,
  userId,
  target,
  onClose,
}: {
  workspaceId: string;
  /** The reader: hours they add are their own until they pick somebody. */
  userId: string | undefined;
  target: AttendanceEntry | "new" | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { add, correct } = useAttendanceMutations(workspaceId);
  const now = useAttendanceNow(workspaceId);
  const entry = target === "new" ? null : target;
  const [personId, setPersonId] = useState<string | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const people = now.data?.people ?? [];
  const chosen = people.find(({ person }) => person.id === personId);
  const timeZone = entry?.timeZone ?? chosen?.timeZone ?? browserZone();
  const startFrom = entry ? toZonedInput(entry.clockIn, entry.timeZone) : "";
  const startTo = entry ? toZonedInput(entry.clockOut, entry.timeZone) : "";

  // biome-ignore lint/correctness/useExhaustiveDependencies: only on opening
  useEffect(() => {
    if (!target) return;
    setPersonId(entry?.person.id ?? userId ?? null);
    setFrom(startFrom);
    setTo(startTo);
    setNote(entry?.note ?? "");
    setReason("");
    setError(null);
  }, [target]);

  const clockIn = fromZonedInput(from, timeZone);
  const clockOut = fromZonedInput(to, timeZone);
  const wrongOrder = !!clockIn && !!clockOut && clockOut <= clockIn;
  const ready =
    !!personId &&
    !!clockIn &&
    (!!clockOut || (!!entry && !entry.clockOut)) &&
    !wrongOrder &&
    !!reason.trim();

  const save = async () => {
    if (!clockIn || !personId) return;
    setError(null);
    try {
      if (entry) {
        await correct.mutateAsync({
          id: entry.id,
          // A field left as it was keeps its seconds.
          ...(from === startFrom ? {} : { clockIn }),
          ...(to === startTo || !clockOut ? {} : { clockOut }),
          ...(orNull(note) === entry.note ? {} : { note: orNull(note) }),
          reason: reason.trim(),
        });
        toast.success(t("people:attendance.corrected"));
      } else if (clockOut) {
        await add.mutateAsync({
          userId: personId,
          clockIn,
          clockOut,
          note: orNull(note),
          reason: reason.trim(),
        });
        toast.success(t("people:attendance.added"));
      }
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("people:hours.failed")));
    }
  };

  return (
    <FormDialog
      open={target !== null}
      onOpenChange={(next) => !next && onClose()}
      title={
        entry
          ? t("people:attendance.correct.title", { name: entry.person.name })
          : t("people:attendance.add.title")
      }
      description={
        entry
          ? t("people:attendance.correct.description")
          : t("people:attendance.add.description")
      }
      submitLabel={t("people:hours.save")}
      submitDisabled={!ready}
      pending={add.isPending || correct.isPending}
      error={
        error ?? (wrongOrder ? t("people:attendance.add.wrongOrder") : null)
      }
      onSubmit={() => void save()}
    >
      {!entry && people.length > 1 && (
        <FormField id={`${id}-who`} label={t("people:hours.person")}>
          <OptionSelect
            id={`${id}-who`}
            value={personId}
            onChange={setPersonId}
            options={people.map(({ person }) => ({
              value: person.id,
              label: person.name,
            }))}
          />
        </FormField>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={`${id}-from`}
          label={t("people:attendance.columns.in")}
          hint={
            timeZone === browserZone()
              ? undefined
              : t("people:attendance.add.zone", { zone: timeZone })
          }
        >
          <Input
            id={`${id}-from`}
            type="datetime-local"
            value={from}
            onChange={(event) => {
              const next = event.target.value;
              setFrom(next);
              // Most stretches end on the day they began.
              if (!to && next) setTo(next);
            }}
          />
        </FormField>
        <FormField id={`${id}-to`} label={t("people:attendance.columns.out")}>
          <Input
            id={`${id}-to`}
            type="datetime-local"
            value={to}
            min={from || undefined}
            onChange={(event) => setTo(event.target.value)}
          />
        </FormField>
      </div>
      <FormField id={`${id}-reason`} label={t("people:hours.reason")}>
        <Input
          id={`${id}-reason`}
          maxLength={500}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
      <FormField id={`${id}-note`} label={t("people:clock.note")}>
        <Input
          id={`${id}-note`}
          maxLength={500}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** The CSV of some days; payroll rarely asks for exactly one week. */
export function ExportHoursDialog({
  workspaceId,
  open,
  weekStart,
  filters,
  onClose,
}: {
  workspaceId: string;
  open: boolean;
  weekStart: string;
  filters: { userId?: string; departmentId?: string };
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [from, setFrom] = useState(weekStart);
  const [to, setTo] = useState(addDays(weekStart, 6));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setFrom(weekStart);
    setTo(addDays(weekStart, 6));
    setError(null);
  }, [open, weekStart]);
  const download = async () => {
    setPending(true);
    setError(null);
    try {
      const file = await exportAttendance(workspaceId, {
        from,
        to,
        ...filters,
      });
      saveFile(file.blob, file.fileName);
      if (file.truncated) toast.info(t("people:attendance.truncated"));
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("people:attendance.exportFailed")));
    } finally {
      setPending(false);
    }
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={t("people:attendance.actions.export")}
      description={t("people:attendance.exportDescription")}
      submitLabel={t("people:attendance.download")}
      submitDisabled={!from || !to || to < from}
      pending={pending}
      error={error}
      onSubmit={() => void download()}
    >
      <div className="grid grid-cols-2 gap-4">
        <FormField id={`${id}-from`} label={t("people:hours.from")}>
          <Input
            id={`${id}-from`}
            type="date"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
        </FormField>
        <FormField id={`${id}-to`} label={t("people:hours.to")}>
          <Input
            id={`${id}-to`}
            type="date"
            value={to}
            min={from || undefined}
            onChange={(event) => setTo(event.target.value)}
          />
        </FormField>
      </div>
    </FormDialog>
  );
}

/** Every change of one entry: the old times, the new ones, who and why. */
export function EntryHistoryDialog({
  workspaceId,
  entry,
  onClose,
}: {
  workspaceId: string;
  entry: AttendanceEntry | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const query = useAttendanceHistory(workspaceId, entry?.id ?? null);
  const titles: Record<string, string> = {
    added: t("people:attendance.history.added"),
    corrected: t("people:attendance.history.corrected"),
    voided: t("people:attendance.history.voided"),
    restored: t("people:attendance.history.restored"),
    reviewed: t("people:attendance.history.reviewed"),
    forgotten_closed: t("people:attendance.history.forgotten_closed"),
  };
  const fields: Record<string, string> = {
    clockIn: t("people:attendance.columns.in"),
    clockOut: t("people:attendance.columns.out"),
    note: t("people:clock.note"),
  };
  const show = (field: string, value: unknown) => {
    if (typeof value !== "string" || !value) return "–";
    return field === "note" || !entry
      ? value
      : dayAndClockText(value, entry.timeZone);
  };
  const describe = (event: HoursHistory[number]) => ({
    title: titles[event.action] ?? event.action,
    details: Object.entries(event.changes).flatMap(([field, change]) =>
      fields[field] && change
        ? [
            t("people:hours.change", {
              field: fields[field],
              from: show(field, change.from),
              to: show(field, change.to),
              interpolation: { escapeValue: false },
            }),
          ]
        : [],
    ),
  });
  return (
    <Dialog open={entry !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("people:hours.history")}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <HistoryList query={query} describe={describe} />
        </DialogPanel>
      </DialogContent>
    </Dialog>
  );
}
