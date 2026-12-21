import { useId } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import type {
  FinanceSettings,
  FinanceSettingsInput,
} from "@/fetchers/finance/bills";
import { useSaveFinanceSettings } from "@/hooks/mutations/finance/use-bill-mutations";
import { useFinanceSettings } from "@/hooks/queries/finance/use-bills";
import { toast } from "@/lib/toast";
import { CostingLoadError, CostingRowsSkeleton } from "./costing-states";
import { useCostDate } from "./use-cost-date";

/** The reader's own day of a time, YYYY-MM-DD. */
const localDay = (time: string | Date) =>
  new Intl.DateTimeFormat("en-CA").format(new Date(time));

/**
 * Costing → Settings: how stock is valued, and what happens when a purchase
 * order or an expense goes over its project's budget.
 */
export function FinanceSettingsSection({
  workspaceId,
  canManage,
}: {
  workspaceId: string;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const { fullDay } = useCostDate();
  const settings = useFinanceSettings(workspaceId);
  const save = useSaveFinanceSettings(workspaceId);
  const commit = (input: FinanceSettingsInput) =>
    save.mutate(input, {
      onSuccess: () => toast.success(t("costing:settings.saved")),
      onError: (caught) =>
        toast.error(errorText(caught, t("costing:settings.saveError"))),
    });
  const method = settings.data?.costingMethod ?? "average";
  const since = settings.data?.costingMethodSince;

  return (
    <SettingsSection
      title={t("costing:settings.valuation.title")}
      description={t("costing:settings.valuation.description")}
    >
      {settings.isPending ? (
        <CostingRowsSkeleton />
      ) : settings.isError ? (
        <CostingLoadError onRetry={() => void settings.refetch()} />
      ) : (
        <SettingsGroup>
          <SettingsRow
            label={t("costing:settings.valuation.method")}
            htmlFor={`${baseId}-method`}
            description={
              method === "fifo"
                ? t("costing:settings.valuation.fifoHint")
                : t("costing:settings.valuation.averageHint")
            }
            note={
              since
                ? t("costing:settings.valuation.since", {
                    date: fullDay(localDay(since)),
                  })
                : t("costing:settings.valuation.newOnly")
            }
          >
            <OptionSelect
              id={`${baseId}-method`}
              className="w-full sm:w-56"
              value={method}
              disabled={!canManage || save.isPending}
              options={[
                { value: "average", label: t("costing:method.average") },
                { value: "fifo", label: t("costing:method.fifo") },
              ]}
              onChange={(value) =>
                value &&
                value !== method &&
                commit({
                  costingMethod: value as FinanceSettings["costingMethod"],
                })
              }
            />
          </SettingsRow>
          <SettingsRow
            label={t("costing:settings.budgetControl.label")}
            htmlFor={`${baseId}-budget`}
            description={t("costing:settings.budgetControl.hint")}
          >
            <OptionSelect
              id={`${baseId}-budget`}
              className="w-full sm:w-56"
              value={settings.data.budgetControl}
              disabled={!canManage || save.isPending}
              options={[
                {
                  value: "off",
                  label: t("costing:settings.budgetControl.off"),
                },
                {
                  value: "warn",
                  label: t("costing:settings.budgetControl.warn"),
                },
                {
                  value: "block",
                  label: t("costing:settings.budgetControl.block"),
                },
              ]}
              onChange={(value) =>
                value &&
                commit({
                  budgetControl: value as FinanceSettings["budgetControl"],
                })
              }
            />
          </SettingsRow>
        </SettingsGroup>
      )}
    </SettingsSection>
  );
}
