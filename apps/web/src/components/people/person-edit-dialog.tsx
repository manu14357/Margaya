import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { SitePicker } from "@/components/inventory/pickers";
import {
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { WorkCenterOptions } from "@/components/maintenance/maintenance-pickers";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type {
  PersonDetail,
  PersonFieldValue,
  UpdatePersonInput,
} from "@/fetchers/people/people";
import { useUpdatePerson } from "@/hooks/mutations/people/use-people-mutations";
import {
  usePeopleSettings,
  useShifts,
} from "@/hooks/queries/people/use-people";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { shiftSpanText } from "@/lib/hours";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { DepartmentPicker, MemberPicker } from "./person-picker";

type Value = PersonFieldValue["value"];

/**
 * A profile. Whoever keeps people's data changes all of it; the person
 * changes their own phone number and the fields that are open to them.
 */
export function PersonEditDialog({
  workspaceId,
  person,
  onClose,
}: {
  workspaceId: string;
  person: PersonDetail;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { canReadWorkCenters } = useWorkspacePermission();
  const all = person.can.edit;
  const update = useUpdatePerson(workspaceId, person.id);
  const shifts = useShifts(workspaceId, all);
  const settings = usePeopleSettings(workspaceId);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    title: person.title ?? "",
    phone: person.phone ?? "",
    employeeNumber: person.employeeNumber ?? "",
    departmentId: person.department?.id ?? null,
    managerId: person.manager?.id ?? null,
    siteId: person.site?.id ?? null,
    shiftId: person.shift?.id ?? null,
    workCenterId: person.workCenter?.id ?? null,
    weeklyHours: person.weeklyHours ? String(Number(person.weeklyHours)) : "",
    startedOn: person.startedOn ?? "",
    privateNotes: person.privateNotes ?? "",
  });
  const fields = person.fields.filter((field) => all || field.editable);
  const [values, setValues] = useState<Record<string, Value>>(() =>
    Object.fromEntries(fields.map((field) => [field.id, field.value])),
  );
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((before) => ({ ...before, [key]: value }));

  const submit = async () => {
    setError(null);
    const changed = fields.filter(
      (field) => (values[field.id] ?? null) !== (field.value ?? null),
    );
    const input: UpdatePersonInput = {
      phone: orNull(form.phone),
      ...(changed.length > 0 && {
        fields: Object.fromEntries(
          changed.map((field) => [field.id, values[field.id] ?? null]),
        ),
      }),
      ...(all && {
        title: orNull(form.title),
        employeeNumber: orNull(form.employeeNumber),
        departmentId: form.departmentId,
        managerId: form.managerId,
        siteId: form.siteId,
        shiftId: form.shiftId,
        workCenterId: form.workCenterId,
        weeklyHours: typedDecimal(form.weeklyHours) || null,
        startedOn: form.startedOn || null,
        privateNotes: orNull(form.privateNotes),
      }),
    };
    try {
      await update.mutateAsync(input);
      toast.success(t("people:people.edit.saved"));
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("people:people.edit.failed")));
    }
  };

  const line = (key: "title" | "phone" | "employeeNumber", label: string) => (
    <FormField id={`${id}-${key}`} label={label}>
      <Input
        id={`${id}-${key}`}
        type={key === "phone" ? "tel" : "text"}
        maxLength={200}
        value={form[key]}
        onChange={(event) => set(key, event.target.value)}
      />
    </FormField>
  );
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={
        all
          ? t("people:people.edit.title", { name: person.name })
          : t("people:people.edit.ownTitle")
      }
      description={all ? undefined : t("people:people.edit.ownDescription")}
      submitLabel={t("people:people.edit.save")}
      pending={update.isPending}
      error={error}
      className="sm:max-w-2xl"
      onSubmit={() => void submit()}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {all && line("title", t("people:people.fields.title"))}
        {line("phone", t("people:people.fields.phone"))}
        {all && (
          <>
            <FormField
              id={`${id}-department`}
              label={t("people:people.fields.department")}
            >
              <DepartmentPicker
                id={`${id}-department`}
                workspaceId={workspaceId}
                noneLabel={t("people:people.none")}
                value={form.departmentId}
                onChange={(value) => set("departmentId", value)}
              />
            </FormField>
            <FormField
              id={`${id}-manager`}
              label={t("people:people.fields.manager")}
              hint={t("people:people.edit.managerHint")}
            >
              <MemberPicker
                id={`${id}-manager`}
                workspaceId={workspaceId}
                noneLabel={t("people:people.none")}
                excludeIds={[person.id]}
                value={form.managerId}
                onChange={(value) => set("managerId", value)}
              />
            </FormField>
            <FormField id={`${id}-site`} label={t("people:people.fields.site")}>
              <SitePicker
                id={`${id}-site`}
                workspaceId={workspaceId}
                noneLabel={t("people:people.none")}
                value={form.siteId}
                onChange={(value) => set("siteId", value)}
              />
            </FormField>
            <FormField
              id={`${id}-shift`}
              label={t("people:people.fields.shift")}
            >
              <OptionSelect
                id={`${id}-shift`}
                noneLabel={t("people:people.none")}
                value={form.shiftId}
                onChange={(value) => set("shiftId", value)}
                options={(shifts.data ?? [])
                  .filter(
                    (shift) =>
                      shift.id === form.shiftId ||
                      (shift.active &&
                        (!shift.site ||
                          !form.siteId ||
                          shift.site.id === form.siteId)),
                  )
                  .map((shift) => ({
                    value: shift.id,
                    label: `${shift.name} (${shiftSpanText(shift.startTime, shift.endTime)})`,
                  }))}
              />
            </FormField>
            {canReadWorkCenters() && (
              <FormField
                id={`${id}-center`}
                label={t("people:people.fields.workCenter")}
              >
                <WorkCenterOptions
                  id={`${id}-center`}
                  workspaceId={workspaceId}
                  noneLabel={t("people:people.none")}
                  value={form.workCenterId}
                  onChange={(value) => set("workCenterId", value)}
                />
              </FormField>
            )}
            {line("employeeNumber", t("people:people.fields.employeeNumber"))}
            <FormField
              id={`${id}-hours`}
              label={t("people:people.fields.weeklyHours")}
              hint={
                settings.data &&
                t("people:people.edit.weeklyHoursHint", {
                  hours: Number(settings.data.weeklyHours),
                })
              }
            >
              <Input
                id={`${id}-hours`}
                inputMode="decimal"
                maxLength={6}
                value={form.weeklyHours}
                onChange={(event) => set("weeklyHours", event.target.value)}
              />
            </FormField>
            <FormField
              id={`${id}-started`}
              label={t("people:people.fields.startedOn")}
            >
              <Input
                id={`${id}-started`}
                type="date"
                value={form.startedOn}
                onChange={(event) => set("startedOn", event.target.value)}
              />
            </FormField>
          </>
        )}
        {fields.map((field) => (
          <FormField
            key={field.id}
            id={`${id}-${field.id}`}
            label={field.label}
            hint={field.isPrivate ? t("people:people.privateField") : undefined}
          >
            <OwnFieldInput
              id={`${id}-${field.id}`}
              field={field}
              value={values[field.id] ?? null}
              onChange={(value) =>
                setValues((before) => ({ ...before, [field.id]: value }))
              }
            />
          </FormField>
        ))}
      </div>
      {all && (
        <FormField
          id={`${id}-notes`}
          label={t("people:people.fields.privateNotes")}
          hint={t("people:people.edit.notesHint")}
        >
          <Textarea
            id={`${id}-notes`}
            rows={3}
            maxLength={5000}
            value={form.privateNotes}
            onChange={(event) => set("privateNotes", event.target.value)}
          />
        </FormField>
      )}
    </FormDialog>
  );
}

function OwnFieldInput({
  id,
  field,
  value,
  onChange,
}: {
  id: string;
  field: PersonFieldValue;
  value: Value;
  onChange: (value: Value) => void;
}) {
  const { t } = useTranslation();
  if (field.type === "boolean") {
    return (
      <div className="flex min-h-8 items-center">
        <Switch id={id} checked={value === true} onCheckedChange={onChange} />
      </div>
    );
  }
  if (field.type === "select") {
    return (
      <OptionSelect
        id={id}
        noneLabel={t("people:people.none")}
        value={typeof value === "string" ? value : null}
        onChange={onChange}
        options={field.options.map((option) => ({
          value: option,
          label: option,
        }))}
      />
    );
  }
  return (
    <Input
      id={id}
      type={
        field.type === "date"
          ? "date"
          : field.type === "number"
            ? "number"
            : "text"
      }
      step="any"
      maxLength={500}
      value={value === null ? "" : String(value)}
      onChange={(event) => {
        const text = event.target.value;
        onChange(
          text === "" ? null : field.type === "number" ? Number(text) : text,
        );
      }}
    />
  );
}
