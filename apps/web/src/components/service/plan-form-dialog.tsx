import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { ServicePlan } from "@/fetchers/service/plans";
import { usePlanMutations } from "@/hooks/mutations/service/use-contract-mutations";
import { toast } from "@/lib/toast";
import { UnitPicker } from "./unit-picker";

export type PlanDraft = {
  unitId: string | null;
  name: string;
  instructions: string;
  everyMonths: string;
  everyHours: string;
  leadDays: string;
  nextDueOn: string;
  active: boolean;
};

export function planDraftOf(
  plan: ServicePlan | null | undefined,
  unitId?: string | null,
): PlanDraft {
  return {
    unitId: plan?.unit.id ?? unitId ?? null,
    name: plan?.name ?? "",
    instructions: plan?.instructions ?? "",
    everyMonths: plan?.everyMonths ? String(plan.everyMonths) : "",
    everyHours: plan?.everyHours ? String(plan.everyHours) : "",
    leadDays: String(plan?.leadDays ?? 14),
    nextDueOn: plan?.nextDueOn ?? "",
    active: plan?.active ?? true,
  };
}

const whole = (value: string) =>
  /^\d+$/.test(value.trim()) ? Number(value.trim()) : null;

export type PlanProblem =
  | "unit"
  | "name"
  | "interval"
  | "months"
  | "hours"
  | "lead";

/** What keeps the draft from saving; the API checks the same. */
export function planDraftProblems(draft: PlanDraft): PlanProblem[] {
  const problems: PlanProblem[] = [];
  if (!draft.unitId) problems.push("unit");
  if (!draft.name.trim()) problems.push("name");
  const months = draft.everyMonths.trim();
  const hours = draft.everyHours.trim();
  if (!months && !hours) problems.push("interval");
  if (months && !(whole(months) && (whole(months) ?? 0) <= 120)) {
    problems.push("months");
  }
  if (hours && !(whole(hours) && (whole(hours) ?? 0) <= 1_000_000)) {
    problems.push("hours");
  }
  const lead = whole(draft.leadDays);
  if (lead === null || lead > 365) problems.push("lead");
  return problems;
}

/** The request body of a valid draft. */
export function planInput(draft: PlanDraft) {
  return {
    name: draft.name.trim(),
    instructions: draft.instructions.trim() || null,
    everyMonths: whole(draft.everyMonths),
    everyHours: whole(draft.everyHours),
    leadDays: whole(draft.leadDays) ?? 0,
    nextDueOn: draft.everyMonths.trim() ? draft.nextDueOn || null : null,
    active: draft.active,
  };
}

/** New plan, or a plan's change. A unit page passes its unit. */
export function PlanFormDialog({
  workspaceId,
  plan,
  unitId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  plan?: ServicePlan | null;
  unitId?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const id = (name: string) => `${base}-${name}`;
  const mutations = usePlanMutations(workspaceId);
  const [draft, setDraft] = useState(() => planDraftOf(plan, unitId));
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens
  useEffect(() => {
    if (!open) return;
    setDraft(planDraftOf(plan, unitId));
    setTried(false);
    setError(null);
  }, [open]);

  const problems = planDraftProblems(draft);
  const shown = tried ? problems : [];
  const set = <Key extends keyof PlanDraft>(key: Key, value: PlanDraft[Key]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const pending = mutations.create.isPending || mutations.update.isPending;

  const submit = () => {
    setTried(true);
    if (problems.length > 0 || !draft.unitId) return;
    const input = planInput(draft);
    const done = {
      onSuccess: () => {
        toast.success(t("service:plans.toast.saved"));
        onOpenChange(false);
      },
      onError: (caught: unknown) =>
        setError(errorText(caught, t("service:plans.saveError"))),
    };
    if (plan) {
      mutations.update.mutate({ planId: plan.id, input }, done);
    } else {
      mutations.create.mutate({ unitId: draft.unitId, ...input }, done);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        plan
          ? t("service:plans.form.editTitle")
          : t("service:plans.form.createTitle")
      }
      description={t("service:plans.form.description")}
      submitLabel={
        plan ? t("service:plans.form.save") : t("service:plans.actions.create")
      }
      pending={pending}
      error={error}
      onSubmit={submit}
    >
      {!plan && !unitId && (
        <FormField id={id("unit")} label={t("service:plans.fields.unit")}>
          <UnitPicker
            id={id("unit")}
            workspaceId={workspaceId}
            value={draft.unitId}
            invalid={shown.includes("unit")}
            onChange={(next) => set("unitId", next)}
          />
          {shown.includes("unit") && (
            <p className="text-destructive text-xs">
              {t("service:plans.form.needUnit")}
            </p>
          )}
        </FormField>
      )}
      <FormField id={id("name")} label={t("service:plans.fields.name")}>
        <Input
          id={id("name")}
          maxLength={200}
          value={draft.name}
          aria-invalid={shown.includes("name") || undefined}
          placeholder={t("service:plans.form.namePlaceholder")}
          onChange={(event) => set("name", event.target.value)}
        />
      </FormField>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField
          id={id("months")}
          label={t("service:plans.fields.everyMonths")}
        >
          <Input
            id={id("months")}
            inputMode="numeric"
            value={draft.everyMonths}
            aria-invalid={
              shown.includes("months") ||
              shown.includes("interval") ||
              undefined
            }
            onChange={(event) => set("everyMonths", event.target.value)}
          />
        </FormField>
        <FormField
          id={id("hours")}
          label={t("service:plans.fields.everyHours")}
        >
          <Input
            id={id("hours")}
            inputMode="numeric"
            value={draft.everyHours}
            aria-invalid={
              shown.includes("hours") || shown.includes("interval") || undefined
            }
            onChange={(event) => set("everyHours", event.target.value)}
          />
        </FormField>
      </div>
      {shown.includes("interval") && (
        <p className="text-destructive text-xs">
          {t("service:plans.form.needInterval")}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {draft.everyMonths.trim() !== "" && (
          <FormField
            id={id("next")}
            label={t("service:plans.fields.nextDueOn")}
          >
            <Input
              id={id("next")}
              type="date"
              value={draft.nextDueOn}
              onChange={(event) => set("nextDueOn", event.target.value)}
            />
          </FormField>
        )}
        <FormField id={id("lead")} label={t("service:plans.fields.leadDays")}>
          <Input
            id={id("lead")}
            inputMode="numeric"
            value={draft.leadDays}
            aria-invalid={shown.includes("lead") || undefined}
            onChange={(event) => set("leadDays", event.target.value)}
          />
        </FormField>
      </div>
      <p className="text-muted-foreground text-xs">
        {t("service:plans.form.hint")}
      </p>
      <FormField
        id={id("instructions")}
        label={t("service:plans.fields.instructions")}
      >
        <Textarea
          id={id("instructions")}
          rows={3}
          maxLength={5000}
          value={draft.instructions}
          onChange={(event) => set("instructions", event.target.value)}
        />
      </FormField>
      {plan && (
        <label
          className="flex min-h-9 items-center gap-2 text-sm"
          htmlFor={id("active")}
        >
          <Switch
            id={id("active")}
            checked={draft.active}
            onCheckedChange={(checked) => set("active", checked)}
          />
          {t("service:plans.fields.active")}
        </label>
      )}
    </FormDialog>
  );
}
