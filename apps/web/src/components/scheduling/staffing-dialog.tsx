import { TriangleAlert, UserMinus } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type {
  Assignment,
  StaffingBoard,
  UpdateAssignment,
} from "@/fetchers/scheduling/schedule";
import { shiftSpanText } from "@/lib/hours";
import {
  type ScheduleFormat,
  useStaffingWarningLabels,
} from "./schedule-words";

/** Somebody's day at a work center: where, when, how long. */
export function StaffingDialog({
  board,
  assignment,
  name,
  format,
  pending,
  error,
  onClose,
  onSave,
  onRemove,
}: {
  board: StaffingBoard;
  assignment: Assignment;
  name: string;
  format: ScheduleFormat;
  pending: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (change: UpdateAssignment) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const warnings = useStaffingWarningLabels();
  const [form, setForm] = useState({
    workCenterId: assignment.workCenterId,
    day: assignment.day,
    shiftId: assignment.shiftId,
    hours: assignment.hours === null ? "" : String(assignment.hours),
    overtime: assignment.overtime,
    note: assignment.note ?? "",
  });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((before) => ({ ...before, [key]: value }));
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={name}
      description={t("scheduling:staffing.dialogDescription")}
      submitLabel={t("scheduling:staffing.save")}
      pending={pending}
      error={error}
      className="sm:max-w-md"
      onSubmit={() =>
        onSave({
          ...form,
          hours: form.hours ? Number(form.hours) : null,
          note: form.note.trim() || null,
        })
      }
    >
      {assignment.warnings.length > 0 && (
        <ul className="space-y-1 rounded-md border border-warning/40 bg-warning/8 px-3 py-2 text-sm text-warning-foreground">
          {assignment.warnings.map((warning) => (
            <li key={warning} className="flex items-start gap-2">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {warnings[warning]}
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={`${id}-center`}
          label={t("scheduling:staffing.workCenter")}
        >
          <OptionSelect
            id={`${id}-center`}
            value={form.workCenterId}
            onChange={(value) => value && set("workCenterId", value)}
            options={board.workCenters.map((center) => ({
              value: center.id,
              label: center.name,
            }))}
          />
        </FormField>
        <FormField id={`${id}-day`} label={t("scheduling:staffing.day")}>
          <OptionSelect
            id={`${id}-day`}
            value={form.day}
            onChange={(value) => value && set("day", value)}
            options={board.days.map(({ day }) => ({
              value: day,
              label: format.weekday(day),
            }))}
          />
        </FormField>
        {board.shifts.length > 0 && (
          <FormField id={`${id}-shift`} label={t("scheduling:staffing.shift")}>
            <OptionSelect
              id={`${id}-shift`}
              value={form.shiftId}
              noneLabel={t("scheduling:staffing.wholeDay")}
              onChange={(value) => set("shiftId", value)}
              options={board.shifts.map((shift) => ({
                value: shift.id,
                label: `${shift.name} (${shiftSpanText(shift.start, shift.end)})`,
              }))}
            />
          </FormField>
        )}
        <FormField
          id={`${id}-hours`}
          label={t("scheduling:staffing.hours")}
          hint={t("scheduling:staffing.hoursHint")}
        >
          <Input
            id={`${id}-hours`}
            type="number"
            inputMode="decimal"
            min={0.25}
            max={24}
            step={0.25}
            value={form.hours}
            onChange={(event) => set("hours", event.target.value)}
          />
        </FormField>
      </div>
      <div className="flex items-center justify-between gap-3">
        <div>
          <Label htmlFor={`${id}-overtime`}>
            {t("scheduling:staffing.overtime")}
          </Label>
          <p className="text-muted-foreground text-xs">
            {t("scheduling:staffing.overtimeHint")}
          </p>
        </div>
        <Switch
          id={`${id}-overtime`}
          checked={form.overtime}
          onCheckedChange={(checked) => set("overtime", checked)}
        />
      </div>
      <FormField id={`${id}-note`} label={t("scheduling:staffing.note")}>
        <Textarea
          id={`${id}-note`}
          rows={2}
          maxLength={500}
          value={form.note}
          onChange={(event) => set("note", event.target.value)}
        />
      </FormField>
      <Button
        type="button"
        variant="destructive-outline"
        size="sm"
        disabled={pending}
        onClick={onRemove}
      >
        <UserMinus aria-hidden />
        {t("scheduling:staffing.remove")}
      </Button>
    </FormDialog>
  );
}
