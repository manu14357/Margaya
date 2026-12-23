import { Lock, Plus } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { DaysInput } from "@/components/lots/lot-setting-fields";
import {
  ConfirmDelete,
  errorText,
  LoadError,
  MetaLine,
  OptionSelect,
  RowMenu,
} from "@/components/maintenance/maintenance-common";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import type {
  Department,
  PeopleSettings,
  PeopleSettingsInput,
  PersonField,
  Shift,
  WorkCenterShifts,
} from "@/fetchers/people/people";
import { usePeopleSetupMutations } from "@/hooks/mutations/people/use-people-mutations";
import {
  useDepartments,
  usePeopleSettings,
  usePersonFields,
  useShifts,
  useWorkCenterShifts,
} from "@/hooks/queries/people/use-people";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { shiftSpanText } from "@/lib/hours";
import type { ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { PersonLine } from "./people-ui";
import { departmentTree } from "./person-picker";
import {
  DepartmentDialog,
  FieldDialog,
  ShiftDialog,
  shiftDays,
  useFieldTypeLabels,
  WorkCenterShiftsDialog,
} from "./settings-dialogs";

/** How People works here: hours, departments, own fields and shifts. */
export function SettingsTab({ workspaceId }: ModuleTabProps) {
  const settings = usePeopleSettings(workspaceId);
  return (
    <div
      className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 pt-4 pb-12 md:px-6 md:pt-6"
      data-slot="settings-page"
      data-width="narrow"
    >
      {settings.isPending ? (
        <Loading />
      ) : !settings.data ? (
        <LoadError onRetry={() => void settings.refetch()} />
      ) : (
        <General workspaceId={workspaceId} settings={settings.data} />
      )}
      <Departments workspaceId={workspaceId} />
      <Fields workspaceId={workspaceId} />
      <Shifts workspaceId={workspaceId} />
    </div>
  );
}

function Loading() {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={t("people:settings.loading")}
      className="flex flex-col gap-3"
    >
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-40 w-full rounded-lg" />
    </div>
  );
}

function General({
  workspaceId,
  settings,
}: {
  workspaceId: string;
  settings: PeopleSettings;
}) {
  const { t } = useTranslation();
  const base = useId();
  const { settings: update } = usePeopleSetupMutations(workspaceId);
  const [hours, setHours] = useState(String(Number(settings.weeklyHours)));
  const save = (input: PeopleSettingsInput) =>
    update.mutate(input, {
      onSuccess: () => toast.success(t("people:settings.saved")),
      onError: (caught) =>
        toast.error(errorText(caught, t("people:settings.failed"))),
    });
  const saveHours = () => {
    const typed = typedDecimal(hours);
    if (Number(typed) === Number(settings.weeklyHours)) return;
    if (!(Number(typed) > 0 && Number(typed) <= 168)) {
      toast.error(t("people:settings.general.hoursRange"));
      setHours(String(Number(settings.weeklyHours)));
      return;
    }
    save({ weeklyHours: typed });
  };
  return (
    <SettingsSection
      title={t("people:settings.general.title")}
      description={t("people:settings.general.description")}
    >
      <SettingsGroup>
        <SettingsRow
          label={t("people:settings.general.weeklyHours")}
          htmlFor={`${base}-hours`}
          description={t("people:settings.general.weeklyHoursHint")}
        >
          <Input
            id={`${base}-hours`}
            inputMode="decimal"
            className="w-24"
            value={hours}
            onChange={(event) => setHours(event.target.value)}
            onBlur={saveHours}
            onKeyDown={(event) => event.key === "Enter" && saveHours()}
          />
        </SettingsRow>
        <SettingsRow
          label={t("people:settings.general.attendance")}
          htmlFor={`${base}-attendance`}
          description={t("people:settings.general.attendanceHint")}
        >
          <Switch
            id={`${base}-attendance`}
            checked={settings.attendance}
            onCheckedChange={(attendance) => save({ attendance })}
          />
        </SettingsRow>
        <SettingsRow
          label={t("people:settings.general.overtimePer")}
          htmlFor={`${base}-overtime`}
          description={t("people:settings.general.overtimePerHint")}
        >
          <OptionSelect
            id={`${base}-overtime`}
            className="w-full sm:w-40"
            value={settings.overtimePer}
            onChange={(next) =>
              (next === "week" || next === "day") &&
              next !== settings.overtimePer &&
              save({ overtimePer: next })
            }
            options={[
              { value: "week", label: t("people:settings.general.perWeek") },
              { value: "day", label: t("people:settings.general.perDay") },
            ]}
          />
        </SettingsRow>
        {settings.attendance && (
          <SettingsRow
            label={t("people:settings.general.forgot")}
            htmlFor={`${base}-forgot`}
            description={t("people:settings.general.forgotHint")}
          >
            <HoursInput
              id={`${base}-forgot`}
              value={settings.forgotClockOutHours}
              onSave={(value) => save({ forgotClockOutHours: value })}
            />
          </SettingsRow>
        )}
        <SettingsRow
          label={t("people:settings.general.weekSignOff")}
          htmlFor={`${base}-weeks`}
          description={t("people:settings.general.weekSignOffHint")}
        >
          <Switch
            id={`${base}-weeks`}
            checked={settings.weekSignOff}
            onCheckedChange={(weekSignOff) => save({ weekSignOff })}
          />
        </SettingsRow>
        <SettingsRow
          label={t("people:settings.general.skillNotice")}
          htmlFor={`${base}-notice`}
          description={t("people:settings.general.skillNoticeHint")}
        >
          <DaysInput
            id={`${base}-notice`}
            max={365}
            value={settings.skillNoticeDays}
            onSave={(value) =>
              value !== null && save({ skillNoticeDays: value })
            }
          />
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>
  );
}

/** Whole hours from 1 to 48, saved when the field is left. */
function HoursInput({
  id,
  value,
  onSave,
}: {
  id: string;
  value: number;
  onSave: (hours: number) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const typed = text.trim();
    if (typed === String(value)) return;
    const hours = Number(typed);
    if (!/^\d+$/.test(typed) || hours < 1 || hours > 48) {
      toast.error(t("people:settings.general.forgotRange"));
      setText(String(value));
      return;
    }
    onSave(hours);
  };
  return (
    <span className="flex items-center gap-2">
      <Input
        id={id}
        className="w-24"
        inputMode="numeric"
        autoComplete="off"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
      <span className="text-muted-foreground text-sm">
        {t("people:settings.general.hours")}
      </span>
    </span>
  );
}

/** A section's list: rows with a menu each, an empty line, the add button. */
function SettingsList<Row extends { id: string; name: string }>({
  title,
  description,
  addLabel,
  emptyText,
  query,
  rows,
  row,
  onAdd,
  onEdit,
  onDelete,
  onToggle,
}: {
  title: string;
  description: string;
  addLabel: string;
  emptyText: string;
  query: { isPending: boolean; isError: boolean; refetch: () => unknown };
  rows: readonly Row[];
  row: (row: Row) => { title: ReactNode; meta?: ReactNode; active?: boolean };
  onAdd: () => void;
  onEdit: (row: Row) => void;
  onDelete: (row: Row) => void;
  onToggle?: (row: Row) => void;
}) {
  const { t } = useTranslation();
  return (
    <SettingsSection
      title={title}
      description={description}
      actions={
        <Button size="sm" variant="outline" onClick={onAdd}>
          <Plus aria-hidden />
          {addLabel}
        </Button>
      }
    >
      {query.isPending ? (
        <Skeleton className="h-24 w-full rounded-lg" />
      ) : query.isError ? (
        <LoadError onRetry={() => void query.refetch()} />
      ) : rows.length === 0 ? (
        <p className="rounded-lg border border-border border-dashed px-4 py-3 text-muted-foreground text-sm">
          {emptyText}
        </p>
      ) : (
        <SettingsGroup>
          {rows.map((one) => {
            const shown = row(one);
            return (
              <div
                key={one.id}
                className="flex min-h-12 items-center gap-3 px-4 py-2"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-2 font-medium text-sm">
                    {shown.title}
                  </div>
                  {shown.meta && (
                    <div className="min-w-0 text-muted-foreground text-xs">
                      {shown.meta}
                    </div>
                  )}
                </div>
                <RowMenu
                  label={t("people:settings.actionsFor", { name: one.name })}
                  active={shown.active ?? true}
                  onEdit={() => onEdit(one)}
                  onToggle={() => onToggle?.(one)}
                  onDelete={() => onDelete(one)}
                />
              </div>
            );
          })}
        </SettingsGroup>
      )}
    </SettingsSection>
  );
}

function useRemove<Row extends { id: string; name: string }>(
  remove: (id: string) => Promise<unknown>,
) {
  const { t } = useTranslation();
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [pending, setPending] = useState(false);
  const confirm = async () => {
    if (!deleting) return;
    setPending(true);
    try {
      await remove(deleting.id);
      toast.success(t("people:settings.deleted", { name: deleting.name }));
    } catch (caught) {
      toast.error(errorText(caught, t("people:settings.failed")));
    } finally {
      setPending(false);
      setDeleting(null);
    }
  };
  return { deleting, setDeleting, pending, confirm };
}

function Departments({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const query = useDepartments(workspaceId);
  const mutations = usePeopleSetupMutations(workspaceId);
  const [open, setOpen] = useState<Department | "new" | null>(null);
  const remove = useRemove<Department>(mutations.deleteDepartment.mutateAsync);
  const rows = departmentTree(query.data ?? []);
  return (
    <>
      <SettingsList
        title={t("people:settings.departments.title")}
        description={t("people:settings.departments.description")}
        addLabel={t("people:settings.departments.add")}
        emptyText={t("people:settings.departments.empty")}
        query={query}
        rows={rows}
        row={(one) => ({
          title: (
            <span
              className="min-w-0 truncate"
              style={{ paddingInlineStart: `${one.depth}rem` }}
            >
              {one.name}
            </span>
          ),
          meta: (
            <div style={{ paddingInlineStart: `${one.depth}rem` }}>
              <MetaLine
                parts={[
                  one.lead && (
                    <PersonLine key="lead" person={one.lead}>
                      {t("people:settings.departments.leads")}
                    </PersonLine>
                  ),
                  t("people:settings.departments.people", {
                    count: one.people,
                  }),
                ]}
              />
            </div>
          ),
        })}
        onAdd={() => setOpen("new")}
        onEdit={setOpen}
        onDelete={remove.setDeleting}
      />
      {open && (
        <DepartmentDialog
          workspaceId={workspaceId}
          department={open === "new" ? null : open}
          onClose={() => setOpen(null)}
        />
      )}
      <ConfirmDelete
        name={remove.deleting?.name ?? ""}
        description={t("people:settings.departments.deleteHint")}
        open={remove.deleting !== null}
        onOpenChange={(next) => !next && remove.setDeleting(null)}
        onConfirm={() => void remove.confirm()}
        pending={remove.pending}
      />
    </>
  );
}

function Fields({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const types = useFieldTypeLabels();
  const query = usePersonFields(workspaceId);
  const mutations = usePeopleSetupMutations(workspaceId);
  const [open, setOpen] = useState<PersonField | "new" | null>(null);
  type Row = PersonField & { name: string };
  const remove = useRemove<Row>(mutations.deleteField.mutateAsync);
  const rows: Row[] = (query.data ?? []).map((one) => ({
    ...one,
    name: one.label,
  }));
  return (
    <>
      <SettingsList
        title={t("people:settings.fields.title")}
        description={t("people:settings.fields.description")}
        addLabel={t("people:settings.fields.add")}
        emptyText={t("people:settings.fields.empty")}
        query={query}
        rows={rows}
        row={(one) => ({
          title: (
            <>
              <span className="min-w-0 truncate">{one.label}</span>
              {one.isPrivate && (
                <Badge variant="outline">
                  <Lock aria-hidden />
                  {t("people:settings.fields.privateBadge")}
                </Badge>
              )}
              {one.selfEditable && (
                <Badge variant="secondary">
                  {t("people:settings.fields.ownBadge")}
                </Badge>
              )}
            </>
          ),
          meta: [types[one.type], one.options.join(", ")]
            .filter(Boolean)
            .join(" · "),
        })}
        onAdd={() => setOpen("new")}
        onEdit={setOpen}
        onDelete={remove.setDeleting}
      />
      {open && (
        <FieldDialog
          workspaceId={workspaceId}
          field={open === "new" ? null : open}
          onClose={() => setOpen(null)}
        />
      )}
      <ConfirmDelete
        name={remove.deleting?.name ?? ""}
        description={t("people:settings.fields.deleteHint")}
        open={remove.deleting !== null}
        onOpenChange={(next) => !next && remove.setDeleting(null)}
        onConfirm={() => void remove.confirm()}
        pending={remove.pending}
      />
    </>
  );
}

function Shifts({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const { canReadWorkCenters } = useWorkspacePermission();
  const query = useShifts(workspaceId);
  const centers = useWorkCenterShifts(workspaceId, canReadWorkCenters());
  const mutations = usePeopleSetupMutations(workspaceId);
  const [open, setOpen] = useState<Shift | "new" | null>(null);
  const [center, setCenter] = useState<WorkCenterShifts | null>(null);
  const remove = useRemove<Shift>(mutations.deleteShift.mutateAsync);
  const shifts = query.data ?? [];
  const nameOf = (id: string) => shifts.find((one) => one.id === id)?.name;
  return (
    <>
      <SettingsList
        title={t("people:settings.shifts.title")}
        description={t("people:settings.shifts.description")}
        addLabel={t("people:settings.shifts.add")}
        emptyText={t("people:settings.shifts.empty")}
        query={query}
        rows={shifts}
        row={(one) => ({
          active: one.active,
          title: (
            <>
              <span className="min-w-0 truncate">{one.name}</span>
              <span className="font-normal text-muted-foreground text-xs tabular-nums">
                {shiftSpanText(one.startTime, one.endTime)}
              </span>
              {!one.active && (
                <Badge variant="outline">{t("people:settings.off")}</Badge>
              )}
            </>
          ),
          meta: (
            <MetaLine
              parts={[
                one.site?.name ?? t("people:settings.shifts.everySite"),
                shiftDays(one.days),
                t("people:settings.shifts.breakMinutes", {
                  count: one.breakMinutes,
                }),
                t("people:settings.departments.people", { count: one.people }),
              ]}
            />
          ),
        })}
        onAdd={() => setOpen("new")}
        onEdit={setOpen}
        onDelete={remove.setDeleting}
        onToggle={(one) =>
          mutations.saveShift.mutate(
            { id: one.id, active: !one.active },
            {
              onError: (caught) =>
                toast.error(errorText(caught, t("people:settings.failed"))),
            },
          )
        }
      />
      {canReadWorkCenters() &&
        shifts.length > 0 &&
        (centers.data?.length ?? 0) > 0 && (
          <SettingsSection
            title={t("people:settings.workCenters.title")}
            description={t("people:settings.workCenters.description")}
          >
            <SettingsGroup>
              {(centers.data ?? []).map((one) => (
                <SettingsRow
                  key={one.id}
                  label={one.name}
                  description={
                    one.shiftIds.length === 0
                      ? t("people:settings.workCenters.every")
                      : one.shiftIds.map(nameOf).filter(Boolean).join(", ")
                  }
                >
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setCenter(one)}
                  >
                    {t("people:settings.workCenters.choose")}
                  </Button>
                </SettingsRow>
              ))}
            </SettingsGroup>
          </SettingsSection>
        )}
      {open && (
        <ShiftDialog
          workspaceId={workspaceId}
          shift={open === "new" ? null : open}
          onClose={() => setOpen(null)}
        />
      )}
      {center && (
        <WorkCenterShiftsDialog
          workspaceId={workspaceId}
          center={center}
          shifts={shifts}
          onClose={() => setCenter(null)}
        />
      )}
      <ConfirmDelete
        name={remove.deleting?.name ?? ""}
        description={t("people:settings.shifts.deleteHint")}
        open={remove.deleting !== null}
        onOpenChange={(next) => !next && remove.setDeleting(null)}
        onConfirm={() => void remove.confirm()}
        pending={remove.pending}
      />
    </>
  );
}
