import { Gauge, Plus } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  LoadError,
  RecordSection,
  RowsSkeleton,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { useDay } from "@/components/purchasing/quote-ui";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { UnitDetail } from "@/fetchers/service/units";
import { usePlanMutations } from "@/hooks/mutations/service/use-contract-mutations";
import { usePlans } from "@/hooks/queries/service/use-contracts";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { PlanFormDialog } from "./plan-form-dialog";
import { PlanRows } from "./plans-tab";

const HOURS = /^\d{1,10}(\.\d)?$/;

/** A unit's planned service and its running hours. */
export function UnitPlans({
  workspaceId,
  unit,
}: {
  workspaceId: string;
  unit: UnitDetail;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const { canUpdateServiceUnits } = useWorkspacePermission();
  const canEdit = canUpdateServiceUnits() && unit.status !== "retired";
  const plans = usePlans(workspaceId, { unitId: unit.id, limit: "200" });
  const [creating, setCreating] = useState(false);
  const [reading, setReading] = useState(false);
  const rows = plans.data?.plans ?? [];

  return (
    <RecordSection
      id="unit-plans"
      title={t("service:plans.unit.title")}
      actions={
        canEdit && (
          <>
            <Button variant="ghost" size="xs" onClick={() => setReading(true)}>
              <Gauge aria-hidden />
              {t("service:plans.actions.readHours")}
            </Button>
            <Button variant="ghost" size="xs" onClick={() => setCreating(true)}>
              <Plus aria-hidden />
              {t("service:plans.actions.create")}
            </Button>
          </>
        )
      }
    >
      <p className="text-muted-foreground text-xs">
        {unit.meterHours !== null
          ? t("service:plans.unit.hours", {
              hours: unit.meterHours,
              date: unit.meterReadOn ? day(unit.meterReadOn) : "",
            })
          : t("service:plans.unit.noHours")}
      </p>
      {plans.isPending ? (
        <RowsSkeleton rows={2} />
      ) : plans.isError && rows.length === 0 ? (
        <LoadError onRetry={() => void plans.refetch()} />
      ) : rows.length === 0 ? (
        <SectionEmpty>{t("service:plans.unit.empty")}</SectionEmpty>
      ) : (
        <PlanRows workspaceId={workspaceId} plans={rows} />
      )}
      {canEdit && (
        <>
          <PlanFormDialog
            workspaceId={workspaceId}
            unitId={unit.id}
            open={creating}
            onOpenChange={setCreating}
          />
          <MeterDialog
            workspaceId={workspaceId}
            unit={unit}
            open={reading}
            onOpenChange={setReading}
          />
        </>
      )}
    </RecordSection>
  );
}

function MeterDialog({
  workspaceId,
  unit,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  unit: UnitDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { meter } = usePlanMutations(workspaceId);
  const [hours, setHours] = useState("");
  const [correction, setCorrection] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setHours("");
    setCorrection(false);
    setError(null);
  }, [open]);
  const value = typedDecimal(hours);
  const lower =
    unit.meterHours !== null &&
    HOURS.test(value) &&
    Number(value) < Number(unit.meterHours);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("service:plans.meter.title")}
      description={t("service:plans.meter.description")}
      submitLabel={t("service:plans.meter.save")}
      submitDisabled={!HOURS.test(value) || (lower && !correction)}
      pending={meter.isPending}
      error={error}
      onSubmit={() =>
        meter.mutate(
          {
            unitId: unit.id,
            input: { hours: value, ...(lower && { correction }) },
          },
          {
            onSuccess: (result) => {
              toast.success(
                result.jobs.length > 0
                  ? t("service:plans.toast.readMadeJobs", {
                      count: result.jobs.length,
                      numbers: result.jobs.map((job) => job.number).join(", "),
                    })
                  : t("service:plans.toast.read"),
              );
              onOpenChange(false);
            },
            onError: (caught) =>
              setError(errorText(caught, t("service:plans.saveError"))),
          },
        )
      }
    >
      <FormField
        id={id}
        label={t("service:plans.meter.hours")}
        hint={
          lower
            ? t("service:plans.meter.lower", { hours: unit.meterHours })
            : unit.meterHours !== null
              ? t("service:plans.meter.last", { hours: unit.meterHours })
              : undefined
        }
      >
        <Input
          id={id}
          inputMode="decimal"
          value={hours}
          aria-invalid={(lower && !correction) || undefined}
          onChange={(event) => setHours(event.target.value)}
        />
      </FormField>
      {lower && (
        <div className="flex min-h-9 items-center gap-2 pointer-coarse:min-h-11">
          <Checkbox
            id={`${id}-correction`}
            checked={correction}
            onCheckedChange={(checked) => setCorrection(checked === true)}
          />
          <Label
            htmlFor={`${id}-correction`}
            className="min-w-0 break-words font-normal"
          >
            {t("service:plans.meter.correction")}
          </Label>
        </div>
      )}
    </FormDialog>
  );
}
