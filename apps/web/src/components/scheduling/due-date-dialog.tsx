import { useState } from "react";
import { useTranslation } from "react-i18next";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import type { Deadline, PlanOrder } from "@/fetchers/scheduling/schedule";
import { DEADLINES, useDeadlineLabels } from "./schedule-words";

/** When an order is due, and how firm that is. */
export function DueDateDialog({
  order,
  date,
  mayPlan,
  pending,
  error,
  onClose,
  onSave,
}: {
  order: PlanOrder;
  /** The day it was dropped on, or the date it has. */
  date: string;
  /** How firm the date is belongs to the plan, not to the order. */
  mayPlan: boolean;
  pending: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (dueDate: string, deadline: Deadline) => void;
}) {
  const { t } = useTranslation();
  const labels = useDeadlineLabels();
  const [day, setDay] = useState(date);
  const [deadline, setDeadline] = useState<Deadline>(
    order.deadline === "none" && mayPlan ? "soft" : order.deadline,
  );
  return (
    <FormDialog
      title={t("scheduling:board.dialogTitle", { number: order.number })}
      description={
        order.deadline === "none"
          ? t("scheduling:board.dialogNoDeadline")
          : t("scheduling:board.dialogDescription")
      }
      submitLabel={t("scheduling:board.save")}
      pending={pending}
      submitDisabled={!day}
      error={error}
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="sm:max-w-md"
      onSubmit={() => onSave(day, deadline)}
    >
      <FormField id="schedule-due" label={t("scheduling:board.date")}>
        <Input
          id="schedule-due"
          type="date"
          value={day}
          required
          onChange={(event) => setDay(event.target.value)}
        />
      </FormField>
      {mayPlan && (
        <FormField
          id="schedule-deadline"
          label={t("scheduling:board.deadline")}
        >
          <OptionSelect
            id="schedule-deadline"
            value={deadline}
            onChange={(value) =>
              setDeadline(
                DEADLINES.find((one) => one === (value ?? "none")) ?? "none",
              )
            }
            options={DEADLINES.map((value) => ({
              value,
              label: labels[value],
            }))}
          />
        </FormField>
      )}
    </FormDialog>
  );
}
