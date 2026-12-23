import { Plus } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { timeRefusalMessage } from "@/components/costing/time-refusal";
import {
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import TaskPickerDialog, {
  type PickerGroup,
} from "@/components/task/task-picker-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { TimeWeek } from "@/fetchers/people/time-weeks";
import { useTimeWeekMutations } from "@/hooks/mutations/people/use-time-week-mutations";
import useCreateTimeEntry from "@/hooks/mutations/time-entry/use-create-time-entry";
import useGlobalSearch from "@/hooks/queries/search/use-global-search";
import { readHours, typeHours } from "@/lib/hours";
import { fromZonedInput } from "@/lib/schedule/zoned";
import { formatTaskKey } from "@/lib/task-key";
import { toast } from "@/lib/toast";
import { dayText, useHours, useHoursFigure, weekText } from "./hours-ui";

const SEARCH_DEBOUNCE_MS = 250;
const DAY_START = "09:00";

type PickedTask = { id: string; title: string };

/** Logs time on a day of the week that is open, for what nobody timed. */
export function AddWeekTime({
  workspaceId,
  week,
  task,
}: {
  workspaceId: string;
  week: TimeWeek;
  /** Set on a task's own row; else it is picked first. */
  task?: PickedTask;
}) {
  const { t } = useTranslation();
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<PickedTask | null>(null);
  return (
    <>
      <Button
        size="xs"
        variant="outline"
        onClick={() => (task ? setPicked(task) : setPicking(true))}
      >
        <Plus aria-hidden />
        {t("people:weeks.actions.add")}
      </Button>
      {!task && (
        <TaskSearch
          workspaceId={workspaceId}
          open={picking}
          onOpenChange={setPicking}
          onPick={(next) => {
            setPicking(false);
            setPicked(next);
          }}
        />
      )}
      <AddTimeDialog
        week={week}
        task={picked}
        onClose={() => setPicked(null)}
      />
    </>
  );
}

function TaskSearch({
  workspaceId,
  open,
  onOpenChange,
  onPick,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (task: PickedTask) => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    if (open) return;
    setQuery("");
    setDebounced("");
  }, [open]);
  useEffect(() => {
    const timer = setTimeout(
      () => setDebounced(query.trim()),
      SEARCH_DEBOUNCE_MS,
    );
    return () => clearTimeout(timer);
  }, [query]);
  const search = useGlobalSearch({
    q: open ? debounced : "",
    type: "tasks",
    workspaceId,
    limit: 20,
  });
  const groups = useMemo<PickerGroup[]>(
    () => [
      {
        value: "tasks",
        label: t("records:tasks.results"),
        items: (search.data?.results ?? [])
          .filter((hit) => hit.type === "task")
          .map((hit) => {
            const key = formatTaskKey(hit.projectSlug ?? "", hit.taskNumber);
            return {
              id: hit.id,
              key,
              title: hit.title,
              projectId: hit.projectId ?? "",
              projectName: hit.projectName,
              label: `${key} ${hit.title}`,
              status: hit.status ?? "",
              hint: hit.projectName,
            };
          }),
      },
    ],
    [search.data, t],
  );
  const searching = debounced !== query.trim() || search.isFetching;
  const status = !query.trim()
    ? t("records:tasks.typeToSearch")
    : search.isError && !searching
      ? t("records:tasks.searchError")
      : searching
        ? t("records:tasks.searching")
        : null;
  return (
    <TaskPickerDialog
      open={open}
      onOpenChange={onOpenChange}
      query={query}
      onQueryChange={setQuery}
      placeholder={t("people:weeks.add.search")}
      groups={groups}
      status={status}
      onPick={onPick}
    />
  );
}

function AddTimeDialog({
  week,
  task,
  onClose,
}: {
  week: TimeWeek;
  task: PickedTask | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const create = useCreateTimeEntry();
  // Time is written down once it was worked.
  const days = week.days.filter(({ day }) => day <= week.today);
  const latest = days.at(-1)?.day ?? week.weekStart;
  const [day, setDay] = useState(latest);
  const [start, setStart] = useState(DAY_START);
  const [duration, setDuration] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only on opening
  useEffect(() => {
    if (!task) return;
    setDay(latest);
    setStart(DAY_START);
    setDuration("");
    setNote("");
    setError(null);
  }, [task]);

  const seconds = readHours(duration);
  const from = fromZonedInput(`${day}T${start}`, week.timeZone);
  const save = async () => {
    if (!task || !from || !seconds) return;
    setError(null);
    try {
      await create.mutateAsync({
        taskId: task.id,
        startTime: from,
        endTime: new Date(Date.parse(from) + seconds * 1000).toISOString(),
        description: note.trim() || undefined,
      });
      toast.success(t("tasks:timeTracking.logged"));
      onClose();
    } catch (caught) {
      setError(
        timeRefusalMessage(t, caught) ??
          errorText(caught, t("tasks:timeTracking.logError")),
      );
    }
  };

  return (
    <FormDialog
      open={task !== null}
      onOpenChange={(next) => !next && onClose()}
      title={t("people:weeks.add.title")}
      description={task?.title}
      submitLabel={t("tasks:timeTracking.submit")}
      submitDisabled={!from || !seconds}
      pending={create.isPending}
      error={error}
      onSubmit={() => void save()}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <FormField id={`${id}-day`} label={t("people:weeks.add.day")}>
          <OptionSelect
            id={`${id}-day`}
            value={day}
            onChange={(next) => next && setDay(next)}
            options={days.map((one) => ({
              value: one.day,
              label: dayText(one.day),
            }))}
          />
        </FormField>
        <FormField id={`${id}-start`} label={t("tasks:timeTracking.editStart")}>
          <Input
            id={`${id}-start`}
            type="time"
            value={start}
            onChange={(event) => setStart(event.target.value)}
          />
        </FormField>
        <FormField
          id={`${id}-duration`}
          label={t("tasks:timeTracking.duration")}
        >
          <Input
            id={`${id}-duration`}
            autoFocus
            autoComplete="off"
            placeholder={t("tasks:timeTracking.durationPlaceholder")}
            value={duration}
            onChange={(event) => setDuration(event.target.value)}
          />
        </FormField>
      </div>
      <FormField id={`${id}-note`} label={t("tasks:timeTracking.note")}>
        <Input
          id={`${id}-note`}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** Hands a week in, with what it comes to and a word for whoever signs it. */
export function SubmitWeekDialog({
  workspaceId,
  week,
  open,
  onClose,
}: {
  workspaceId: string;
  week: TimeWeek;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const figure = useHoursFigure();
  const id = useId();
  const { submit } = useTimeWeekMutations(workspaceId);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setNote("");
    setError(null);
  }, [open]);
  const save = async () => {
    setError(null);
    try {
      await submit.mutateAsync({
        weekStart: week.weekStart,
        note: orNull(note),
      });
      toast.success(t("people:weeks.submitted"));
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("people:hours.failed")));
    }
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={t("people:weeks.submit.title", {
        week: weekText(week.weekStart),
      })}
      description={t("people:weeks.submit.description")}
      submitLabel={t("people:weeks.actions.submit")}
      pending={submit.isPending}
      error={error}
      onSubmit={() => void save()}
    >
      <p className="text-sm">
        {t("people:weeks.submit.total", {
          logged: figure(week.seconds),
          planned: figure(week.plannedSeconds),
        })}
      </p>
      <FormField id={id} label={t("people:weeks.submit.note")}>
        <Textarea
          id={id}
          rows={3}
          maxLength={1000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

export type CorrectTarget = {
  id: string;
  taskId: string;
  title: string;
  day: string;
  /** What it comes to now, with earlier corrections. */
  seconds: number;
};

/** Adds a correction to an approved entry, which itself never changes. */
export function CorrectEntryDialog({
  workspaceId,
  target,
  onClose,
}: {
  workspaceId: string;
  target: CorrectTarget | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const hours = useHours();
  const id = useId();
  const { correct } = useTimeWeekMutations(workspaceId);
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!target) return;
    setValue(typeHours(target.seconds));
    setReason("");
    setError(null);
  }, [target]);
  const seconds = readHours(value);
  const difference = target && seconds !== null ? seconds - target.seconds : 0;
  const changes = Math.abs(difference) >= 60;
  const save = async () => {
    if (!target || seconds === null) return;
    setError(null);
    try {
      await correct.mutateAsync({
        timeEntryId: target.id,
        taskId: target.taskId,
        seconds,
        reason: reason.trim(),
      });
      toast.success(t("people:weeks.corrected"));
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("people:hours.failed")));
    }
  };
  return (
    <FormDialog
      open={target !== null}
      onOpenChange={(next) => !next && onClose()}
      title={t("people:weeks.correct.title")}
      description={
        target
          ? t("people:weeks.correct.description", {
              task: target.title,
              day: target.day,
              hours: hours(target.seconds),
            })
          : undefined
      }
      submitLabel={t("people:hours.save")}
      submitDisabled={seconds === null || !changes || !reason.trim()}
      pending={correct.isPending}
      error={error}
      onSubmit={() => void save()}
    >
      <FormField
        id={`${id}-hours`}
        label={t("people:weeks.correct.hours")}
        hint={
          changes
            ? t("people:weeks.correct.change", {
                change: `${difference > 0 ? "+" : ""}${hours(difference)}`,
              })
            : t("people:weeks.correct.hint")
        }
      >
        <Input
          id={`${id}-hours`}
          autoFocus
          autoComplete="off"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      </FormField>
      <FormField id={`${id}-reason`} label={t("people:hours.reason")}>
        <Input
          id={`${id}-reason`}
          maxLength={500}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}
