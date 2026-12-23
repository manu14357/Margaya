import { useQueryClient } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import {
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { WorkCenterOptions } from "@/components/maintenance/maintenance-pickers";
import { useAuth } from "@/components/providers/auth-provider/hooks/use-auth";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { useStaffingWarningLabels } from "@/components/scheduling/schedule-words";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { Absence, AbsenceKind } from "@/fetchers/people/people";
import type { StaffingWarning } from "@/fetchers/scheduling/schedule";
import { useAbsenceMutations } from "@/hooks/mutations/people/use-people-mutations";
import { useStaffingMutations } from "@/hooks/mutations/scheduling/use-schedule-mutations";
import { useMyTeam } from "@/hooks/queries/people/use-people";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { readPreflight } from "@/lib/posting/preflight";
import { dayOf } from "@/lib/schedule/zoned";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { useAbsenceKindLabels } from "./people-ui";
import { type Member, MemberPicker } from "./person-picker";

export const ABSENCE_KINDS = [
  "vacation",
  "sick",
  "training",
  "other",
] as const satisfies readonly AbsenceKind[];

const ownDay = () =>
  dayOf(Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone);

/** Whose days off one may plan: all for who keeps people, a team, or one's own. */
export function usePlannable(workspaceId: string, hasTeam: boolean) {
  const { user } = useAuth();
  const { canUpdatePeople } = useWorkspacePermission();
  const all = canUpdatePeople();
  const team = useMyTeam(workspaceId, hasTeam && !all);
  return useMemo<"all" | Member[]>(() => {
    if (all) return "all";
    const own = user
      ? [{ id: user.id, name: user.name, image: user.image ?? null }]
      : [];
    return [
      ...own,
      ...(team.data ?? [])
        .filter(({ id }) => id !== user?.id)
        .map(({ id, name, image }) => ({ id, name, image })),
    ];
  }, [all, team.data, user]);
}

/** New days off, or one that is planned: changed or taken away. */
export function AbsenceDialog({
  workspaceId,
  absence,
  userId,
  plannable,
  onClose,
}: {
  workspaceId: string;
  absence: Absence | null;
  /** Whose, for a new one; they themselves when left out. */
  userId?: string;
  plannable: "all" | Member[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { user } = useAuth();
  const kinds = useAbsenceKindLabels();
  const { create, update, remove } = useAbsenceMutations(workspaceId);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    userId: absence?.person.id ?? userId ?? user?.id ?? "",
    startsOn: absence?.startsOn ?? ownDay(),
    endsOn: absence?.endsOn ?? "",
    wholeDay: absence ? absence.hours === null : true,
    hours: absence?.hours ? String(absence.hours) : "",
    kind: absence?.kind ?? ("vacation" as AbsenceKind),
    note: absence?.note ?? "",
  });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((before) => ({ ...before, [key]: value }));
  const pickable = plannable === "all" || plannable.length > 1;

  const run = async (change: () => Promise<unknown>, said: string) => {
    setError(null);
    try {
      await change();
      toast.success(said);
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("people:absences.failed")));
    }
  };
  const submit = () => {
    const endsOn = form.endsOn || form.startsOn;
    if (endsOn < form.startsOn) {
      setError(t("people:absences.endBeforeStart"));
      return;
    }
    const input = {
      startsOn: form.startsOn,
      endsOn,
      hours: form.wholeDay ? null : typedDecimal(form.hours),
      kind: form.kind,
      note: orNull(form.note),
    };
    void run(
      () =>
        absence
          ? update.mutateAsync({ id: absence.id, ...input })
          : create.mutateAsync({ userId: form.userId, ...input }),
      t("people:absences.saved"),
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={
        absence
          ? t("people:absences.editTitle", { name: absence.person.name })
          : t("people:absences.add")
      }
      submitLabel={t("people:absences.save")}
      submitDisabled={
        !form.userId || !form.startsOn || (!form.wholeDay && !form.hours.trim())
      }
      pending={create.isPending || update.isPending}
      error={error}
      onSubmit={submit}
    >
      {!absence && pickable && (
        <FormField id={`${id}-person`} label={t("people:absences.person")}>
          <MemberPicker
            id={`${id}-person`}
            workspaceId={workspaceId}
            people={plannable === "all" ? undefined : plannable}
            value={form.userId}
            onChange={(value) => value && set("userId", value)}
          />
        </FormField>
      )}
      <div className="grid grid-cols-2 gap-4">
        <FormField id={`${id}-from`} label={t("people:absences.from")}>
          <Input
            id={`${id}-from`}
            type="date"
            required
            value={form.startsOn}
            onChange={(event) => set("startsOn", event.target.value)}
          />
        </FormField>
        <FormField id={`${id}-to`} label={t("people:absences.to")}>
          <Input
            id={`${id}-to`}
            type="date"
            min={form.startsOn}
            value={form.endsOn || form.startsOn}
            onChange={(event) => set("endsOn", event.target.value)}
          />
        </FormField>
      </div>
      <div className="flex min-h-9 items-center justify-between gap-3">
        <label htmlFor={`${id}-whole`} className="font-medium text-sm">
          {t("people:absences.wholeDay")}
        </label>
        <Switch
          id={`${id}-whole`}
          checked={form.wholeDay}
          onCheckedChange={(on) => set("wholeDay", on)}
        />
      </div>
      {!form.wholeDay && (
        <FormField
          id={`${id}-hours`}
          label={t("people:absences.hoursOff")}
          hint={t("people:absences.hoursOffHint")}
        >
          <Input
            id={`${id}-hours`}
            inputMode="decimal"
            maxLength={5}
            value={form.hours}
            onChange={(event) => set("hours", event.target.value)}
          />
        </FormField>
      )}
      <FormField id={`${id}-kind`} label={t("people:absences.reason")}>
        <OptionSelect
          id={`${id}-kind`}
          value={form.kind}
          onChange={(value) => value && set("kind", value as AbsenceKind)}
          options={ABSENCE_KINDS.map((kind) => ({
            value: kind,
            label: kinds[kind],
          }))}
        />
      </FormField>
      <FormField id={`${id}-note`} label={t("people:absences.note")}>
        <Textarea
          id={`${id}-note`}
          rows={2}
          maxLength={1000}
          value={form.note}
          onChange={(event) => set("note", event.target.value)}
        />
      </FormField>
      <p className="flex items-start gap-2 text-muted-foreground text-xs">
        <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        {t("people:absences.private")}
      </p>
      {absence && (
        <Button
          type="button"
          variant="destructive-outline"
          size="sm"
          loading={remove.isPending}
          onClick={() =>
            void run(
              () => remove.mutateAsync(absence.id),
              t("people:absences.removed"),
            )
          }
        >
          {t("people:absences.remove")}
        </Button>
      )}
    </FormDialog>
  );
}

/** Extra hours on a day, at a work center. They live in Scheduling. */
export function OvertimeDialog({
  workspaceId,
  onClose,
}: {
  workspaceId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { create } = useStaffingMutations(workspaceId);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<{
    userId: string | null;
    workCenterId: string | null;
    day: string;
    hours: string;
  }>({ userId: null, workCenterId: null, day: ownDay(), hours: "" });
  const hours = Number(typedDecimal(form.hours));
  const queryClient = useQueryClient();
  const preflight = usePreflight();
  const warnings = useStaffingWarningLabels();
  const submit = () => {
    const { userId, workCenterId, day } = form;
    if (!userId || !workCenterId) return;
    setError(null);
    // Being away or a full week is asked about first.
    void preflight.run(async (acknowledgedWarnings) => {
      try {
        await create.mutateAsync({
          userId,
          workCenterId,
          day,
          hours,
          overtime: true,
          acknowledgedWarnings,
        });
        void queryClient.invalidateQueries({
          queryKey: ["people", workspaceId],
        });
        toast.success(t("people:absences.overtime.saved"));
        onClose();
      } catch (caught) {
        if (readPreflight(caught)) throw caught;
        setError(errorText(caught, t("people:absences.failed")));
      }
    });
  };
  return (
    <>
      <FormDialog
        open
        onOpenChange={(open) => !open && onClose()}
        title={t("people:absences.overtime.add")}
        description={t("people:absences.overtime.hint")}
        submitLabel={t("people:absences.save")}
        submitDisabled={
          !form.userId || !form.workCenterId || !form.day || !(hours > 0)
        }
        pending={create.isPending}
        error={error}
        onSubmit={submit}
      >
        <FormField id={`${id}-person`} label={t("people:absences.person")}>
          <MemberPicker
            id={`${id}-person`}
            workspaceId={workspaceId}
            value={form.userId}
            onChange={(userId) => setForm((before) => ({ ...before, userId }))}
          />
        </FormField>
        <FormField
          id={`${id}-center`}
          label={t("people:people.fields.workCenter")}
        >
          <WorkCenterOptions
            id={`${id}-center`}
            workspaceId={workspaceId}
            noneLabel={t("people:absences.overtime.choose")}
            value={form.workCenterId}
            onChange={(workCenterId) =>
              setForm((before) => ({ ...before, workCenterId }))
            }
          />
        </FormField>
        <div className="grid grid-cols-2 gap-4">
          <FormField id={`${id}-day`} label={t("people:absences.day")}>
            <Input
              id={`${id}-day`}
              type="date"
              required
              value={form.day}
              onChange={(event) =>
                setForm((before) => ({ ...before, day: event.target.value }))
              }
            />
          </FormField>
          <FormField
            id={`${id}-hours`}
            label={t("people:absences.overtime.hours")}
          >
            <Input
              id={`${id}-hours`}
              inputMode="decimal"
              maxLength={5}
              value={form.hours}
              onChange={(event) =>
                setForm((before) => ({ ...before, hours: event.target.value }))
              }
            />
          </FormField>
        </div>
      </FormDialog>
      <PreflightDialog
        {...preflight.dialogProps}
        describe={({ code }) =>
          code in warnings ? warnings[code as StaffingWarning] : undefined
        }
      />
    </>
  );
}
