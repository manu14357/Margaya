import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { SitePicker } from "@/components/inventory/pickers";
import {
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type {
  Department,
  PersonField,
  Shift,
  WorkCenterShifts,
} from "@/fetchers/people/people";
import { usePeopleSetupMutations } from "@/hooks/mutations/people/use-people-mutations";
import { formatDate } from "@/lib/format";
import { shiftSpanText } from "@/lib/hours";
import { toast } from "@/lib/toast";
import { DepartmentPicker, MemberPicker } from "./person-picker";

type Close = { workspaceId: string; onClose: () => void };

function useSave(onClose: () => void) {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const run = async (save: () => Promise<unknown>) => {
    setError(null);
    try {
      await save();
      toast.success(t("people:settings.saved"));
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("people:settings.failed")));
    }
  };
  return { error, run };
}

export function DepartmentDialog({
  workspaceId,
  department,
  onClose,
}: Close & { department: Department | null }) {
  const { t } = useTranslation();
  const id = useId();
  const { saveDepartment } = usePeopleSetupMutations(workspaceId);
  const { error, run } = useSave(onClose);
  const [form, setForm] = useState({
    name: department?.name ?? "",
    parentId: department?.parentId ?? null,
    leadId: department?.lead?.id ?? null,
  });
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={
        department
          ? t("people:settings.departments.edit")
          : t("people:settings.departments.add")
      }
      submitLabel={t("people:settings.save")}
      submitDisabled={!form.name.trim()}
      pending={saveDepartment.isPending}
      error={error}
      onSubmit={() =>
        void run(() =>
          saveDepartment.mutateAsync({
            id: department?.id ?? null,
            name: form.name.trim(),
            parentId: form.parentId,
            leadId: form.leadId,
          }),
        )
      }
    >
      <FormField id={`${id}-name`} label={t("people:settings.name")}>
        <Input
          id={`${id}-name`}
          autoFocus
          required
          maxLength={120}
          value={form.name}
          onChange={(event) =>
            setForm((before) => ({ ...before, name: event.target.value }))
          }
        />
      </FormField>
      <FormField
        id={`${id}-parent`}
        label={t("people:settings.departments.parent")}
      >
        <DepartmentPicker
          id={`${id}-parent`}
          workspaceId={workspaceId}
          noneLabel={t("people:settings.departments.top")}
          excludeIds={department ? [department.id] : []}
          value={form.parentId}
          onChange={(parentId) =>
            setForm((before) => ({ ...before, parentId }))
          }
        />
      </FormField>
      <FormField
        id={`${id}-lead`}
        label={t("people:settings.departments.lead")}
        hint={t("people:settings.departments.leadHint")}
      >
        <MemberPicker
          id={`${id}-lead`}
          workspaceId={workspaceId}
          noneLabel={t("people:people.none")}
          value={form.leadId}
          onChange={(leadId) => setForm((before) => ({ ...before, leadId }))}
        />
      </FormField>
    </FormDialog>
  );
}

const FIELD_TYPES = ["text", "number", "date", "select", "boolean"] as const;

export function useFieldTypeLabels(): Record<PersonField["type"], string> {
  const { t } = useTranslation();
  return {
    text: t("people:settings.fields.types.text"),
    number: t("people:settings.fields.types.number"),
    date: t("people:settings.fields.types.date"),
    select: t("people:settings.fields.types.select"),
    boolean: t("people:settings.fields.types.boolean"),
  };
}

export function FieldDialog({
  workspaceId,
  field,
  onClose,
}: Close & { field: PersonField | null }) {
  const { t } = useTranslation();
  const id = useId();
  const types = useFieldTypeLabels();
  const { saveField } = usePeopleSetupMutations(workspaceId);
  const { error, run } = useSave(onClose);
  const [form, setForm] = useState({
    label: field?.label ?? "",
    type: field?.type ?? ("text" as PersonField["type"]),
    options: field?.options.join("\n") ?? "",
    isPrivate: field?.isPrivate ?? false,
    selfEditable: field?.selfEditable ?? false,
  });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((before) => ({ ...before, [key]: value }));
  const options = form.options
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={
        field
          ? t("people:settings.fields.edit")
          : t("people:settings.fields.add")
      }
      submitLabel={t("people:settings.save")}
      submitDisabled={
        !form.label.trim() || (form.type === "select" && options.length === 0)
      }
      pending={saveField.isPending}
      error={error}
      onSubmit={() =>
        void run(() =>
          saveField.mutateAsync({
            id: field?.id ?? null,
            label: form.label.trim(),
            type: form.type,
            ...(form.type === "select" && { options }),
            isPrivate: form.isPrivate,
            selfEditable: form.isPrivate ? false : form.selfEditable,
          }),
        )
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id={`${id}-label`} label={t("people:settings.name")}>
          <Input
            id={`${id}-label`}
            autoFocus
            required
            maxLength={120}
            value={form.label}
            onChange={(event) => set("label", event.target.value)}
          />
        </FormField>
        <FormField id={`${id}-type`} label={t("people:settings.fields.type")}>
          <OptionSelect
            id={`${id}-type`}
            disabled={field !== null}
            value={form.type}
            onChange={(value) =>
              value && set("type", value as PersonField["type"])
            }
            options={FIELD_TYPES.map((type) => ({
              value: type,
              label: types[type],
            }))}
          />
        </FormField>
      </div>
      {form.type === "select" && (
        <FormField
          id={`${id}-options`}
          label={t("people:settings.fields.options")}
          hint={t("people:settings.fields.optionsHint")}
        >
          <Textarea
            id={`${id}-options`}
            rows={4}
            value={form.options}
            onChange={(event) => set("options", event.target.value)}
          />
        </FormField>
      )}
      <SwitchRow
        id={`${id}-private`}
        label={t("people:settings.fields.private")}
        hint={t("people:settings.fields.privateHint")}
        checked={form.isPrivate}
        onChange={(on) => set("isPrivate", on)}
      />
      {!form.isPrivate && (
        <SwitchRow
          id={`${id}-own`}
          label={t("people:settings.fields.own")}
          hint={t("people:settings.fields.ownHint")}
          checked={form.selfEditable}
          onChange={(on) => set("selfEditable", on)}
        />
      )}
    </FormDialog>
  );
}

function SwitchRow({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0 space-y-0.5">
        <Label htmlFor={id}>{label}</Label>
        <p className="text-muted-foreground text-xs">{hint}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

/** Monday first; the API counts from Sunday (0). */
const WEEK = [1, 2, 3, 4, 5, 6, 0] as const;
// 2023-01-01 was a Sunday.
const weekdayName = (day: number, width: "short" | "long") =>
  formatDate(`2023-01-0${day + 1}T00:00:00Z`, {
    weekday: width,
    timeZone: "UTC",
  });

export const shiftDays = (days: readonly number[]) =>
  days.length === 7
    ? null
    : WEEK.filter((day) => days.includes(day))
        .map((day) => weekdayName(day, "short"))
        .join(", ");

export function ShiftDialog({
  workspaceId,
  shift,
  onClose,
}: Close & { shift: Shift | null }) {
  const { t } = useTranslation();
  const id = useId();
  const { saveShift } = usePeopleSetupMutations(workspaceId);
  const { error, run } = useSave(onClose);
  const [form, setForm] = useState({
    name: shift?.name ?? "",
    siteId: shift?.site?.id ?? null,
    startTime: shift?.startTime ?? "06:00",
    endTime: shift?.endTime ?? "14:00",
    breakMinutes: String(shift?.breakMinutes ?? 30),
    days: shift?.days ?? [1, 2, 3, 4, 5],
  });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((before) => ({ ...before, [key]: value }));
  const breakMinutes = Number(form.breakMinutes || 0);
  const overnight = form.endTime <= form.startTime;
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={
        shift
          ? t("people:settings.shifts.edit")
          : t("people:settings.shifts.add")
      }
      submitLabel={t("people:settings.save")}
      submitDisabled={
        !form.name.trim() ||
        form.days.length === 0 ||
        !Number.isInteger(breakMinutes) ||
        breakMinutes < 0
      }
      pending={saveShift.isPending}
      error={error}
      onSubmit={() =>
        void run(() =>
          saveShift.mutateAsync({
            id: shift?.id ?? null,
            name: form.name.trim(),
            siteId: form.siteId,
            startTime: form.startTime,
            endTime: form.endTime,
            breakMinutes,
            days: form.days,
          }),
        )
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id={`${id}-name`} label={t("people:settings.name")}>
          <Input
            id={`${id}-name`}
            autoFocus
            required
            maxLength={120}
            value={form.name}
            placeholder={t("people:settings.shifts.namePlaceholder")}
            onChange={(event) => set("name", event.target.value)}
          />
        </FormField>
        <FormField id={`${id}-site`} label={t("people:people.fields.site")}>
          <SitePicker
            id={`${id}-site`}
            workspaceId={workspaceId}
            noneLabel={t("people:settings.shifts.everySite")}
            value={form.siteId}
            onChange={(siteId) => set("siteId", siteId)}
          />
        </FormField>
        <FormField id={`${id}-start`} label={t("people:settings.shifts.start")}>
          <Input
            id={`${id}-start`}
            type="time"
            required
            value={form.startTime}
            onChange={(event) => set("startTime", event.target.value)}
          />
        </FormField>
        <FormField
          id={`${id}-end`}
          label={t("people:settings.shifts.end")}
          hint={overnight ? t("people:settings.shifts.overnight") : undefined}
        >
          <Input
            id={`${id}-end`}
            type="time"
            required
            value={form.endTime}
            onChange={(event) => set("endTime", event.target.value)}
          />
        </FormField>
        <FormField id={`${id}-break`} label={t("people:settings.shifts.break")}>
          <Input
            id={`${id}-break`}
            type="number"
            inputMode="numeric"
            min={0}
            max={720}
            value={form.breakMinutes}
            onChange={(event) => set("breakMinutes", event.target.value)}
          />
        </FormField>
      </div>
      <fieldset className="space-y-2">
        <legend className="font-medium text-sm">
          {t("people:settings.shifts.days")}
        </legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {WEEK.map((day) => (
            <label
              key={day}
              htmlFor={`${id}-day-${day}`}
              className="flex min-h-8 cursor-pointer items-center gap-2 text-sm"
            >
              <Checkbox
                id={`${id}-day-${day}`}
                checked={form.days.includes(day)}
                onCheckedChange={(on) =>
                  set(
                    "days",
                    on
                      ? [...form.days.filter((one) => one !== day), day].sort()
                      : form.days.filter((one) => one !== day),
                  )
                }
              />
              {weekdayName(day, "short")}
            </label>
          ))}
        </div>
      </fieldset>
    </FormDialog>
  );
}

/** Which shifts a work center runs; none ticked: every shift of its site. */
export function WorkCenterShiftsDialog({
  workspaceId,
  center,
  shifts,
  onClose,
}: Close & { center: WorkCenterShifts; shifts: readonly Shift[] }) {
  const { t } = useTranslation();
  const id = useId();
  const { setWorkCenterShifts } = usePeopleSetupMutations(workspaceId);
  const { error, run } = useSave(onClose);
  const [chosen, setChosen] = useState<string[]>(center.shiftIds);
  const usable = shifts.filter(
    (shift) =>
      (shift.active &&
        (!shift.site || !center.site || shift.site.id === center.site.id)) ||
      chosen.includes(shift.id),
  );
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={center.name}
      description={t("people:settings.workCenters.hint")}
      submitLabel={t("people:settings.save")}
      pending={setWorkCenterShifts.isPending}
      error={error}
      onSubmit={() =>
        void run(() =>
          setWorkCenterShifts.mutateAsync({
            workCenterId: center.id,
            shiftIds: chosen,
          }),
        )
      }
    >
      <fieldset className="space-y-1">
        <legend className="sr-only">{t("people:settings.shifts.title")}</legend>
        {usable.map((shift) => (
          <label
            key={shift.id}
            htmlFor={`${id}-${shift.id}`}
            className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded px-2 py-1 hover:bg-accent/60"
          >
            <Checkbox
              id={`${id}-${shift.id}`}
              checked={chosen.includes(shift.id)}
              onCheckedChange={(on) =>
                setChosen((before) =>
                  on
                    ? [...before.filter((one) => one !== shift.id), shift.id]
                    : before.filter((one) => one !== shift.id),
                )
              }
            />
            <span className="min-w-0 flex-1 truncate text-sm">
              {shift.name}
            </span>
            <span className="text-muted-foreground text-xs tabular-nums">
              {shiftSpanText(shift.startTime, shift.endTime)}
            </span>
          </label>
        ))}
      </fieldset>
    </FormDialog>
  );
}
